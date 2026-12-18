/**
 * LOCAL-9E4116: route inspeksi/konfigurasi isolate terminal per chat session.
 *
 * Modul mandiri (pola `routes/chat-runs.ts`): mengembalikan `null` bila path
 * bukan milik modul ini, lalu dirangkai di `main.ts` sebelum router inti.
 *
 * - `GET    /api/projects/:id/chat/sessions/:sid/terminal-access`
 *     keputusan allow/not-allow + audit perubahan + isolate aktif.
 * - `PUT    /api/projects/:id/chat/sessions/:sid/terminal-access` `{ decision }`
 *     ubah keputusan (allow ⇄ not-allow) kapan saja; berlaku untuk perintah
 *     berikutnya (revoke langsung memblok).
 * - `GET    /api/projects/:id/chat/sessions/:sid/terminal-commands?limit=`
 *     riwayat perintah isolate: pelaku (AI), waktu, exit code, durasi, output
 *     (LOCAL-67BE3F — panel aktivitas read-only di chat, disertai
 *     `retention` supaya UI tahu batas yang dipakai server).
 * - `DELETE /api/projects/:id/chat/sessions/:sid/terminal-isolate`
 *     hentikan isolate sesi (perintah berjalan dibunuh; perintah berikutnya
 *     membuat isolate baru).
 */
import {
  CHAT_TERMINAL_COMMAND_RETENTION,
  type ChatTerminalCommandRow,
  getChatTerminalAccess,
  listChatTerminalAccessEvents,
  listChatTerminalCommands,
  normalizeTerminalAccessDecision,
  setChatTerminalAccess,
} from "../../db/chat-terminal.ts";
import { getChatSession } from "../../db/db.ts";
import { isAuthorized, json, readJson, record } from "../http.ts";
import {
  getChatIsolate,
  MAX_COMMAND_OUTPUT_CHARS,
  serializeChatIsolate,
  terminateChatIsolate,
} from "../chat/terminal-isolate.ts";

const ACCESS_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/sessions\/([^/]+)\/terminal-access$/;
const COMMANDS_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/sessions\/([^/]+)\/terminal-commands$/;
const ISOLATE_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/sessions\/([^/]+)\/terminal-isolate$/;

const DEFAULT_COMMAND_LIMIT = 50;
const MAX_COMMAND_LIMIT = 200;

export type ChatTerminalRoute =
  | { kind: "access"; projectId: string; sessionId: string }
  | { kind: "commands"; projectId: string; sessionId: string }
  | { kind: "isolate"; projectId: string; sessionId: string };

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function matchChatTerminalRoute(pathname: string): ChatTerminalRoute | null {
  const access = ACCESS_PATTERN.exec(pathname);
  if (access) {
    return {
      kind: "access",
      projectId: safeDecode(access[1]),
      sessionId: safeDecode(access[2]),
    };
  }
  const commands = COMMANDS_PATTERN.exec(pathname);
  if (commands) {
    return {
      kind: "commands",
      projectId: safeDecode(commands[1]),
      sessionId: safeDecode(commands[2]),
    };
  }
  const isolate = ISOLATE_PATTERN.exec(pathname);
  if (isolate) {
    return {
      kind: "isolate",
      projectId: safeDecode(isolate[1]),
      sessionId: safeDecode(isolate[2]),
    };
  }
  return null;
}

async function sessionOf(projectId: string, sessionId: string): Promise<Response | null> {
  const session = await getChatSession(sessionId);
  if (!session || session.project_id !== projectId) {
    return json({ error: "session_not_found" }, 404);
  }
  return null;
}

function serializeCommand(row: ChatTerminalCommandRow) {
  return {
    id: row.id,
    sessionId: row.session_id,
    command: row.command,
    cwd: row.cwd,
    isolateId: row.isolate_id,
    // Semua baris `chat_terminal_commands` ditulis oleh tool AI
    // `run_terminal_command`, jadi pelakunya selalu AI (LOCAL-67BE3F).
    actor: "ai",
    status: row.status,
    exitCode: row.exit_code,
    durationMs: row.duration_ms,
    stdout: row.stdout,
    stderr: row.stderr,
    output: row.output,
    error: row.error,
    truncated: row.truncated !== 0,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

async function accessPayload(sessionId: string) {
  const [row, events] = await Promise.all([
    getChatTerminalAccess(sessionId),
    listChatTerminalAccessEvents(sessionId),
  ]);
  const isolate = getChatIsolate(sessionId);
  return {
    sessionId,
    access: row
      ? {
        decision: normalizeTerminalAccessDecision(row.decision) ?? row.decision,
        decidedBy: row.decided_by,
        decidedAt: row.decided_at,
        updatedAt: row.updated_at,
      }
      : null,
    events: events.map((event) => ({
      id: event.id,
      decision: normalizeTerminalAccessDecision(event.decision) ?? event.decision,
      actor: event.actor,
      reason: event.reason,
      createdAt: event.created_at,
    })),
    isolate: isolate ? serializeChatIsolate(isolate) : null,
  };
}

async function handleAccess(
  projectId: string,
  sessionId: string,
  req: Request,
): Promise<Response> {
  const method = req.method.toUpperCase();
  const missing = await sessionOf(projectId, sessionId);
  if (missing) return missing;

  if (method === "GET") {
    return json(await accessPayload(sessionId));
  }
  if (method !== "PUT" && method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const body = (await readJson(req).catch(() => null)) as { decision?: unknown } | null;
  const decision = normalizeTerminalAccessDecision(body?.decision);
  if (!decision) {
    return json({
      error: "invalid_input",
      message: 'decision wajib diisi: "allow" atau "not-allow".',
    }, 400);
  }
  await setChatTerminalAccess(sessionId, decision, {
    actor: "user",
    reason: decision === "allow" ? "Diubah lewat pengaturan akses terminal" : "Dicabut pengguna",
  });
  await record("chat.terminal_access_changed", { projectId, sessionId, decision });
  return json(await accessPayload(sessionId));
}

async function handleCommands(
  projectId: string,
  sessionId: string,
  req: Request,
  url: URL,
): Promise<Response> {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const missing = await sessionOf(projectId, sessionId);
  if (missing) return missing;

  const raw = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(raw) && raw > 0
    ? Math.min(MAX_COMMAND_LIMIT, Math.floor(raw))
    : DEFAULT_COMMAND_LIMIT;
  const rows = await listChatTerminalCommands(sessionId, limit);
  const isolate = getChatIsolate(sessionId);
  return json({
    sessionId,
    isolate: isolate ? serializeChatIsolate(isolate) : null,
    retention: {
      maxCommands: CHAT_TERMINAL_COMMAND_RETENTION,
      maxOutputChars: MAX_COMMAND_OUTPUT_CHARS,
    },
    commands: rows.map(serializeCommand),
  });
}

async function handleIsolate(
  projectId: string,
  sessionId: string,
  req: Request,
): Promise<Response> {
  if (req.method.toUpperCase() !== "DELETE" && req.method.toUpperCase() !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const missing = await sessionOf(projectId, sessionId);
  if (missing) return missing;

  const terminated = terminateChatIsolate(sessionId, "Dihentikan pengguna");
  if (terminated) {
    await record("chat.terminal_isolate_terminated", { projectId, sessionId });
  }
  const isolate = getChatIsolate(sessionId);
  return json({
    ok: true,
    terminated,
    isolate: isolate ? serializeChatIsolate(isolate) : null,
  });
}

/** Handler modul isolate terminal chat; `null` = path bukan milik modul ini. */
export async function handleChatTerminalRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const route = matchChatTerminalRoute(url.pathname);
  if (!route) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  try {
    switch (route.kind) {
      case "access":
        return await handleAccess(route.projectId, route.sessionId, req);
      case "commands":
        return await handleCommands(route.projectId, route.sessionId, req, url);
      case "isolate":
        return await handleIsolate(route.projectId, route.sessionId, req);
    }
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
