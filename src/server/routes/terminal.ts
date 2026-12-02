/**
 * Route pengelolaan sesi terminal (dipakai panel Terminal dan agent chat).
 *
 * Pola modul mandiri (sama seperti `routes/doc-studio.ts`): mengembalikan `null`
 * bila path bukan milik modul ini, lalu dirangkai di `main.ts` — jadi `router.ts`
 * tidak perlu disentuh. Endpoint WebSocket `/api/projects/:id/terminal` tetap
 * ditangani `router.ts` → `terminal.ts` (sudah memakai registry sesi).
 *
 * Endpoint:
 * - `GET    /api/projects/:id/terminals`            daftar sesi + cuplikan output
 * - `GET    /api/projects/:id/terminals/:sessionId` detail + output (since/tailLines/ansi)
 * - `DELETE /api/projects/:id/terminals/:sessionId` matikan sesi (kill PTY)
 */
import { getProject } from "../../db/db.ts";
import { isAuthorized, json, record } from "../http.ts";
import {
  getTerminalSession,
  listTerminalSessions,
  readTerminalOutput,
  removeTerminalSession,
  serializeTerminalSession,
  type TerminalSession,
} from "../terminal-sessions.ts";

const LIST_PATTERN = /^\/api\/projects\/([^/]+)\/terminals$/;
const SESSION_PATTERN = /^\/api\/projects\/([^/]+)\/terminals\/([^/]+)$/;

const MAX_TAIL_LINES = 1_000;
const DEFAULT_TAIL_LINES = 200;
const MAX_OUTPUT_CHARS = 200_000;

/** Decode aman: segmen rusak (`%zz`) dibiarkan apa adanya. */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type TerminalRoute =
  | { kind: "list"; projectId: string }
  | { kind: "session"; projectId: string; sessionId: string };

/** Pencocokan path (method diperiksa di handler agar 405 eksplisit). */
export function matchTerminalRoute(pathname: string): TerminalRoute | null {
  const list = LIST_PATTERN.exec(pathname);
  if (list) return { kind: "list", projectId: safeDecode(list[1]) };
  const session = SESSION_PATTERN.exec(pathname);
  if (session) {
    return {
      kind: "session",
      projectId: safeDecode(session[1]),
      sessionId: safeDecode(session[2]),
    };
  }
  return null;
}

async function workspaceOf(
  projectId: string,
): Promise<{ workspace: string } | { error: Response }> {
  const project = await getProject(projectId);
  if (!project) return { error: json({ error: "project_not_found" }, 404) };
  const workspace = project.workspace_path?.trim();
  if (!workspace) return { error: json({ error: "workspace_required" }, 400) };
  return { workspace };
}

function numberParam(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function ownedSession(session: TerminalSession, workspace: string): boolean {
  return session.workspace === workspace;
}

async function handleList(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const resolved = await workspaceOf(projectId);
  if ("error" in resolved) return resolved.error;
  const sessions = listTerminalSessions(resolved.workspace).map(serializeTerminalSession);
  return json({ workspace: resolved.workspace, sessions });
}

async function handleSession(
  projectId: string,
  sessionId: string,
  req: Request,
): Promise<Response> {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "DELETE") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const resolved = await workspaceOf(projectId);
  if ("error" in resolved) return resolved.error;

  const session = getTerminalSession(sessionId);
  if (!session || !ownedSession(session, resolved.workspace)) {
    return json({ error: "session_not_found" }, 404);
  }

  if (method === "DELETE") {
    removeTerminalSession(session.id);
    await record("terminal.session_killed", { projectId, sessionId: session.id });
    return json({ ok: true, id: session.id });
  }

  const url = new URL(req.url);
  const tailLines = numberParam(url, "tailLines");
  const output = readTerminalOutput(session, {
    since: numberParam(url, "since"),
    tailLines: Math.min(Math.max(tailLines ?? DEFAULT_TAIL_LINES, 1), MAX_TAIL_LINES),
    ansi: url.searchParams.get("ansi") === "1",
    maxChars: MAX_OUTPUT_CHARS,
  });
  return json({ session: serializeTerminalSession(session), ...output });
}

/**
 * Handler modul terminal. Mengembalikan `null` bila path bukan milik modul ini
 * sehingga rantai handler di `main.ts` bisa lanjut.
 */
export async function handleTerminalRequest(req: Request): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const route = matchTerminalRoute(pathname);
  if (!route) return null;

  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  try {
    if (route.kind === "list") return await handleList(route.projectId, req);
    return await handleSession(route.projectId, route.sessionId, req);
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
