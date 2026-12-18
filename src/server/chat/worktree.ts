/**
 * NEXT-6 (LOCAL-99DF82) — Build paralel di **git worktree terisolasi**
 * ("Dream Mode").
 *
 * Chat Build biasanya menulis langsung ke `projects.workspace_path`, sehingga dua
 * tiket tidak bisa dikerjakan bersamaan. Dengan opsi "Run in isolated worktree",
 * run mendapat branch + worktree sementara di
 * `{appDataDir}/agent-worktrees/<project>/<label>-<stamp>` lalu agent (tool file
 * & shell) diarahkan ke root worktree itu — working tree utama tidak tersentuh.
 *
 * Semua operasi git memakai helper `src/integrations/git-worktree.ts` (satu
 * tempat resolusi binary git). Guard penting:
 * - worktree **wajib** di luar workspace project (`checkWorktreeTarget`),
 * - hanya path di bawah `{appDataDir}/agent-worktrees` yang boleh dihapus
 *   (`isAgentWorktreePath`), jadi cleanup tidak pernah menyentuh worktree Menu API
 *   (`{appDataDir}/worktrees`) atau folder pengguna,
 * - tanpa opsi worktree, `resolveRunWorkspace()` mengembalikan workspace utama
 *   (run biasa tidak berubah).
 */
import { join, resolve } from "node:path";
import { appDataDir } from "../../core/paths.ts";
import { listChatRunWorktreePaths, listProjects } from "../../db/db.ts";
import { isPathInside } from "../../fs/paths-root.ts";
import { checkGitRepository, normalizeWorkspacePath, runGit } from "../../integrations/git.ts";
import {
  checkWorktreeTarget,
  commitAll,
  currentBranch,
  ensureParentDir,
  headCommit,
  revParse,
  suggestBranchName,
  worktreeAdd,
  worktreeList,
  worktreePrune,
  worktreeRemove,
} from "../../integrations/git-worktree.ts";
import { runs } from "./state.ts";

export const AGENT_WORKTREE_DIR = "agent-worktrees";
/** Prefix branch worktree agent (`agent/<label>`). */
export const AGENT_BRANCH_PREFIX = "agent/";

const MAX_DIFF_CHARS = 200_000;

/** Root semua worktree agent (`{appDataDir}/agent-worktrees`). */
export function agentWorktreeRoot(): string {
  return join(appDataDir(), AGENT_WORKTREE_DIR);
}

function slugify(value: string, fallback = "run"): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || fallback;
}

/** true = path berada di dalam `{appDataDir}/agent-worktrees`. */
export function isAgentWorktreePath(path: string): boolean {
  const value = path.trim();
  if (!value) return false;
  const root = agentWorktreeRoot();
  const target = normalizeWorkspacePath(value);
  return target !== root && isPathInside(root, target);
}

/**
 * Guard NEXT-6: root kerja sebuah run. Tanpa worktree (`null`/kosong) run tetap
 * memakai working tree utama project — perilaku lama tidak berubah.
 */
export function resolveRunWorkspace(
  mainWorkspace: string | null,
  worktreePath?: string | null,
): string | null {
  const worktree = worktreePath?.trim();
  if (worktree) return worktree;
  return mainWorkspace;
}

export interface CreateAgentWorktreeInput {
  /** Working tree utama project (harus repo git). */
  workspace: string;
  projectId: string;
  /** Label pendek untuk nama branch/folder (mis. key tiket). */
  label: string;
}

export interface AgentWorktreeHandle {
  path: string;
  branch: string;
  /** Branch yang aktif di working tree utama saat worktree dibuat. */
  baseBranch: string;
  /** Commit asal branch worktree (SHA). */
  baseRef: string;
}

/** Buat branch + worktree sementara untuk satu run Build. */
export async function createAgentWorktree(
  input: CreateAgentWorktreeInput,
): Promise<AgentWorktreeHandle> {
  const workspace = normalizeWorkspacePath(input.workspace);
  if (!workspace) throw new Error("Workspace project belum diatur.");
  const check = await checkGitRepository(workspace);
  if (!check.ok) {
    throw new Error(
      `${check.error ?? "Workspace bukan git repository."} ` +
        "Worktree terisolasi butuh workspace berupa repo git.",
    );
  }

  const baseBranch = await currentBranch(workspace).catch(() => "HEAD");
  const baseRef = await revParse(workspace, "HEAD").catch(() => baseBranch);
  const label = slugify(input.label);
  const branch = await suggestBranchName(workspace, `${AGENT_BRANCH_PREFIX}${label}`);
  const dir = join(
    agentWorktreeRoot(),
    slugify(input.projectId, "project"),
    `${label}-${Date.now().toString(36)}`,
  );
  const target = await checkWorktreeTarget(workspace, dir);
  if (!target.ok) throw new Error(target.error ?? "Lokasi worktree tidak valid.");

  await ensureParentDir(dir);
  const added = await worktreeAdd(workspace, dir, branch, baseRef, { createBranch: true });
  return { path: added.path, branch: added.branch, baseBranch, baseRef };
}

export interface WorktreeFileChange {
  status: string;
  path: string;
  untracked: boolean;
}

async function mergeBase(repo: string, a: string, b: string): Promise<string | null> {
  const result = await runGit(repo, ["merge-base", a, b]);
  const value = result.stdout.trim();
  return result.code === 0 && value ? value : null;
}

async function countCommits(repo: string, range: string): Promise<number> {
  const result = await runGit(repo, ["rev-list", "--count", range]);
  if (result.code !== 0) return 0;
  return Number(result.stdout.trim()) || 0;
}

async function worktreeStatus(path: string): Promise<WorktreeFileChange[]> {
  const result = await runGit(path, ["status", "--porcelain"]);
  if (result.code !== 0) return [];
  const files: WorktreeFileChange[] = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const status = line.slice(0, 2);
    let filePath = line.slice(3).trim();
    if (filePath.includes(" -> ")) filePath = filePath.split(" -> ").pop() ?? filePath;
    if (!filePath) continue;
    files.push({ status, path: filePath, untracked: status === "??" });
  }
  return files;
}

/**
 * Worktree yang masih dipakai **run berjalan** di proses ini. Run yang sudah
 * selesai tapi menunggu review (`finishedAt` terisi) tidak lagi menulis ke
 * worktree, jadi tidak dihitung aktif.
 */
function liveWorktreePaths(): Set<string> {
  const live = new Set<string>();
  for (const run of runs.values()) {
    if (run.finishedAt !== undefined) continue;
    const path = run.worktreePath?.trim();
    if (path) live.add(resolve(path));
  }
  return live;
}

export interface AgentWorktreeSummary {
  path: string;
  branch: string;
  head: string | null;
  baseBranch: string;
  baseRef: string | null;
  /** Jumlah commit branch worktree di atas base. */
  commits: number;
  dirty: boolean;
  /** true = ada run hidup di memori yang memakai worktree ini. */
  active: boolean;
}

/** Daftar worktree agent milik satu repo (diurutkan per branch). */
export async function listAgentWorktrees(workspace: string): Promise<AgentWorktreeSummary[]> {
  const repo = normalizeWorkspacePath(workspace);
  if (!repo) return [];
  const baseBranch = await currentBranch(repo).catch(() => "");
  const live = liveWorktreePaths();
  const summaries: AgentWorktreeSummary[] = [];
  for (const entry of await worktreeList(repo).catch(() => [])) {
    if (!isAgentWorktreePath(entry.path)) continue;
    const branch = entry.branch ?? "";
    const baseRef = branch && baseBranch ? await mergeBase(repo, baseBranch, branch) : null;
    const commits = baseRef && branch ? await countCommits(repo, `${baseRef}..${branch}`) : 0;
    const files = await worktreeStatus(entry.path);
    summaries.push({
      path: resolve(entry.path),
      branch,
      head: entry.head,
      baseBranch,
      baseRef,
      commits,
      dirty: files.length > 0,
      active: live.has(resolve(entry.path)),
    });
  }
  return summaries.sort((a, b) => a.branch.localeCompare(b.branch));
}

export interface AgentWorktreeDiff {
  path: string;
  branch: string;
  baseBranch: string;
  baseRef: string | null;
  stat: string;
  diff: string;
  files: WorktreeFileChange[];
  commits: number;
  truncated: boolean;
}

/** Diff worktree terhadap base-nya (termasuk perubahan yang belum di-commit). */
export async function agentWorktreeDiff(
  workspace: string,
  worktreePath: string,
): Promise<AgentWorktreeDiff> {
  const repo = normalizeWorkspacePath(workspace);
  const dir = normalizeWorkspacePath(worktreePath);
  const entries = await worktreeList(repo).catch(() => []);
  const entry = entries.find((item) => resolve(item.path) === resolve(dir));
  if (!entry || !isAgentWorktreePath(dir)) {
    throw new Error("Worktree agent tidak ditemukan di repo project.");
  }
  const branch = entry.branch ?? "";
  const baseBranch = await currentBranch(repo).catch(() => "");
  const baseRef = branch && baseBranch ? await mergeBase(repo, baseBranch, branch) : null;
  const from = baseRef ?? "HEAD";
  const statResult = await runGit(dir, ["diff", "--stat", "--no-color", from]);
  const diffResult = await runGit(dir, ["diff", "--no-color", from]);
  const text = diffResult.code === 0 ? diffResult.stdout : "";
  const truncated = text.length > MAX_DIFF_CHARS;
  return {
    path: dir,
    branch,
    baseBranch,
    baseRef,
    stat: statResult.code === 0 ? statResult.stdout.trim() : "",
    diff: truncated ? `${text.slice(0, MAX_DIFF_CHARS)}\n…(diff dipotong)` : text,
    files: await worktreeStatus(dir),
    commits: baseRef && branch ? await countCommits(repo, `${baseRef}..${branch}`) : 0,
    truncated,
  };
}

/** Commit semua perubahan worktree (bila ada) supaya bisa di-merge. */
async function commitWorktreeChanges(
  worktreePath: string,
  message: string,
): Promise<string | null> {
  const staged = await runGit(worktreePath, ["add", "-A", "--", "."]);
  if (staged.code !== 0) {
    throw new Error(staged.stderr.trim() || "git add gagal di worktree.");
  }
  const pending = await runGit(worktreePath, ["diff", "--cached", "--quiet"]);
  if (pending.code === 0) return await headCommit(worktreePath).catch(() => null);
  await commitAll(worktreePath, message);
  return await headCommit(worktreePath).catch(() => null);
}

export type AgentWorktreeMergeMode = "merge" | "cherry-pick";

export interface MergeAgentWorktreeResult {
  output: string;
  branch: string;
  mode: AgentWorktreeMergeMode;
  commit: string | null;
}

/**
 * Bawa hasil worktree ke branch lokal yang sedang aktif: `merge` (--no-ff) atau
 * `cherry-pick`. Perubahan worktree yang belum di-commit di-commit dulu; bila
 * git gagal (mis. konflik), operasinya dibatalkan supaya repo tidak setengah jalan.
 */
export async function mergeAgentWorktree(
  workspace: string,
  worktreePath: string,
  mode: AgentWorktreeMergeMode = "merge",
): Promise<MergeAgentWorktreeResult> {
  const repo = normalizeWorkspacePath(workspace);
  const dir = normalizeWorkspacePath(worktreePath);
  const entries = await worktreeList(repo).catch(() => []);
  const entry = entries.find((item) => resolve(item.path) === resolve(dir));
  if (!entry || !isAgentWorktreePath(dir)) {
    throw new Error("Worktree agent tidak ditemukan di repo project.");
  }
  const branch = entry.branch ?? "";
  if (!branch) throw new Error("Worktree dalam kondisi detached (tanpa branch).");

  const commit = await commitWorktreeChanges(dir, `chore(agent): ${branch}`);
  const baseBranch = await currentBranch(repo).catch(() => "");
  const baseRef = baseBranch ? await mergeBase(repo, baseBranch, branch) : null;

  if (mode === "cherry-pick") {
    const range = baseRef ? `${baseRef}..${branch}` : branch;
    const total = await countCommits(repo, range);
    if (total === 0) {
      throw new Error("Tidak ada commit di branch worktree untuk di-cherry-pick.");
    }
    const result = await runGit(repo, ["cherry-pick", range]);
    if (result.code !== 0) {
      await runGit(repo, ["cherry-pick", "--abort"]).catch(() => {});
      throw new Error(result.stderr.trim() || result.stdout.trim() || "git cherry-pick gagal");
    }
    return {
      output: (result.stdout || result.stderr).trim() || `Cherry-pick ${branch}.`,
      branch,
      mode,
      commit,
    };
  }

  const result = await runGit(repo, ["merge", "--no-ff", branch, "-m", `Merge ${branch}`]);
  if (result.code !== 0) {
    await runGit(repo, ["merge", "--abort"]).catch(() => {});
    throw new Error(result.stderr.trim() || result.stdout.trim() || "git merge gagal");
  }
  return {
    output: (result.stdout || result.stderr).trim() || `Merged ${branch}.`,
    branch,
    mode,
    commit,
  };
}

export interface DiscardAgentWorktreeResult {
  path: string;
  branch: string | null;
  branchDeleted: boolean;
}

/** Buang worktree (`git worktree remove --force`) + prune + hapus branch-nya. */
export async function discardAgentWorktree(
  workspace: string,
  worktreePath: string,
): Promise<DiscardAgentWorktreeResult> {
  const repo = normalizeWorkspacePath(workspace);
  const dir = normalizeWorkspacePath(worktreePath);
  if (!isAgentWorktreePath(dir)) {
    throw new Error("Path bukan worktree agent (di luar app data dir aplikasi).");
  }
  // Build paralel: worktree yang masih dipakai run hidup tidak boleh dibuang —
  // agent akan menulis ke folder yang sudah hilang.
  if (liveWorktreePaths().has(resolve(dir))) {
    throw new Error(
      "Worktree masih dipakai run aktif. Hentikan run-nya dulu sebelum membuang worktree.",
    );
  }
  const entries = await worktreeList(repo).catch(() => []);
  const entry = entries.find((item) => resolve(item.path) === resolve(dir));
  const branch = entry?.branch ?? null;
  if (entry) await worktreeRemove(repo, dir);
  else await Deno.remove(dir, { recursive: true }).catch(() => {});

  let branchDeleted = false;
  if (branch) {
    const result = await runGit(repo, ["branch", "-D", branch]);
    branchDeleted = result.code === 0;
  }
  await worktreePrune(repo).catch(() => "");
  return { path: dir, branch, branchDeleted };
}

async function readDirSafe(dir: string): Promise<Deno.DirEntry[]> {
  const entries: Deno.DirEntry[] = [];
  try {
    for await (const entry of Deno.readDir(dir)) entries.push(entry);
  } catch {
    // folder belum ada / tidak bisa dibaca
  }
  return entries;
}

/** Folder sisa di `{appDataDir}/agent-worktrees` yang tidak terdaftar di git. */
async function removeStrayDirs(registered: Set<string>): Promise<number> {
  const root = agentWorktreeRoot();
  let removed = 0;
  for (const projectDir of await readDirSafe(root)) {
    if (!projectDir.isDirectory) continue;
    const projectPath = join(root, projectDir.name);
    let leaves = 0;
    let live = 0;
    for (const leaf of await readDirSafe(projectPath)) {
      if (!leaf.isDirectory) continue;
      leaves++;
      const leafPath = resolve(projectPath, leaf.name);
      if (registered.has(leafPath)) {
        live++;
        continue;
      }
      await Deno.remove(leafPath, { recursive: true }).catch(() => {});
      removed++;
    }
    if (leaves > 0 && live === 0) {
      await Deno.remove(projectPath, { recursive: true }).catch(() => {});
    }
  }
  return removed;
}

export interface CleanupAgentWorktreesResult {
  /** Worktree yang dibuang beserta branch-nya (bila branch-nya sudah merged). */
  removed: string[];
  branches: string[];
  /** Folder sisa (tidak terdaftar sebagai worktree git) yang dihapus. */
  prunedDirs: number;
  /** Jumlah worktree yang masih dirujuk record run / run hidup. */
  kept: number;
}

export interface CleanupAgentWorktreesInput {
  workspaces: string[];
  /** Path worktree yang harus dipertahankan (masih dirujuk record run). */
  keepPaths: string[];
}

/**
 * Bersihkan worktree agent yatim: yang tidak lagi dirujuk record `chat_runs`
 * mana pun dan tidak dipakai run hidup (mis. sisa crash sebelum record run
 * tersimpan). Branch yang belum ter-merge **tidak** dihapus (`git branch -d`).
 */
export async function cleanupAgentWorktrees(
  options: CleanupAgentWorktreesInput,
): Promise<CleanupAgentWorktreesResult> {
  const keep = new Set<string>();
  for (const raw of options.keepPaths) {
    const normalized = normalizeWorkspacePath(raw);
    if (normalized) keep.add(resolve(normalized));
  }
  const removed: string[] = [];
  const branches: string[] = [];
  const registered = new Set<string>();

  for (const raw of options.workspaces) {
    const repo = normalizeWorkspacePath(raw);
    if (!repo) continue;
    const check = await checkGitRepository(repo);
    if (!check.ok) continue;
    const entries = await worktreeList(repo).catch(() => []);
    for (const entry of entries) registered.add(resolve(entry.path));
    for (const entry of entries) {
      if (!isAgentWorktreePath(entry.path)) continue;
      const path = resolve(entry.path);
      if (keep.has(path)) continue;
      try {
        await worktreeRemove(repo, path);
        removed.push(path);
        if (entry.branch) {
          const deleted = await runGit(repo, ["branch", "-d", entry.branch]);
          if (deleted.code === 0) branches.push(entry.branch);
        }
      } catch {
        // biarkan; dicoba lagi saat aplikasi start berikutnya
      }
    }
    await worktreePrune(repo).catch(() => "");
  }

  const prunedDirs = await removeStrayDirs(registered);
  return { removed, branches, prunedDirs, kept: keep.size };
}

/**
 * Cleanup otomatis saat start (daemon restart): worktree yang masih punya record
 * `chat_runs` atau run hidup dipertahankan supaya diff-nya tetap bisa di-merge.
 */
export async function cleanupOrphanAgentWorktrees(): Promise<CleanupAgentWorktreesResult> {
  const projects = await listProjects().catch(() => []);
  const workspaces = projects
    .map((project) => project.workspace_path?.trim() ?? "")
    .filter((path) => path.length > 0);
  const keepPaths = new Set<string>(await listChatRunWorktreePaths().catch(() => []));
  for (const path of liveWorktreePaths()) keepPaths.add(path);
  return await cleanupAgentWorktrees({ workspaces, keepPaths: [...keepPaths] });
}
