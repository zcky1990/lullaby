/**
 * NEXT-1 (LOCAL-435FC7): tool baca Git untuk agent chat.
 *
 * Semua tool di sini **read-only** — hanya `git status`, `git diff`, dan
 * `git log`. Tidak ada operasi yang menyentuh index, working tree, branch, atau
 * remote, jadi aman dipakai di mode Plan maupun Build.
 */
import { resolveWithin } from "../../fs/workspace.ts";
import { checkGitRepository, getStatus, listCommits, runGit } from "../../integrations/git.ts";

const DEFAULT_LOG_LIMIT = 20;
const MAX_LOG_LIMIT = 100;
const MAX_DIFF_CHARS = 40_000;

/** Nama tool git read-only (dipakai registry + allowlist mode Plan). */
export const GIT_TOOL_NAMES: ReadonlySet<string> = new Set(["git_status", "git_diff", "git_log"]);

function truncate(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max)}\n… (dipotong)`;
}

function normalizePathArg(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\\/g, "/") : "";
}

async function repoRoot(workspace: string | null): Promise<{ cwd: string } | { error: string }> {
  if (!workspace) return { error: "workspace belum diatur untuk project ini." };
  const check = await checkGitRepository(workspace);
  if (!check.ok) return { error: check.error ?? "workspace bukan git repository." };
  return { cwd: check.cwd };
}

export async function gitStatusTool(workspace: string | null): Promise<string> {
  const root = await repoRoot(workspace);
  if ("error" in root) return `Error: ${root.error}`;
  try {
    const status = await getStatus(root.cwd);
    return JSON.stringify(
      {
        branch: status.branch,
        ahead: status.ahead,
        behind: status.behind,
        clean: status.clean,
        staged: status.staged.map((file) => `${file.status} ${file.path}`),
        unstaged: status.unstaged.map((file) => `${file.status} ${file.path}`),
        untracked: status.untracked.map((file) => file.path),
      },
      null,
      2,
    );
  } catch (error) {
    return `Error: ${(error as Error).message}`;
  }
}

export async function gitDiffTool(
  workspace: string | null,
  args: Record<string, unknown>,
): Promise<string> {
  const root = await repoRoot(workspace);
  if ("error" in root) return `Error: ${root.error}`;

  const path = normalizePathArg(args.path);
  // Tolak pathspec magic (`:(glob)…`) dan glob: `path` harus satu path nyata.
  if (path && (path.startsWith(":") || /[*?[\]]/.test(path))) {
    return `Error: path git tidak valid: ${path}`;
  }
  // Path argumen tidak boleh keluar dari workspace (sama seperti tool file lain).
  if (path && !resolveWithin(root.cwd, path)) {
    return `Error: path di luar workspace: ${path}`;
  }

  const staged = args.staged === true;
  const command = ["diff", "--no-color"];
  if (staged) command.push("--cached");
  if (path) command.push("--", path);

  const result = await runGit(root.cwd, command);
  if (result.code !== 0) {
    return `Error: ${result.stderr.trim() || `git diff gagal (exit ${result.code})`}`;
  }
  const body = truncate(result.stdout, MAX_DIFF_CHARS);
  if (!body) {
    const where = path ? ` untuk ${path}` : "";
    return `(tidak ada diff${where}${staged ? " di index" : ""})`;
  }
  return body;
}

export async function gitLogTool(
  workspace: string | null,
  args: Record<string, unknown>,
): Promise<string> {
  const root = await repoRoot(workspace);
  if ("error" in root) return `Error: ${root.error}`;

  const rawLimit = Number(args.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1
    ? Math.min(Math.trunc(rawLimit), MAX_LOG_LIMIT)
    : DEFAULT_LOG_LIMIT;

  const commits = await listCommits(root.cwd, limit);
  if (!commits.length) return "(belum ada commit)";

  return JSON.stringify(
    {
      count: commits.length,
      commits: commits.map((commit) => ({
        hash: commit.short,
        subject: commit.subject,
        author: commit.author,
        date: commit.date,
        ...(commit.refs ? { refs: commit.refs } : {}),
      })),
    },
    null,
    2,
  );
}

export async function executeGitTool(
  workspace: string | null,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  if (name === "git_status") return await gitStatusTool(workspace);
  if (name === "git_diff") return await gitDiffTool(workspace, args);
  if (name === "git_log") return await gitLogTool(workspace, args);
  return `Unknown tool: ${name}`;
}
