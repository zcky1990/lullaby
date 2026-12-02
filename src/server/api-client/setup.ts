/**
 * Setup Git wizard (backend), migrasi `local ↔ git`, dan operasi git harian
 * untuk collection Menu API (LOCAL-5A9C0A).
 *
 * **Dua scope git** (pilihan di wizard):
 * - `worktree` (default) — git **berbeda** dari project: `git worktree add` ke
 *   folder di luar repo, branch `api/<slug>`; commit & push dari panel API.
 * - `workspace` — git **sama** dengan project: file collection hidup di
 *   `<workspace>/api-collections/<slug>` dan ikut commit/push project. Karena
 *   itu `commitCollection`/`pushCollection`/`repairCollection` **menolak**
 *   collection scope ini (tombolnya disembunyikan di panel).
 *
 * **Dua sumber git** (pilihan di langkah 1 wizard):
 * - `existing` (default) — pakai folder/worktree yang sudah ada atau dibuat baru,
 * - `clone` — `git clone` repository API dari remote (SSH/HTTPS) ke folder baru;
 *   branch **mengikuti hasil clone** lalu bisa diganti kapan pun lewat
 *   `checkoutCollectionBranch` (tombol branch di panel API). Clone selalu repo
 *   sendiri di luar repo project, jadi `gitScope` disimpan `worktree`.
 *
 * Alur `setupGit` sengaja memblokir (400) bila prasyarat belum hijau:
 * - project belum punya `workspace_path` (kecuali sumber `clone`),
 * - workspace bukan repo git dan `initRepo=false` (kecuali sumber `clone`),
 * - lokasi worktree di dalam workspace / folder non-kosong tanpa mode adopsi
 *   (scope `workspace` justru menuntut folder di dalam workspace),
 * - branch sudah ter-checkout di worktree lain (hanya scope `worktree`),
 * - folder tujuan clone tidak kosong / URL clone tidak valid (sumber `clone`).
 */
import { join } from "node:path";
import { type ApiCollectionSetupInput, type ApiRequestInput } from "../../config/schema-api.ts";
import { appDataDir } from "../../core/paths.ts";
import { getProject } from "../../db/db.ts";
import { isPathInside, normalizeRelPath } from "../../fs/paths-root.ts";
import {
  checkoutBranch,
  cloneRepository,
  createBranch,
  getStatus,
  type GitStatus,
  listBranches,
  listRemoteBranches,
} from "../../integrations/git.ts";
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
import {
  checkCloneTarget,
  checkSharedTarget,
  DEFAULT_GIT_SCOPE,
  DEFAULT_GIT_SOURCE,
  defaultCollectionFolder,
  type ApiCloneProtocol,
  type ApiGitScope,
  type ApiGitSource,
  normalizeCloneProtocol,
  normalizeGitScope,
  normalizeGitSource,
  protocolFromUrl,
  resolveCloneUrl,
  type SharedTargetCheck,
} from "./git-scope.ts";
import * as local from "./store-local.ts";
import * as gitStore from "./store-git.ts";
import { ApiClientError, type ApiCollection, type ApiRequestRecord } from "./types.ts";

export interface SetupResult {
  collection: ApiCollection;
  worktreePath: string;
  branch: string;
  baseRef: string;
  /** `null` untuk scope `workspace` (commit ditangani panel Git project). */
  commit: string | null;
  adopted: boolean;
  files: string[];
  gitScope: ApiGitScope;
  /** `existing` (folder/worktree) atau `clone` (hasil `git clone`). */
  gitSource: ApiGitSource;
  /** Folder relatif di dalam workspace (hanya scope `workspace`). */
  folder: string | null;
}

async function projectWorkspace(projectId: string): Promise<string | null> {
  const project = await getProject(projectId);
  if (!project) throw new ApiClientError(404, "not_found", "Project tidak ditemukan.");
  return project.workspace_path?.trim() || null;
}

async function requireWorkspace(projectId: string): Promise<string> {
  const workspace = await projectWorkspace(projectId);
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

/** Folder default hasil `git clone` (repo sendiri, di luar repo project). */
export function defaultClonePath(projectId: string, collectionSlug: string): string {
  return join(appDataDir(), "clones", projectId, collectionSlug);
}

export function defaultBranch(collectionSlug: string): string {
  return `api/${collectionSlug}`;
}

/** Absolutkan folder collection (scope `workspace`). */
function absoluteFolder(workspace: string, folder: string): string {
  return join(workspace, normalizeRelPath(folder));
}

/**
 * Ubah nilai folder dari klien (relatif **atau** absolut di dalam workspace)
 * menjadi path relatif. Nilai absolut di luar workspace dibiarkan apa adanya
 * supaya validasi `checkSharedTarget` yang menolaknya dengan pesan jelas.
 */
function toRelativeFolder(workspace: string, value: string): string {
  const trimmed = value.trim().replace(/\\/g, "/").replace(/\/+$/g, "");
  if (!trimmed) return "";
  const ws = workspace.replace(/\\/g, "/").replace(/\/+$/g, "");
  if (!ws) return normalizeRelPath(trimmed);
  if (trimmed.toLowerCase() === ws.toLowerCase()) return "";
  if (trimmed.toLowerCase().startsWith(`${ws.toLowerCase()}/`)) {
    return normalizeRelPath(trimmed.slice(ws.length + 1));
  }
  return normalizeRelPath(trimmed);
}

function scopeOf(collection: ApiCollection, value?: string): ApiGitScope {
  return normalizeGitScope(value ?? collection.gitScope);
}

function sourceOf(collection: ApiCollection, value?: string): ApiGitSource {
  return normalizeGitSource(value ?? collection.gitSource);
}

export interface GitPreflight {
  ok: boolean;
  /** Scope yang divalidasi (`worktree` = git terpisah, `workspace` = git project). */
  gitScope: ApiGitScope;
  /** Sumber lokasi git (`existing` | `clone`). */
  gitSource: ApiGitSource;
  workspace: string | null;
  isRepo: boolean;
  /** `false` untuk `clone`: repo project tidak dipakai sama sekali. */
  repoRequired: boolean;
  worktreeExists: boolean;
  adoptable: boolean;
  /** Scope `worktree`/`clone`: path worktree/clone. Scope `workspace`: folder collection. */
  worktreePath: string;
  /** Folder relatif di dalam workspace (scope `workspace`), `""` untuk lainnya. */
  folder: string;
  branch: string;
  /** `clone`: URL yang sudah dinormalisasi (kosong bila belum valid). */
  cloneUrl: string;
  cloneProtocol: ApiCloneProtocol;
  branchTakenBy: string | null;
  suggestedBranch: string | null;
  errors: string[];
}

export interface PreflightOptions {
  branch?: string;
  worktreePath?: string;
  gitScope?: string;
  /** Folder relatif di dalam repo project (scope `workspace`). */
  folder?: string;
  /** Sumber lokasi git (`existing` | `clone`). */
  gitSource?: string;
  /** `clone`: URL remote yang diketik user. */
  cloneUrl?: string;
  /** `clone`: protokol pilihan user (`ssh` | `https`). */
  cloneProtocol?: string;
}

/**
 * Prasyarat untuk wizard UI (langkah 1–2): tidak menulis apa pun.
 */
export async function preflight(
  projectId: string,
  collectionId: string,
  options: PreflightOptions = {},
): Promise<GitPreflight> {
  const collection = await local.requireCollection(projectId, collectionId);
  const gitScope = scopeOf(collection, options.gitScope);
  const gitSource = sourceOf(collection, options.gitSource);
  const cloneProtocol = normalizeCloneProtocol(
    options.cloneProtocol ?? (collection.gitSource === "clone"
      ? protocolFromUrl(collection.remoteUrl ?? "")
      : undefined),
  );
  const errors: string[] = [];
  let workspace: string | null = null;
  try {
    workspace = await requireWorkspace(projectId);
  } catch (error) {
    if (gitSource !== "clone") errors.push((error as Error).message);
  }

  if (gitSource === "clone") {
    return await clonePreflight(projectId, collection, workspace, errors, options, cloneProtocol);
  }

  const repo = workspace ? await isGitRepo(workspace).catch(() => false) : false;
  if (workspace && !repo) {
    errors.push(
      gitScope === "workspace"
        ? "Workspace bukan git repository. Pakai git project butuh repo (bisa init di langkah ini)."
        : "Workspace bukan git repository (setup bisa memilih git init + commit awal).",
    );
  }

  if (gitScope === "workspace") {
    return await sharedPreflight(collection, workspace, repo, errors, options, cloneProtocol);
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
    gitScope,
    gitSource: "existing",
    workspace,
    isRepo: repo,
    repoRequired: true,
    worktreeExists: target.exists,
    adoptable: target.adoptable,
    worktreePath,
    folder: "",
    branch,
    cloneUrl: "",
    cloneProtocol,
    branchTakenBy,
    suggestedBranch,
    errors,
  };
}

/**
 * Preflight sumber `clone`: tidak menyentuh repo project.
 * Yang divalidasi: URL (protokol + tanpa kredensial) dan folder tujuan kosong.
 */
async function clonePreflight(
  projectId: string,
  collection: ApiCollection,
  workspace: string | null,
  errors: string[],
  options: PreflightOptions,
  cloneProtocol: ApiCloneProtocol,
): Promise<GitPreflight> {
  const rawUrl = options.cloneUrl?.trim() ||
    (collection.gitSource === "clone" ? collection.remoteUrl ?? "" : "");
  const resolved = resolveCloneUrl(rawUrl, cloneProtocol);
  if (!resolved.ok && resolved.error) errors.push(resolved.error);

  const targetPath = options.worktreePath?.trim() ||
    (collection.gitSource === "clone" && collection.worktreePath
      ? collection.worktreePath
      : defaultClonePath(projectId, collection.slug));
  const target = await checkCloneTarget(workspace, targetPath).catch((error) => ({
    ok: false,
    exists: false,
    empty: false,
    error: (error as Error).message,
  }));
  if (!target.ok && target.error) errors.push(target.error);

  return {
    ok: errors.length === 0,
    gitScope: "worktree",
    gitSource: "clone",
    workspace,
    // Repo project tidak dipakai; tandai hijau supaya checklist tidak menyesatkan.
    isRepo: true,
    repoRequired: false,
    worktreeExists: target.exists,
    adoptable: false,
    worktreePath: targetPath,
    folder: "",
    // Branch baru diketahui setelah clone selesai.
    branch: collection.gitSource === "clone" ? collection.branch ?? "" : "",
    cloneUrl: resolved.url,
    cloneProtocol,
    branchTakenBy: null,
    suggestedBranch: null,
    errors,
  };
}

async function sharedPreflight(
  collection: ApiCollection,
  workspace: string | null,
  repo: boolean,
  errors: string[],
  options: PreflightOptions,
  cloneProtocol: ApiCloneProtocol,
): Promise<GitPreflight> {
  const previous = collection.gitScope === "workspace" ? collection.worktreePath : null;
  const fallback = previous && workspace && isPathInside(workspace, previous)
    ? toRelativeFolder(workspace, previous)
    : defaultCollectionFolder(collection.slug);
  const folder = options.folder?.trim()
    ? toRelativeFolder(workspace ?? "", options.folder)
    : (options.worktreePath?.trim()
      ? toRelativeFolder(workspace ?? "", options.worktreePath)
      : fallback);

  const branch = workspace && repo ? await currentBranch(workspace).catch(() => "") : "";
  const target: SharedTargetCheck | null = workspace
    ? await checkSharedTarget(workspace, folder).catch((error) => ({
      ok: false,
      exists: false,
      empty: false,
      adoptable: false,
      error: (error as Error).message,
    }))
    : null;
  if (target && !target.ok && target.error) errors.push(target.error);

  return {
    ok: errors.length === 0,
    gitScope: "workspace",
    gitSource: "existing",
    workspace,
    isRepo: repo,
    repoRequired: true,
    worktreeExists: target?.exists ?? false,
    adoptable: target?.adoptable ?? false,
    // Untuk scope `workspace`, `worktreePath` = folder collection (absolut).
    worktreePath: workspace && folder ? absoluteFolder(workspace, folder) : folder,
    folder,
    branch,
    cloneUrl: "",
    cloneProtocol,
    branchTakenBy: null,
    suggestedBranch: null,
    errors,
  };
}

/**
 * Langkah apply wizard: `git worktree add` + scaffold + (opsional) commit awal
 * untuk scope `worktree`, scaffold folder di dalam repo project untuk scope
 * `workspace` (tanpa commit — commit milik project), atau `git clone` untuk
 * sumber `clone`.
 */
export async function setupGit(
  projectId: string,
  collectionId: string,
  input: ApiCollectionSetupInput,
): Promise<SetupResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (sourceOf(collection, input.gitSource) === "clone") {
    return await setupCloneGit(projectId, collectionId, collection, input);
  }
  if (scopeOf(collection, input.gitScope) === "workspace") {
    return await setupSharedGit(projectId, collectionId, collection, input);
  }
  return await setupWorktreeGit(projectId, collectionId, collection, input);
}

/**
 * Tambahkan `*.local.json` ke `.gitignore` **tanpa menimpa** isi repo klon
 * (secret/override mesin tidak boleh ikut ter-commit).
 */
async function ensureLocalGitignore(path: string): Promise<string[]> {
  const file = join(path, ".gitignore");
  const current = await Deno.readTextFile(file).catch(() => null);
  if (current === null) {
    await Deno.writeTextFile(file, gitStore.GITIGNORE);
    return [".gitignore"];
  }
  if (/(^|\n)\*\.local\.json\s*(\n|$)/.test(current)) return [];
  const next = current.endsWith("\n") ? `${current}*.local.json\n` : `${current}\n*.local.json\n`;
  await Deno.writeTextFile(file, next);
  return [".gitignore"];
}

/**
 * Sumber `clone`: `git clone` remote (SSH/HTTPS) ke folder baru, lalu scaffold
 * hanya bila repo belum punya `api-collection.json`. **Tidak ada commit
 * otomatis** — perubahan menunggu tombol Commit di panel API.
 */
async function setupCloneGit(
  projectId: string,
  collectionId: string,
  collection: ApiCollection,
  input: ApiCollectionSetupInput,
): Promise<SetupResult> {
  const workspace = await projectWorkspace(projectId);
  const cloneProtocol = normalizeCloneProtocol(
    input.cloneProtocol ?? (collection.gitSource === "clone"
      ? protocolFromUrl(collection.remoteUrl ?? "")
      : undefined),
  );
  const resolved = resolveCloneUrl(
    input.cloneUrl?.trim() || (collection.gitSource === "clone" ? collection.remoteUrl ?? "" : ""),
    cloneProtocol,
  );
  if (!resolved.ok) {
    throw new ApiClientError(400, "git_error", resolved.error ?? "URL clone tidak valid.");
  }

  const target = input.worktreePath?.trim() ||
    (collection.gitSource === "clone" && collection.worktreePath
      ? collection.worktreePath
      : defaultClonePath(projectId, collection.slug));
  const check = await checkCloneTarget(workspace, target);
  if (!check.ok) {
    throw new ApiClientError(400, "git_error", check.error ?? "Lokasi clone tidak valid.");
  }

  await ensureParentDir(target);
  let cloned: { path: string; url: string };
  try {
    cloned = await cloneRepository(resolved.url, target, cloneProtocol);
  } catch (error) {
    throw new ApiClientError(
      400,
      "git_error",
      `git clone gagal: ${(error as Error).message}`,
    );
  }

  const branch = await currentBranch(cloned.path).catch(() => "");
  const adopted = await gitStore.isValidCollectionDir(cloned.path);
  let files: string[] = [];
  if (adopted) {
    files = await ensureLocalGitignore(cloned.path);
  } else {
    const scaffold = await gitStore.writeScaffold(cloned.path, {
      name: collection.name,
      version: 1,
      folders: [],
    });
    files = scaffold.files;
  }
  const commit = await headCommit(cloned.path).catch(() => null);

  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    storage: "git",
    // Clone selalu repo sendiri di luar repo project → diperlakukan seperti worktree.
    git_scope: "worktree",
    git_source: "clone",
    repo_root: cloned.path,
    worktree_path: cloned.path,
    branch: branch || null,
    base_ref: branch ? `origin/${branch}` : null,
    last_commit: commit,
    remote_url: cloned.url,
    allow_localhost: (input.allowLocalhost ?? collection.allowLocalhost) ? 1 : 0,
    updated_at: new Date().toISOString(),
  });

  await record("api_collection.setup", {
    projectId,
    collectionId,
    storage: "git",
    gitScope: "worktree",
    gitSource: "clone",
    url: cloned.url,
    path: cloned.path,
  });

  return {
    collection: await local.requireCollection(projectId, collectionId),
    worktreePath: cloned.path,
    branch,
    baseRef: branch ? `origin/${branch}` : "",
    // Commit milik repo remote: tidak ada commit otomatis setelah clone.
    commit,
    adopted,
    files,
    gitScope: "worktree",
    gitSource: "clone",
    folder: null,
  };
}

/** Scope `workspace`: file collection ikut repo project (tanpa commit otomatis). */
async function setupSharedGit(
  projectId: string,
  collectionId: string,
  collection: ApiCollection,
  input: ApiCollectionSetupInput,
): Promise<SetupResult> {
  const workspace = await requireWorkspace(projectId);
  const repoOk = await isGitRepo(workspace).catch(() => false);
  if (!repoOk) {
    if (!input.initRepo) {
      throw new ApiClientError(
        400,
        "git_error",
        "Workspace bukan git repository. Aktifkan `initRepo` (git init + commit awal), " +
          "atau pilih scope worktree, atau batal dan pakai storage lokal.",
      );
    }
    await gitInit(workspace);
    await initCommit(workspace, `chore: init repository (${collection.name})`);
  }

  const previous = collection.gitScope === "workspace" ? collection.worktreePath : null;
  const fallback = previous && isPathInside(workspace, previous)
    ? toRelativeFolder(workspace, previous)
    : defaultCollectionFolder(collection.slug);
  const folder = input.folder?.trim()
    ? toRelativeFolder(workspace, input.folder)
    : (input.worktreePath?.trim()
      ? toRelativeFolder(workspace, input.worktreePath)
      : fallback);
  if (!folder) {
    throw new ApiClientError(400, "git_error", "Folder collection di dalam repo wajib diisi.");
  }

  const target = await checkSharedTarget(workspace, folder);
  if (!target.ok) {
    throw new ApiClientError(400, "git_error", target.error ?? "Folder collection tidak valid.");
  }
  const adopting = target.exists && !target.empty && target.adoptable;
  const path = absoluteFolder(workspace, folder);
  await Deno.mkdir(path, { recursive: true });

  const meta = { name: collection.name, version: 1, folders: [] as string[] };
  let files: string[] = [];
  if (adopting) {
    // Folder sudah berisi collection: jangan timpa file user, cukup pastikan
    // `.gitignore` lokal ada (supaya `*.local.json` tidak ikut ter-commit).
    const gitignore = await Deno.readTextFile(join(path, ".gitignore")).catch(() => null);
    if (gitignore === null) {
      await gitStore.writeScaffold(path, meta).catch(() => ({ files: [] }));
    }
    files = [gitStore.META_FILE, ".gitignore"];
  } else {
    const scaffold = await gitStore.writeScaffold(path, meta);
    files = scaffold.files;
  }

  const branch = await currentBranch(workspace).catch(() => "");
  const commit = await headCommit(workspace).catch(() => null);
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    storage: "git",
    git_scope: "workspace",
    git_source: "existing",
    repo_root: workspace,
    worktree_path: path,
    branch: branch || null,
    base_ref: "HEAD",
    last_commit: commit,
    remote_url: await remoteUrl(workspace).catch(() => null),
    allow_localhost: (input.allowLocalhost ?? collection.allowLocalhost) ? 1 : 0,
    updated_at: new Date().toISOString(),
  });

  await record("api_collection.setup", {
    projectId,
    collectionId,
    storage: "git",
    gitScope: "workspace",
    folder,
    adopted: adopting,
  });

  return {
    collection: await local.requireCollection(projectId, collectionId),
    worktreePath: path,
    branch,
    baseRef: "HEAD",
    // Commit/push milik project: tidak ada commit otomatis di sini.
    commit: null,
    adopted: adopting,
    files,
    gitScope: "workspace",
    gitSource: "existing",
    folder,
  };
}

/** Scope `worktree`: git terpisah di luar repo project (perilaku lama). */
async function setupWorktreeGit(
  projectId: string,
  collectionId: string,
  collection: ApiCollection,
  input: ApiCollectionSetupInput,
): Promise<SetupResult> {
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
    (collection.gitScope === "worktree" ? collection.worktreePath : null) ||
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

  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    storage: "git",
    git_scope: "worktree",
    git_source: "existing",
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
    gitScope: "worktree",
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
    gitScope: "worktree",
    gitSource: "existing",
    folder: null,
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
  /** Scope `workspace`: folder di repo project **tidak** dihapus (dilaporkan di sini). */
  preservedPath?: string | null;
  commit: string | null;
}

/**
 * Migrasi dua arah.
 * - `local → git`: setup (worktree / folder repo project / clone) lalu tulis
 *   semua request/environment + commit (hanya scope `worktree` non-clone).
 * - `git → local`: impor file ke SQLite, lalu:
 *   - scope `worktree` → **hapus worktree** (`worktree remove` + `prune`)
 *     sesuai keputusan #8,
 *   - sumber `clone` → hapus folder clone (repo sendiri di luar project),
 *   - scope `workspace` → folder repo project dibiarkan (file milik project;
 *     penghapusan hanya terjadi saat collection dihapus).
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
    // Scope `workspace` & sumber `clone` tidak melakukan commit otomatis:
    // perubahan menunggu panel Git project / tombol Commit panel API.
    if (
      setup.gitScope === "worktree" && setup.gitSource === "existing" &&
      setupInput.initialCommit !== false
    ) {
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
      gitScope: setup.gitScope,
      gitSource: setup.gitSource,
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
  const shared = collection.gitScope === "workspace";
  const clone = sourceOf(collection) === "clone";
  let removed: string | null = null;
  if (clone && worktreePath) {
    // Clone = repo sendiri di luar project: cukup hapus foldernya, tidak ada
    // worktree yang perlu di-`prune` di repo project.
    const workspace = await projectWorkspace(projectId).catch(() => null);
    const inside = workspace ? isPathInside(workspace, worktreePath) : false;
    if (!inside) {
      const ok = await Deno.remove(worktreePath, { recursive: true })
        .then(() => true)
        .catch(() => false);
      if (ok) removed = worktreePath;
    }
  } else if (!shared && worktreePath) {
    if (repoRoot) {
      await worktreeRemove(repoRoot, worktreePath).catch(() => {});
      await worktreePrune(repoRoot).catch(() => {});
    } else {
      await Deno.remove(worktreePath, { recursive: true }).catch(() => {});
    }
    removed = worktreePath;
  }
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    storage: "local",
    git_scope: DEFAULT_GIT_SCOPE,
    git_source: DEFAULT_GIT_SOURCE,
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
    gitScope: shared ? "workspace" : "worktree",
    gitSource: clone ? "clone" : "existing",
    requests: count,
    worktreeRemoved: removed,
  });
  return {
    collection: await local.requireCollection(projectId, collectionId),
    direction: "git_to_local",
    requests: count,
    worktreeRemoved: removed,
    preservedPath: shared ? worktreePath : null,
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
  /** `workspace` → status dibaca dari repo project (file difilter ke folder collection). */
  gitScope: ApiGitScope;
  /** `clone` → repo sendiri hasil clone (boleh ganti branch dari panel API). */
  gitSource: ApiGitSource;
}

const SHARED_COMMIT_MESSAGE =
  "Collection ini memakai git project. Commit/push lewat panel Git project " +
  "(tombol commit/push panel API hanya untuk scope worktree).";

const SHARED_BRANCH_MESSAGE =
  "Collection ini memakai git project: ganti branch lewat panel Git project, " +
  "bukan dari panel API.";

export async function collectionGitStatus(
  projectId: string,
  collectionId: string,
): Promise<CollectionGitStatus> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git" || !collection.worktreePath) {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  const gitScope = normalizeGitScope(collection.gitScope);
  const gitSource = sourceOf(collection);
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
      gitScope,
      gitSource,
    };
  }

  if (gitScope === "workspace") {
    const repoPath = collection.repoRoot ?? path;
    const status = await getStatus(repoPath).catch(() => null);
    if (!status) {
      return {
        branch: collection.branch ?? "",
        ahead: 0,
        behind: 0,
        clean: false,
        dirtyCount: 0,
        files: [],
        worktreePath: path,
        health: "missing",
        gitScope,
        gitSource,
      };
    }
    const rel = normalizeRelPath(path.startsWith(repoPath) ? path.slice(repoPath.length) : "");
    const prefix = rel ? `${rel}/` : "";
    const files = [...status.staged, ...status.unstaged, ...status.untracked]
      .map((file) => file.path)
      .filter((file) => prefix === "" || file === rel || file.startsWith(prefix));
    const { ahead, behind } = await aheadBehind(repoPath).catch(() => ({ ahead: 0, behind: 0 }));
    return {
      branch: status.branch,
      ahead,
      behind,
      clean: files.length === 0,
      dirtyCount: files.length,
      files,
      worktreePath: path,
      health: status.branch === "HEAD" ? "detached" : "ok",
      gitScope,
      gitSource,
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
    gitScope,
    gitSource,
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
  if (normalizeGitScope(collection.gitScope) === "workspace") {
    throw new ApiClientError(400, "git_error", SHARED_COMMIT_MESSAGE);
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
  if (normalizeGitScope(collection.gitScope) === "workspace") {
    throw new ApiClientError(400, "git_error", SHARED_COMMIT_MESSAGE);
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

// ---------------------------------------------------------------------------
// Branch (setelah setup): daftar + pindah branch
// ---------------------------------------------------------------------------

export interface BranchListResult {
  current: string;
  detached: boolean;
  dirtyCount: number;
  /** `false` bila branch tidak boleh diganti dari panel API (git project / dirty). */
  canSwitch: boolean;
  reason: string | null;
  local: Array<{ name: string; current: boolean }>;
  remote: Array<{ name: string; shortName: string; remote: string }>;
  gitScope: ApiGitScope;
  gitSource: ApiGitSource;
}

/**
 * Daftar branch collection untuk pemilih branch di panel API.
 *
 * Hanya relevan untuk worktree/clone (repo sendiri). Scope `workspace` memakai
 * repo project → ganti branch dilakukan di panel Git project, jadi
 * `canSwitch: false` beserta alasannya.
 */
export async function listCollectionBranches(
  projectId: string,
  collectionId: string,
): Promise<BranchListResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git" || !collection.worktreePath) {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  const path = collection.worktreePath;
  const exists = await Deno.stat(path).then((stat) => stat.isDirectory).catch(() => false);
  if (!exists) {
    throw new ApiClientError(
      400,
      "git_error",
      "Folder collection tidak ditemukan. Jalankan Repair / Setup Git dulu.",
    );
  }

  const gitScope = normalizeGitScope(collection.gitScope);
  const gitSource = sourceOf(collection);
  const status = await getStatus(path).catch(() => null);
  const dirtyCount = status
    ? status.staged.length + status.unstaged.length + status.untracked.length
    : 0;
  const detached = !status || status.branch === "HEAD";
  const localBranches = await listBranches(path).catch(() => []);
  const remoteBranches = await listRemoteBranches(path).catch(() => []);

  const reason = gitScope === "workspace"
    ? SHARED_BRANCH_MESSAGE
    : dirtyCount > 0
    ? `Ada ${dirtyCount} file belum di-commit. Commit dulu sebelum pindah branch.`
    : null;

  return {
    current: status?.branch ?? collection.branch ?? "",
    detached,
    dirtyCount,
    canSwitch: reason === null,
    reason,
    local: localBranches,
    remote: remoteBranches,
    gitScope,
    gitSource,
  };
}

export interface CheckoutResult {
  branch: string;
  commit: string | null;
  created: boolean;
}

/**
 * Pindah branch worktree/clone collection (setelah setup).
 *
 * Aturan: worktree/clone harus bersih (tidak ada perubahan belum di-commit) dan
 * bukan scope `workspace` (repo project). Branch remote otomatis dibuat sebagai
 * branch lokal yang tracking (`git checkout -b x --track origin/x`).
 */
export async function checkoutCollectionBranch(
  projectId: string,
  collectionId: string,
  name: string,
  create = false,
): Promise<CheckoutResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git" || !collection.worktreePath) {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  if (normalizeGitScope(collection.gitScope) === "workspace") {
    throw new ApiClientError(400, "git_error", SHARED_BRANCH_MESSAGE);
  }
  const path = collection.worktreePath;
  const branch = name.trim();
  if (!branch) throw new ApiClientError(400, "invalid_input", "Nama branch wajib diisi.");
  if (branch.startsWith("-") || branch.includes("..")) {
    throw new ApiClientError(400, "invalid_input", "Nama branch tidak valid.");
  }

  const status = await getStatus(path).catch(() => null);
  const dirty = status
    ? status.staged.length + status.unstaged.length + status.untracked.length
    : 0;
  if (dirty > 0) {
    throw new ApiClientError(
      400,
      "git_error",
      `Ada ${dirty} file belum di-commit. Commit atau buang perubahannya sebelum pindah branch.`,
    );
  }

  try {
    if (create) await createBranch(path, branch, true);
    else await checkoutBranch(path, branch);
  } catch (error) {
    throw new ApiClientError(400, "git_error", (error as Error).message);
  }

  const current = await currentBranch(path).catch(() => branch);
  const commit = await headCommit(path).catch(() => null);
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    branch: current,
    last_commit: commit,
    updated_at: new Date().toISOString(),
  });
  await record("api_collection.git_checkout", {
    projectId,
    collectionId,
    branch: current,
    created: create,
  });
  return { branch: current, commit, created: create };
}

export interface RepairResult {
  repaired: boolean;
  action: "readded" | "pruned" | "noop" | "recloned";
  worktreePath: string | null;
  branch: string | null;
  commit: string | null;
}

/**
 * Repair collection mode git:
 * - sumber `clone` → clone ulang dari remote (folder hilang) atau noop bila sehat,
 * - scope `worktree` → prune lalu re-add worktree dari branch (data di git),
 * - scope `workspace` → tidak ada worktree; jalankan Setup Git lagi.
 */
export async function repairCollection(
  projectId: string,
  collectionId: string,
): Promise<RepairResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "git") {
    throw new ApiClientError(400, "git_error", "Collection ini bukan mode git.");
  }
  if (normalizeGitScope(collection.gitScope) === "workspace") {
    throw new ApiClientError(
      400,
      "git_error",
      "Collection memakai git project: tidak ada worktree untuk diperbaiki. " +
        "Jalankan Setup Git lagi bila folder collection hilang.",
    );
  }
  if (sourceOf(collection) === "clone") {
    return await repairCloneCollection(projectId, collectionId, collection);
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

/** Sumber `clone`: repair = clone ulang dari remote tersimpan. */
async function repairCloneCollection(
  projectId: string,
  collectionId: string,
  collection: ApiCollection,
): Promise<RepairResult> {
  const path = collection.worktreePath ?? defaultClonePath(projectId, collection.slug);
  const exists = await Deno.stat(path).then((stat) => stat.isDirectory).catch(() => false);
  if (exists) {
    const status = await getStatus(path).catch(() => null);
    if (status && status.branch !== "HEAD") {
      return {
        repaired: false,
        action: "noop",
        worktreePath: path,
        branch: status.branch,
        commit: await headCommit(path).catch(() => null),
      };
    }
  }

  const remote = collection.remoteUrl?.trim();
  if (!remote) {
    throw new ApiClientError(
      400,
      "git_error",
      "Remote URL clone tidak tersimpan. Jalankan Setup Git lagi dengan URL clone.",
    );
  }
  const workspace = await projectWorkspace(projectId).catch(() => null);
  const check = await checkCloneTarget(workspace, path);
  if (!check.ok) {
    // Folder ada tapi tidak sehat (detached) / tidak kosong → hapus lalu clone ulang.
    if (exists) await Deno.remove(path, { recursive: true }).catch(() => {});
    const retry = await checkCloneTarget(workspace, path);
    if (!retry.ok) {
      throw new ApiClientError(400, "git_error", retry.error ?? "Lokasi clone tidak valid.");
    }
  }

  await ensureParentDir(path);
  const cloned = await cloneRepository(remote, path, protocolFromUrl(remote)).catch((error) => {
    throw new ApiClientError(
      400,
      "git_error",
      `Clone ulang gagal: ${(error as Error).message}`,
    );
  });
  const branch = await currentBranch(cloned.path).catch(() => collection.branch ?? "");
  const commit = await headCommit(cloned.path).catch(() => null);
  const { updateCollectionRow } = await import("../../db/api-client.ts");
  await updateCollectionRow(collectionId, {
    repo_root: cloned.path,
    worktree_path: cloned.path,
    branch: branch || null,
    base_ref: branch ? `origin/${branch}` : null,
    last_commit: commit,
    remote_url: cloned.url,
    updated_at: new Date().toISOString(),
  });
  await record("api_collection.git_repair", {
    projectId,
    collectionId,
    worktreePath: cloned.path,
    gitSource: "clone",
  });
  return {
    repaired: true,
    action: "recloned",
    worktreePath: cloned.path,
    branch,
    commit,
  };
}
