import { GitApplyPatchInput } from "../../config/schema_git.ts";
import { GitPathsInput } from "../../config/schema.ts";
import { getProject } from "../../db/db.ts";
import { resolveWithin } from "../../fs/workspace.ts";
import { checkedPaths, checkGitRepository, getStatus, runGit } from "../../integrations/git.ts";
import { patchScopeError } from "../git-patch.ts";
import { HttpError, isAuthorized, json, readJson, record } from "../http.ts";

const PROJECT_GIT_ACTION_PATTERN = /^\/api\/projects\/([^/]+)\/git\/(discard|apply-patch)$/;

/**
 * Reset perubahan satu file: untracked = hapus file, tracked = kembali ke HEAD
 * (index + working tree). Return jumlah file yang diproses.
 */
async function discardPaths(cwd: string, paths: string[]): Promise<number> {
  const checked = checkedPaths(cwd, paths);
  const status = await getStatus(cwd);
  const untracked = new Set(status.untracked.map((file) => file.path));
  let count = 0;

  for (const path of checked) {
    const target = resolveWithin(cwd, path);
    if (!target) throw new Error(`Path di luar workspace: ${path}`);

    if (untracked.has(path)) {
      await Deno.remove(target, { recursive: true }).catch(() => {});
      count += 1;
      continue;
    }

    const restore = await runGit(cwd, [
      "restore",
      "--source=HEAD",
      "--staged",
      "--worktree",
      "--",
      path,
    ]);
    if (restore.code === 0) {
      count += 1;
      continue;
    }

    await runGit(cwd, ["reset", "--quiet", "HEAD", "--", path]);
    const inHead = await runGit(cwd, ["cat-file", "-e", `HEAD:${path}`]);
    if (inHead.code === 0) {
      const checkout = await runGit(cwd, ["checkout", "--", path]);
      if (checkout.code !== 0) {
        throw new Error(checkout.stderr.trim() || `Gagal reset ${path}`);
      }
    } else {
      await Deno.remove(target, { recursive: true }).catch(() => {});
    }
    count += 1;
  }

  return count;
}

async function applyPatch(
  cwd: string,
  input: { path: string; patch: string; cached: boolean; reverse: boolean },
): Promise<void> {
  const target = resolveWithin(cwd, input.path);
  if (!target) throw new Error("Path di luar workspace.");
  const scopeError = patchScopeError(input.patch, input.path);
  if (scopeError) throw new Error(scopeError);

  const file = await Deno.makeTempFile({ prefix: "rnd-git-", suffix: ".patch" });
  try {
    const text = input.patch.endsWith("\n") ? input.patch : `${input.patch}\n`;
    await Deno.writeTextFile(file, text);
    const args = ["apply", "--whitespace=nowarn"];
    if (input.cached) args.push("--cached");
    if (input.reverse) args.push("--reverse");
    args.push(file);
    const result = await runGit(cwd, args);
    if (result.code !== 0) {
      throw new Error(
        result.stderr.trim() || result.stdout.trim() || `git apply gagal (exit ${result.code})`,
      );
    }
  } finally {
    await Deno.remove(file).catch(() => {});
  }
}

/**
 * Cwd repo untuk sebuah project, atau `Response` error siap kirim.
 * Dipakai modul route git lain (`git-file-view.ts`, VSX-8).
 */
export async function resolveGitCwd(projectId: string): Promise<string | Response> {
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);
  const workspace = project.workspace_path?.trim();
  if (!workspace) return json({ error: "Workspace project belum diatur." }, 400);
  const check = await checkGitRepository(workspace);
  if (!check.ok) {
    return json({ error: check.error ?? "Workspace bukan git repository." }, 400);
  }
  return check.cwd;
}

/**
 * Route git tambahan (SourceTree-like) yang dimount dari `main.ts` sebelum
 * `handleCoreRequest`:
 * - `POST /api/projects/:id/git/discard` — reset/remove perubahan per file
 *   (untracked = hapus file, tracked = `git restore --source=HEAD`).
 * - `POST /api/projects/:id/git/apply-patch` — partial staging per hunk
 *   (`git apply --cached`) dan discard hunk (`git apply --reverse`).
 * Mengembalikan `null` bila path bukan milik modul ini.
 */
export async function handleGitActionRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const match = PROJECT_GIT_ACTION_PATTERN.exec(url.pathname);
  if (!match) return null;

  if (req.method.toUpperCase() !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const projectId = decodeURIComponent(match[1]);
  const action = match[2];

  try {
    const cwd = await resolveGitCwd(projectId);
    if (cwd instanceof Response) return cwd;

    if (action === "discard") {
      const parsed = GitPathsInput.safeParse(await readJson(req));
      if (!parsed.success) {
        return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
      }
      const count = await discardPaths(cwd, parsed.data.paths);
      await record("git.discard", { projectId, count });
      return json({ ok: true, count });
    }

    const parsed = GitApplyPatchInput.safeParse(await readJson(req));
    if (!parsed.success) {
      return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
    }
    await applyPatch(cwd, parsed.data);
    await record("git.apply_patch", {
      projectId,
      path: parsed.data.path,
      cached: parsed.data.cached,
      reverse: parsed.data.reverse,
    });
    return json({ ok: true });
  } catch (error) {
    if (error instanceof HttpError) return json(error.body, error.status);
    return json({ error: (error as Error).message }, 400);
  }
}
