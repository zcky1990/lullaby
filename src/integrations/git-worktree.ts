/**
 * Integrasi **git worktree** untuk collection Menu API (LOCAL-A96517).
 *
 * Collection mode `git` tidak menulis ke working tree project: file-nya hidup di
 * **worktree terpisah di luar repo** (`{appDataDir}/worktrees/<project>/<slug>`)
 * pada branch `api/<slug>` (default). Alasannya ada di
 * `docs/adr/api-collection-git-worktree.md`.
 *
 * Semua helper di sini hanya membungkus `runGit` dari `src/integrations/git.ts`
 * (satu tempat resolusi binary git), ditambah guard:
 * - worktree ditolak bila berada **di dalam** workspace project,
 * - folder tujuan harus kosong, kecuali mode adopsi (`api-collection.json`),
 * - branch yang sudah ter-checkout di worktree lain dideteksi lebih awal dengan
 *   saran nama branch alternatif, karena `git worktree add -b` akan gagal.
 */
import { dirname, resolve } from "node:path";
import { isPathInside } from "../fs/paths-root.ts";
import { normalizeWorkspacePath, runGit } from "./git.ts";

export interface WorktreeEntry {
  path: string;
  branch: string | null;
  head: string | null;
  detached: boolean;
  bare: boolean;
  prunable: boolean;
}

export async function worktreeList(repoCwd: string): Promise<WorktreeEntry[]> {
  const result = await runGit(repoCwd, ["worktree", "list", "--porcelain"]);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || "git worktree list gagal");
  }
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      if (current) entries.push(current);
      current = {
        path: line.slice("worktree ".length).trim(),
        branch: null,
        head: null,
        detached: false,
        bare: false,
        prunable: false,
      };
      continue;
    }
    if (!current) continue;
    if (line.startsWith("HEAD ")) current.head = line.slice(5).trim();
    else if (line.startsWith("branch ")) {
      current.branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
    } else if (line === "detached") current.detached = true;
    else if (line === "bare") current.bare = true;
    else if (line.startsWith("prunable")) current.prunable = true;
  }
  if (current) entries.push(current);
  return entries;
}

/** Branch yang sedang ter-checkout (di worktree mana pun). */
export async function branchCheckedOutAt(
  repoCwd: string,
  branch: string,
): Promise<WorktreeEntry | null> {
  const name = branch.trim();
  const entries = await worktreeList(repoCwd).catch(() => []);
  return entries.find((entry) => entry.branch === name) ?? null;
}

export async function branchExists(repoCwd: string, branch: string): Promise<boolean> {
  const name = branch.trim();
  if (!name) return false;
  const result = await runGit(repoCwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
  return result.code === 0;
}

/** Saran nama branch bebas (`api/x`, `api/x-2`, …) bila bentrok. */
export async function suggestBranchName(repoCwd: string, base: string): Promise<string> {
  const root = base.trim().replace(/-\d+$/, "");
  for (let index = 1; index <= 50; index++) {
    const candidate = index === 1 ? root : `${root}-${index}`;
    if (!(await branchExists(repoCwd, candidate))) {
      const checkedOut = await branchCheckedOutAt(repoCwd, candidate);
      if (!checkedOut) return candidate;
    }
    const checkedOut = await branchCheckedOutAt(repoCwd, candidate);
    if (checkedOut) continue;
    if (!(await branchExists(repoCwd, candidate))) return candidate;
  }
  return `${root}-${Date.now()}`;
}

export async function currentBranch(cwd: string): Promise<string> {
  const result = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "git rev-parse gagal");
  return result.stdout.trim();
}

export async function revParse(cwd: string, ref: string): Promise<string> {
  const result = await runGit(cwd, ["rev-parse", "--verify", ref]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Ref tidak ditemukan: ${ref}`);
  return result.stdout.trim();
}

export async function headCommit(cwd: string): Promise<string | null> {
  const result = await runGit(cwd, ["rev-parse", "HEAD"]);
  return result.code === 0 ? result.stdout.trim() : null;
}

export async function remoteUrl(cwd: string): Promise<string | null> {
  const result = await runGit(cwd, ["remote", "get-url", "origin"]);
  return result.code === 0 ? result.stdout.trim() : null;
}

export interface AheadBehind {
  ahead: number;
  behind: number;
}

export async function aheadBehind(cwd: string): Promise<AheadBehind> {
  const result = await runGit(cwd, ["rev-list", "--left-right", "--count", "HEAD...@{u}"]);
  if (result.code !== 0) return { ahead: 0, behind: 0 };
  const [ahead = "0", behind = "0"] = result.stdout.trim().split(/\s+/);
  return { ahead: Number(ahead) || 0, behind: Number(behind) || 0 };
}

async function isEmptyDir(path: string): Promise<boolean> {
  const stat = await Deno.stat(path).catch(() => null);
  if (!stat) return true;
  if (!stat.isDirectory) return false;
  for await (const entry of Deno.readDir(path)) {
    if (entry.name === ".DS_Store") continue;
    return false;
  }
  return true;
}

export interface WorktreeTargetCheck {
  ok: boolean;
  exists: boolean;
  empty: boolean;
  adoptable: boolean;
  error?: string;
}

/**
 * Validasi lokasi worktree sebelum `git worktree add`:
 * - di luar workspace project,
 * - bukan folder yang sama dengan repo,
 * - kosong, atau berisi `api-collection.json` valid (mode adopsi).
 */
export async function checkWorktreeTarget(
  workspacePath: string | null,
  worktreePath: string,
): Promise<WorktreeTargetCheck> {
  const target = normalizeWorkspacePath(worktreePath);
  const fail = (error: string, exists = false, empty = false): WorktreeTargetCheck => ({
    ok: false,
    exists,
    empty,
    adoptable: false,
    error,
  });

  if (!target.trim()) return fail("Lokasi worktree wajib diisi.");
  if (workspacePath && isPathInside(workspacePath, target)) {
    return fail(
      `Worktree tidak boleh di dalam workspace project (${workspacePath}). ` +
        "Pakai folder terpisah, mis. di app data dir.",
    );
  }
  if (workspacePath && isPathInside(target, workspacePath)) {
    return fail("Worktree tidak boleh menjadi parent workspace project.");
  }

  const stat = await Deno.stat(target).catch(() => null);
  if (!stat) return { ok: true, exists: false, empty: true, adoptable: false };
  if (!stat.isDirectory) return fail(`Lokasi worktree bukan folder: ${target}`, true, false);

  const empty = await isEmptyDir(target);
  if (empty) return { ok: true, exists: true, empty, adoptable: false };

  const metaPath = resolve(target, "api-collection.json");
  const meta = await Deno.readTextFile(metaPath).catch(() => null);
  if (meta === null) {
    const entries: string[] = [];
    for await (const entry of Deno.readDir(target)) entries.push(entry.name);
    return fail(
      `Folder worktree tidak kosong (${entries.slice(0, 5).join(", ")}). ` +
        "Kosongkan, atau pilih mode adopsi bila folder berisi api-collection.json.",
      true,
      false,
    );
  }
  try {
    const parsed = JSON.parse(meta) as Record<string, unknown>;
    if (typeof parsed.name !== "string" || parsed.name.trim() === "") {
      return fail("api-collection.json tidak valid: field `name` wajib diisi.", true, false);
    }
  } catch {
    return fail("api-collection.json tidak valid (JSON rusak).", true, false);
  }
  return { ok: true, exists: true, empty: false, adoptable: true };
}

export interface WorktreeAddResult {
  path: string;
  branch: string;
  baseRef: string;
  adopted: boolean;
  commit: string | null;
}

export interface WorktreeAddOptions {
  /** `true` → buat branch baru (`-b`). `false` → pakai branch yang sudah ada. */
  createBranch?: boolean;
  adoptExisting?: boolean;
}

export async function worktreeAdd(
  repoCwd: string,
  worktreePath: string,
  branch: string,
  baseRef: string,
  options: WorktreeAddOptions = {},
): Promise<WorktreeAddResult> {
  const target = normalizeWorkspacePath(worktreePath);
  const createBranch = options.createBranch ?? true;

  if (createBranch) {
    const checkedOut = await branchCheckedOutAt(repoCwd, branch);
    if (checkedOut) {
      const suggestion = await suggestBranchName(repoCwd, branch);
      throw new Error(
        `Branch ${branch} sudah ter-checkout di worktree ${checkedOut.path}. ` +
          `Coba nama lain, mis. ${suggestion}.`,
      );
    }
    const result = await runGit(repoCwd, [
      "worktree",
      "add",
      "-b",
      branch,
      target,
      baseRef,
    ]);
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || "git worktree add gagal");
    }
  } else {
    // Adopsi: folder mungkin sudah terdaftar sebagai worktree repo ini.
    const existing = (await worktreeList(repoCwd).catch(() => []))
      .find((entry) => resolve(entry.path) === resolve(target));
    if (!existing) {
      const result = await runGit(repoCwd, ["worktree", "add", target, branch]);
      if (result.code !== 0) {
        throw new Error(result.stderr.trim() || result.stdout.trim() || "git worktree add gagal");
      }
    }
  }

  await Deno.mkdir(target, { recursive: true });
  const commit = await headCommit(target).catch(() => null);
  return {
    path: target,
    branch,
    baseRef,
    adopted: !createBranch,
    commit,
  };
}

export async function worktreeRemove(repoCwd: string, worktreePath: string): Promise<void> {
  const target = normalizeWorkspacePath(worktreePath);
  const result = await runGit(repoCwd, ["worktree", "remove", "--force", target]);
  if (result.code !== 0) {
    // Worktree bisa sudah "missing" (folder dihapus manual) → prune yang benar.
    const prune = await runGit(repoCwd, ["worktree", "prune"]);
    if (prune.code !== 0) {
      throw new Error(result.stderr.trim() || "git worktree remove gagal");
    }
    await Deno.remove(target, { recursive: true }).catch(() => {});
    return;
  }
  await Deno.remove(target, { recursive: true }).catch(() => {});
}

export async function worktreePrune(repoCwd: string): Promise<string> {
  const result = await runGit(repoCwd, ["worktree", "prune"]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "git worktree prune gagal");
  return result.stdout.trim();
}

export async function gitInit(cwd: string): Promise<void> {
  const result = await runGit(cwd, ["init"]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "git init gagal");
}

/** Commit; kalau identitas git user belum di-set, pakai identitas lokal aplikasi. */
export async function commitAll(cwd: string, message: string): Promise<string> {
  const staged = await runGit(cwd, ["add", "-A", "--", "."]);
  if (staged.code !== 0) {
    throw new Error(staged.stderr.trim() || "git add gagal");
  }
  const result = await runGit(cwd, ["commit", "-m", message]);
  if (result.code === 0) return result.stdout.trim();
  const detail = `${result.stderr}\n${result.stdout}`;
  if (/Please tell me who you are|unable to auto-detect email|empty ident name/i.test(detail)) {
    const fallback = await runGit(cwd, [
      "-c",
      "user.name=Lullaby",
      "-c",
      "user.email=lullaby@localhost",
      "commit",
      "-m",
      message,
    ]);
    if (fallback.code === 0) return fallback.stdout.trim();
    throw new Error(fallback.stderr.trim() || fallback.stdout.trim() || "git commit gagal");
  }
  throw new Error(result.stderr.trim() || result.stdout.trim() || "git commit gagal");
}

/** Commit pertama pada repo baru (dipakai saat `initRepo`). */
export async function initCommit(cwd: string, message = "chore: initial commit"): Promise<string> {
  return await commitAll(cwd, message);
}

export async function pushBranch(cwd: string, branch: string): Promise<string> {
  const name = branch.trim();
  if (!name || name.startsWith("-") || name.includes("..")) {
    throw new Error("Nama branch tidak valid.");
  }
  const result = await runGit(cwd, ["push", "-u", "origin", name]);
  if (result.code !== 0) {
    // stderr kredensial di-surface apa adanya; token tidak pernah disimpan.
    throw new Error(result.stderr.trim() || result.stdout.trim() || "git push gagal");
  }
  return (result.stdout || result.stderr).trim() || `Pushed origin/${name}.`;
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  const result = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  return result.code === 0 && result.stdout.trim() === "true";
}

/** Folder parent aman dibuat (dipakai sebelum `worktree add`). */
export async function ensureParentDir(worktreePath: string): Promise<void> {
  await Deno.mkdir(dirname(normalizeWorkspacePath(worktreePath)), { recursive: true });
}
