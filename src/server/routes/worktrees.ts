import { z } from "zod";
import { getProject, listChatRunWorktrees } from "../../db/db.ts";
import { isAuthorized, json, readJson, record } from "../http.ts";
import {
  agentWorktreeDiff,
  type AgentWorktreeMergeMode,
  discardAgentWorktree,
  listAgentWorktrees,
  mergeAgentWorktree,
} from "../chat/worktree.ts";

/**
 * NEXT-6 (LOCAL-99DF82) — worktree agent (Build paralel / "Dream Mode").
 *
 * ```
 * GET  /api/projects/:id/worktrees                  daftar worktree aktif + run-nya
 * GET  /api/projects/:id/worktrees/diff?path=…      diff worktree vs base
 * POST /api/projects/:id/worktrees/merge            body { path, mode? }  merge/cherry-pick ke branch lokal
 * POST /api/projects/:id/worktrees/discard          body { path }         buang worktree (cleanup + prune)
 * ```
 *
 * Modul mandiri (pola `routes/chat-runs.ts`): mengembalikan `null` bila path
 * bukan milik modul ini, lalu dirangkai di `main.ts` sehingga `router.ts` tidak
 * perlu diubah. **Buat PR** memakai endpoint PROD-4 yang sudah ada
 * (`POST /api/projects/:id/github/pull-request` dengan `head` = branch worktree).
 */
const LIST_PATTERN = /^\/api\/projects\/([^/]+)\/worktrees$/;
const ACTION_PATTERN = /^\/api\/projects\/([^/]+)\/worktrees\/(diff|merge|discard)$/;

const WorktreePathInput = z.object({
  path: z.string().trim().min(1).max(2000),
});

const MergeWorktreeInput = z.object({
  path: z.string().trim().min(1).max(2000),
  mode: z.enum(["merge", "cherry-pick"]).optional(),
});

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function resolveWorkspace(projectId: string): Promise<string | Response> {
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);
  const workspace = project.workspace_path?.trim();
  if (!workspace) return json({ error: "Workspace project belum diatur." }, 400);
  return workspace;
}

interface WorktreeRunInfo {
  runId: string;
  sessionId: string;
  status: string;
  createdAt: string;
}

async function handleList(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const workspace = await resolveWorkspace(projectId);
  if (workspace instanceof Response) return workspace;

  const worktrees = await listAgentWorktrees(workspace);
  const allRuns = await listChatRunWorktrees().catch(() => []);
  const runs = allRuns.filter((row) => row.project_id === projectId);
  const byPath = new Map(runs.map((row) => [row.worktree_path, row]));

  const items: unknown[] = [];
  for (const worktree of worktrees) {
    const run = byPath.get(worktree.path);
    let runInfo: WorktreeRunInfo | null = null;
    if (run) {
      runInfo = {
        runId: run.id,
        sessionId: run.session_id,
        status: run.status,
        createdAt: run.created_at,
      };
    }
    items.push({ ...worktree, run: runInfo });
  }

  return json({ workspace, worktrees: items });
}

async function handleDiff(projectId: string, url: URL, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const workspace = await resolveWorkspace(projectId);
  if (workspace instanceof Response) return workspace;
  const path = url.searchParams.get("path")?.trim() ?? "";
  if (!path) return json({ error: "path_required" }, 400);
  try {
    return json({ worktree: await agentWorktreeDiff(workspace, path) });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
}

async function handleMerge(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const workspace = await resolveWorkspace(projectId);
  if (workspace instanceof Response) return workspace;
  const parsed = MergeWorktreeInput.safeParse(await readJson(req));
  if (!parsed.success) {
    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
  }
  const mode: AgentWorktreeMergeMode = parsed.data.mode ?? "merge";
  try {
    const result = await mergeAgentWorktree(workspace, parsed.data.path, mode);
    await record("agent_worktree.merged", {
      projectId,
      path: parsed.data.path,
      branch: result.branch,
      mode,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
}

async function handleDiscard(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const workspace = await resolveWorkspace(projectId);
  if (workspace instanceof Response) return workspace;
  const parsed = WorktreePathInput.safeParse(await readJson(req));
  if (!parsed.success) {
    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
  }
  try {
    const result = await discardAgentWorktree(workspace, parsed.data.path);
    await record("agent_worktree.discarded", {
      projectId,
      path: result.path,
      branch: result.branch,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
}

/** Handler modul worktree agent; `null` bila path bukan milik modul ini. */
export async function handleWorktreeRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const list = LIST_PATTERN.exec(url.pathname);
  const action = list ? null : ACTION_PATTERN.exec(url.pathname);
  if (!list && !action) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  try {
    if (list) return await handleList(safeDecode(list[1]), req);
    if (!action) return null;
    const projectId = safeDecode(action[1]);
    if (action[2] === "diff") return await handleDiff(projectId, url, req);
    if (action[2] === "merge") return await handleMerge(projectId, req);
    return await handleDiscard(projectId, req);
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
