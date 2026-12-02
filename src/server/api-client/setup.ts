/**
 * Setup Git wizard (backend), migrasi `local ↔ git`, dan operasi git harian
 * untuk collection Menu API (LOCAL-5A9C0A).
 *
 * Alur `setupGit` sengaja memblokir (400) bila prasyarat belum hijau:
 * - project belum punya `workspace_path`,
 * - workspace bukan repo git dan `initRepo=false`,
 * - lokasi worktree di dalam workspace / folder non-kosong tanpa mode adopsi,
 * - branch sudah ter-checkout di worktree lain.
 *
 * Semua operasi git dijalankan **di dalam worktree**, bukan di repo project,
 * sehingga working tree project tidak pernah tersentuh.
 */
import { join } from "node:path";
import { type ApiCollectionSetupInput, type ApiRequestInput } from "../../config/schema-api.ts";
import { appDataDir } from "../../core/paths.ts";
import { getProject } from "../../db/db.ts";
import { getStatus, type GitStatus } from "../../integrations/git.ts";
import {
  aheadBehind,
  branchCheckedOutAt,
  branchExists,
  checkWorktreeTarget,
  commitAll,
  currentBranch,
  ensureParentDir,
  gitInit,
  headCommit,
  initCommit,
  isGitRepo,
  pushBranch,
  remoteUrl,
  revParse,
  suggestBranchName,
  worktreeAdd,
  worktreeList,
  worktreePrune,
  worktreeRemove,
} from "../../integrations/git-worktree.ts";
import { record } from "../http.ts";
import * as local from "./store-local.ts";
import * as gitStore from "./store-git.ts";
import { ApiClientError, type ApiCollection, type ApiRequestRecord } from "./types.ts";

export interface SetupResult {
  collection: ApiCollection;
  worktreePath: string;
  branch: string;
  baseRef: string;
  commit: string | null;
  adopted: boolean;
  files: string[];
}

async function requireWorkspace(projectId: string): Promise<string> {
  const project = await getProject(projectId);
  if (!project) throw new ApiClientError(404, "not_found", "Project tidak ditemukan.");
  const workspace = project.workspace_path?.trim();
  if (!workspace) {
    throw new ApiClientError(
      400,
      "git_error",
      "Workspace project belum diatur. Atur path workspace dulu di Project Settings.",
    );
  }
  return workspace;
}

export function defaultWorktreePath(projectId: string, collectionSlug: string): string {
  return join(appDataDir(), "worktrees", projectId, collectionSlug);
}

export function defaultBranch(collectionSlug: string): string {
  return `api/${collectionSlug}`;
}

export interface GitPreflight {
  ok: boolean;
  workspace: string | null;
  isRepo: boolean;
  worktreeExists: boolean;
  adoptable: boolean;
  worktreePath: string;
  branch: string;
  branchTakenBy: string | null;
  suggestedBranch: string | null;
  errors: string[];
}

/**
 * Prasyarat untuk wizard UI (langkah 1–2): tidak menulis apa pun.
 */
export async function preflight(
  projectId: string,
  collectionId: string,
  options: { branch?: string; worktreePath?: string } = {},
): Promise<GitPreflight> {
  const collection = await local.requireCollection(projectId, collectionId);
  let workspace: string | null = null;
  const errors: string[] = [];
  try {
    workspace = await requireWorkspace(projectId);
  } catch (error) {
    errors.push((error as Error).message);
  }
  const repo = workspace ? await isGitRepo(workspace).catch(() => false) : false;
  if (workspace && !repo) {
    errors.push("Workspace bukan git repository (setup bisa memilih git init + commit awal).");
  }

  const branch = options.branch?.trim() || collection.branch || defaultBranch(collection.slug);
  const worktreePath = options.worktreePath?.trim() || collection.worktreePath ||
    defaultWorktreePath(projectId, collection.slug);
  const target = await checkWorktreeTarget(workspace, worktreePath).catch((error) => ({
    ok: false,
    exists: false,
    empty: false,
    adoptable: false,
    error: (error as Error).message,
  }));
  if (!target.ok && target.error) errors.push(target.error);

  let branchTakenBy: string | null = null;
  let suggestedBranch: string | null = null;
  if (workspace && repo) {
    const taken = await branchCheckedOutAt(workspace, branch).catch(() => null);
    if (taken) {
      branchTakenBy = taken.path;
      suggestedBranch = await suggestBranchName(workspace, branch).catch(() => null);
      errors.push(`Branch ${branch} sudah ter-checkout di ${taken.path}.`);
    }
  }

  return {
    ok: errors.length === 0,
    workspace,
    isRepo: repo,
    worktreeExists: target.exists,
    adoptable: target.adoptable,
    worktreePath,
    branch,
    branchTakenBy,
    suggestedBranch,
    errors,
  };
}

/**
 * Langkah apply wizard: `git worktree add` + scaffold + (opsional) commit awal.
 * Data request di SQLite **tidak** disentuh (migrasi terpisah).
 */
export async function setupGit(
  projectId: string,
  collectionId: string,
  input: ApiCollectionSetupInput,
): Promise<SetupResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  const workspace = await requireWorkspace(projectId);
  const repoOk = await isGitRepo(workspace).catch(() => false);
  if (!repoOk) {
    if (!input.initRepo) {
      throw new ApiClientError(
        400,
        "git_error",
        "Workspace bukan git repository. Aktifkan `initRepo` (git init + commit awal) " +
          "atau batal dan pakai storage lokal.",
      );
    }
    await gitInit(workspace);
    await initCommit(workspace, `chore: init repository (${collection.name})`);
  }

  const baseRef = input.baseRef?.trim() || "HEAD";
  try {
    await revParse(workspace, baseRef);
  } catch {
    throw new ApiClientError(400, "git_error", `Base ref tidak ditemukan: ${baseRef}`);
  }

  const worktreePath = input.worktreePath?.trim() ||
    collection.worktreePath ||
    defaultWorktreePath(projectId, collection.slug);

  const target = await checkWorktreeTarget(workspace, worktreePath);
  if (!target.ok) {
    throw new ApiClientError(400, "git_error", target.error ?? "Lokasi worktree tidak valid.");
  }
  if (target.exists && !target.empty && !target.adoptable) {
    throw new ApiClientError(
      400,
      "git_error",
      "Folder worktree tidak kosong dan tidak berisi api-collection.json.",
    );
  }
  const adopting = target.adoptable && (input.adoptExisting || !target.empty);

  let branch = input.branch?.trim() || collection.branch || defaultBranch(collection.slug);
  const exists = await branchExists(workspace, branch);
  if (exists && !adopting) {
    const taken = await branchCheckedOutAt(workspace, branch);
    if (taken) {
      const suggestion = await suggestBranchName(workspace, branch);
      throw new ApiClientError(
        409,
        "git_error",
        `Branch ${branch} sudah ter-checkout di worktree ${taken.path}. ` +
          `Pakai branch lain, mis. ${suggestion}.`,
      );
    }
    throw new ApiClientError(
      409,
      "git_error",
      `Branch ${branch} sudah ada. Pakai branch lain (mis. ` +
        `${await suggestBranchName(workspace, branch)}) atau aktifkan mode adopsi.`,
    );
  }
  if (!exists && adopting) {
    branch = await suggestBranchName(workspace, `${branch}-adopt`);
  }

  await ensureParentDir(worktreePath);
  const added = await worktreeAdd(workspace, worktreePath, branch, baseRef, {
    createBranch: !exists && !adopting ? true : !exists,
    adoptExisting: adopting,
  });

  const meta = { name: collection.name, version: 1, folders: [] as string[] };
  let files: string[] = [];
  if (!adopting) {
    const scaffold = await gitStore.writeScaffold(added.path, meta);
    files = scaffold.files;
  } else {
    // File .gitignore wajib ada; jangan sentuh file lain milik user.
    await gitStore.writeScaffold(added.path, meta).catch(() => ({ files: [] }));
    files = (await Deno.readTextFile(join(added.path, "api-collection.json")).catch(() => ""))
      ? [gitStore.META_FILE, ".gitignore"]
      : [];
  }

  let commit: string | null = await headCommit(added.path).catch(() => null);
  if (input.initialCommit !== false) {
    commit = await commitAll(added.path, `chore(api): init ${collection.name}`).catch(
      async (error) => {
        // Worktree bersih (adopsi tanpa perubahan) bukan error fatal.
        if (/nothing to commit|no changes added/i.test(String(error))) {
          return await headCommit(added.path).catch(() => null);
        }
        throw error;
      },
    );
  }

  const updated = await local.updateCollection(projectId, collectionId, {});
  void updated;
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    storage: "git",
    repo_root: workspace,
    worktree_path: added.path,
    branch,
    base_ref: baseRef,
    last_commit: commit,
    remote_url: await remoteUrl(added.path).catch(() => null),
    allow_localhost: (input.allowLocalhost ?? collection.allowLocalhost) ? 1 : 0,
    updated_at: new Date().toISOString(),
  });

  await record("api_collection.setup", {
    projectId,
    collectionId,
    storage: "git",
    branch,
    worktreePath: added.path,
    adopted: adopting,
  });

  return {
    collection: await local.requireCollection(projectId, collectionId),
    worktreePath: added.path,
    branch,
    baseRef,
    commit,
    adopted: adopting,
    files,
  };
}

function requestToInput(request: ApiRequestRecord): ApiRequestInput {
  return {
    name: request.name,
    slug: request.slug.includes("/") ? request.slug.split("/").pop() : request.slug,
    folder: request.folder,
    method: request.method as ApiRequestInput["method"],
    url: request.url,
    headers: request.headers,
    query: request.query,
    body: request.body,
    auth: request.auth,
    docs: request.docs,
  };
}

async function copyLocalToGit(collection: ApiCollection): Promise<number> {
  const requests = await local.listRequests(collection.id);
  for (const request of requests) {
    await gitStore.createRequest(collection, requestToInput(request));
  }
  const environments = await local.exportEnvironmentVariables(collection.id);
  await gitStore.saveEnvironments(
    collection,
    environments.map((environment) => ({
      name: environment.name,
      variables: environment.variables,
      isDefault: environment.isDefault,
    })),
  );
  return requests.length;
}

async function copyGitToLocal(collection: ApiCollection): Promise<number> {
  const requests = await gitStore.listRequests(collection);
  for (const request of requests) {
    if (request.invalid) continue;
    await local.createRequest(collection.id, requestToInput(request));
  }
  const environments = await gitStore.getEnvironments(collection);
  if (environments.length > 0) {
    await local.saveEnvironments(
      collection.id,
      environments.map((environment) => ({
        name: environment.name,
        variables: environment.variables.map((variable) => ({
          key: variable.key,
          value: variable.value,
          enabled: variable.enabled,
          secret: variable.secret,
        })),
        isDefault: environment.isDefault,
      })),
    );
  }
  return requests.filter((request) => !request.invalid).length;
}

export interface MigrateResult {
  collection: ApiCollection;
  direction: "local_to_git" | "git_to_local";
  requests: number;
  worktreeRemoved: string | null;
  commit: string | null;
}

/**
 * Migrasi dua arah.
 * - `local → git`: setup worktree lalu tulis semua request/environment + commit.
 * - `git → local`: impor file ke SQLite, lalu **hapus worktree**
 *   (`worktree remove` + `prune`) sesuai keputusan #8.
 */
export async function migrate(
  projectId: string,
  collectionId: string,
  target: "local" | "git",
  options: Partial<ApiCollectionSetupInput> = {},
): Promise<MigrateResult> {
  const setupInput: ApiCollectionSetupInput = {
    initRepo: false,
    initialCommit: true,
    allowLocalhost: false,
    adoptExisting: false,
    ...options,
  };
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage === target) {
    throw new ApiClientError(
      400,
      "storage_mismatch",
      `Collection sudah memakai storage ${target}.`,
    );
  }

  if (target === "git") {
    const setup = await setupGit(projectId, collectionId, setupInput);
    const next = await local.requireCollection(projectId, collectionId);
    const count = await copyLocalToGit(next);
    let commit: string | null = setup.commit;
    if (setupInput.initialCommit !== false) {
      commit = await commitAll(
        setup.worktreePath,
        `chore(api): migrate ${count} request ke git`,
      ).catch(async (error) => {
        if (/nothing to commit|no changes added/i.test(String(error))) {
          return await headCommit(setup.worktreePath).catch(() => null);
        }
        throw error;
      });
    }
    const { updateCollectionRow } = await import("../../db/api-client.ts");
    await updateCollectionRow(collectionId, {
      last_commit: commit,
      updated_at: new Date().toISOString(),
    });
    await record("api_collection.migrate", {
      projectId,
      collectionId,
      direction: "local_to_git",
      requests: count,
    });
    return {
      collection: await local.requireCollection(projectId, collectionId),
      direction: "local_to_git",
      requests: count,
      worktreeRemoved: null,
      commit,
    };
  }

  const count = await copyGitToLocal(collection);
  const worktreePath = collection.worktreePath;
  const repoRoot = collection.repoRoot;
  if (worktreePath && repoRoot) {
    await worktreeRemove(repoRoot, worktreePath).catch(() => {});
    await worktreePrune(repoRoot).catch(() => {});
  } else if (worktreePath) {
    await Deno.remove(worktreePath, { recursive: true }).catch(() => {});
  }
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    storage: "local",
    repo_root: null,
    worktree_path: null,
    branch: null,
    base_ref: null,
    last_commit: null,
    updated_at: new Date().toISOString(),
  });
  await record("api_collection.migrate", {
    projectId,
    collectionId,
    direction: "git_to_local",
    requests: count,
    worktreeRemoved: worktreePath,
  });
  return {
    collection: await local.requireCollection(projectId, collectionId),
    direction: "git_to_local",
    requests: count,
    worktreeRemoved: worktreePath,
    commit: null,
  };
}

export interface CollectionGitStatus {
  branch: string;
  ahead: number;
  behind: number;
  clean: boolean;
  dirtyCount: number;
  files: string[];
  worktreePath: string;
  health: "ok" | "missing" | "detached";
}

export async function collectionGitStatus(
  projectId: string,
  collectionId: string,
): Promise<CollectionGitStatus> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git" || !collection.worktreePath) {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  const path = collection.worktreePath;
  const stat = await Deno.stat(path).catch(() => null);
  if (!stat?.isDirectory) {
    return {
      branch: collection.branch ?? "",
      ahead: 0,
      behind: 0,
      clean: false,
      dirtyCount: 0,
      files: [],
      worktreePath: path,
      health: "missing",
    };
  }
  const status: GitStatus = await getStatus(path);
  const health = status.branch === "HEAD" ? "detached" : "ok";
  const { ahead, behind } = await aheadBehind(path).catch(() => ({ ahead: 0, behind: 0 }));
  const files = [...status.staged, ...status.unstaged, ...status.untracked].map((file) =>
    file.path
  );
  return {
    branch: status.branch,
    ahead,
    behind,
    clean: status.clean,
    dirtyCount: files.length,
    files,
    worktreePath: path,
    health,
  };
}

export interface CommitResult {
  commit: string;
  branch: string;
  files: string[];
}

/** Stage hanya isi worktree collection lalu commit — **tanpa** push. */
export async function commitCollection(
  projectId: string,
  collectionId: string,
  message: string,
): Promise<CommitResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git" || !collection.worktreePath) {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  const output = await commitAll(collection.worktreePath, message).catch((error) => {
    if (/nothing to commit|no changes added/i.test(String(error))) {
      throw new ApiClientError(400, "git_error", "Tidak ada perubahan untuk di-commit.");
    }
    throw error;
  });
  const hash = (await headCommit(collection.worktreePath)) ?? output;
  const branch = await currentBranch(collection.worktreePath).catch(() => collection.branch ?? "");
  const status = await getStatus(collection.worktreePath).catch(() => null);
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    last_commit: hash,
    updated_at: new Date().toISOString(),
  });
  await record("api_collection.git_commit", { projectId, collectionId, hash });
  return {
    commit: hash,
    branch,
    files: status
      ? [...status.staged, ...status.unstaged, ...status.untracked].map((file) => file.path)
      : [],
  };
}

export interface PushResult {
  branch: string;
  output: string;
}

/** Push terpisah dari commit (kredensial dari git user, token tidak disimpan). */
export async function pushCollection(
  projectId: string,
  collectionId: string,
): Promise<PushResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git" || !collection.worktreePath) {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  const branch = collection.branch ?? await currentBranch(collection.worktreePath);
  const output = await pushBranch(collection.worktreePath, branch);
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    remote_url: await remoteUrl(collection.worktreePath).catch(() => null),
    updated_at: new Date().toISOString(),
  });
  await record("api_collection.git_push", { projectId, collectionId, branch });
  return { branch, output };
}

export interface RepairResult {
  repaired: boolean;
  action: "readded" | "pruned" | "noop";
  worktreePath: string | null;
  branch: string | null;
  commit: string | null;
}

/** Worktree hilang/detached → prune lalu re-add dari branch (data di git). */
export async function repairCollection(
  projectId: string,
  collectionId: string,
): Promise<RepairResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git") {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  const workspace = await requireWorkspace(projectId);
  const worktreePath = collection.worktreePath ??
    defaultWorktreePath(projectId, collection.slug);
  const branch = collection.branch ?? defaultBranch(collection.slug);
  const exists = await Deno.stat(worktreePath).then((stat) => stat.isDirectory).catch(() => false);
  if (exists) {
    const status = await getStatus(worktreePath).catch(() => null);
    if (status && status.branch !== "HEAD") {
      return {
        repaired: false,
        action: "noop",
        worktreePath,
        branch: status.branch,
        commit: await headCommit(worktreePath).catch(() => null),
      };
    }
    await worktreeRemove(workspace, worktreePath).catch(() => {});
  }
  await worktreePrune(workspace).catch(() => {});
  if (!(await branchExists(workspace, branch))) {
    throw new ApiClientError(
      400,
      "git_error",
      `Branch ${branch} tidak ada lagi. Setup ulang collection (atau migrasi dari lokal).`,
    );
  }
  await ensureParentDir(worktreePath);
  const listed = await worktreeList(workspace).catch(() => []);
  const already = listed.find((entry) => entry.branch === branch);
  if (already && already.path !== worktreePath) {
    await worktreeRemove(workspace, already.path).catch(() => {});
  }
  const added = await worktreeAdd(workspace, worktreePath, branch, collection.baseRef ?? "HEAD", {
    createBranch: false,
    adoptExisting: true,
  });
  const commit = await headCommit(added.path).catch(() => null);
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    worktree_path: added.path,
    repo_root: workspace,
    branch,
    last_commit: commit,
    updated_at: new Date().toISOString(),
  });
  await record("api_collection.git_repair", { projectId, collectionId, worktreePath });
  return {
    repaired: true,
    action: "readded",
    worktreePath: added.path,
    branch,
    commit,
  };
}
