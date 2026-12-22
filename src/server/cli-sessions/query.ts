import { listChatSessions, listProjects, type ProjectRow } from "../../db/db.ts";
import { worktreeList } from "../../integrations/git-worktree.ts";
import { pathBelongsTo } from "./paths.ts";
import { scanCliSessions } from "./scan.ts";
import type { CliSessionScope, CliSessionSummary } from "./types.ts";

export function parseCliSessionScope(value: string | null): CliSessionScope {
  if (value === "project" || value === "all" || value === "workspace") return value;
  return "workspace";
}

async function projectRoots(project: ProjectRow, scope: CliSessionScope): Promise<string[]> {
  const workspace = project.workspace_path?.trim() ?? "";
  if (!workspace) return [];
  const roots = [workspace];
  if (scope === "workspace") return roots;
  try {
    const trees = await worktreeList(workspace);
    for (const tree of trees) {
      if (tree.path) roots.push(tree.path);
    }
  } catch {
    // workspace tanpa git: cukup path workspace
  }
  return roots;
}

export async function listCliSessions(input: {
  scope: CliSessionScope;
  projectId?: string | null;
  query?: string | null;
}): Promise<{ sessions: CliSessionSummary[]; scope: CliSessionScope; projectId: string | null }> {
  const scope = input.scope;
  const projectId = input.projectId?.trim() || null;
  const query = input.query?.trim().toLowerCase() ?? "";
  const scanned = await scanCliSessions();
  let sessions = scanned;

  if (scope !== "all") {
    if (!projectId) {
      return { sessions: [], scope, projectId };
    }
    const projects = await listProjects();
    const project = projects.find((item) => item.id === projectId) ?? null;
    if (!project) return { sessions: [], scope, projectId };
    const roots = await projectRoots(project, scope);
    const linked = new Set(
      (await listChatSessions(project.id))
        .map((row) => row.cli_session_id?.trim())
        .filter((id): id is string => !!id),
    );
    sessions = scanned.filter((session) =>
      pathBelongsTo(roots, session.workspacePath) ||
      (scope === "project" && linked.has(session.id))
    );
  }

  if (query) {
    sessions = sessions.filter((session) =>
      session.title.toLowerCase().includes(query) ||
      session.preview.toLowerCase().includes(query) ||
      session.id.toLowerCase().includes(query) ||
      (session.workspacePath ?? "").toLowerCase().includes(query)
    );
  }

  return { sessions, scope, projectId };
}

export async function resolveCliSessionProject(
  session: CliSessionSummary,
  fallbackProjectId?: string | null,
): Promise<ProjectRow | null> {
  const projects = await listProjects();
  let best: { project: ProjectRow; length: number } | null = null;
  if (session.workspacePath) {
    for (const project of projects) {
      const workspace = project.workspace_path?.trim();
      if (!workspace) continue;
      if (!pathBelongsTo([workspace], session.workspacePath)) continue;
      if (!best || workspace.length > best.length) {
        best = { project, length: workspace.length };
      }
    }
  }
  if (best) return best.project;
  const fallback = fallbackProjectId?.trim();
  if (!fallback) return null;
  return projects.find((item) => item.id === fallback) ?? null;
}
