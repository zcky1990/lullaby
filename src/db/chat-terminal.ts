/**
 * LOCAL-9E4116: penyimpanan isolate terminal per chat session.
 *
 * Tiga tabel, semuanya per sesi chat (bukan global):
 * - `chat_terminal_access` — keputusan allow/not-allow yang berlaku untuk sesi
 *   itu; bisa diubah kapan saja (revoke/re-grant).
 * - `chat_terminal_access_events` — audit siapa/kapan keputusan berubah.
 * - `chat_terminal_commands` — riwayat perintah yang diminta AI beserta output,
 *   exit code, dan durasi (bahan inspeksi tab chat / route API).
 *
 * Pola installer mengikuti `src/db/project-memories.ts`: DDL idempotent
 * dijalankan ulang di setiap helper supaya modul ini aman dipakai tanpa
 * bootstrap (mis. di unit test).
 */
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chat_terminal_access (
  session_id TEXT PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
  decision   TEXT NOT NULL,
  decided_by TEXT NOT NULL DEFAULT 'user',
  decided_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_terminal_access_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  decision   TEXT NOT NULL,
  actor      TEXT NOT NULL DEFAULT 'user',
  reason     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_terminal_commands (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  isolate_id  TEXT NOT NULL,
  command     TEXT NOT NULL,
  cwd         TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'running',
  exit_code   INTEGER,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  stdout      TEXT NOT NULL DEFAULT '',
  stderr      TEXT NOT NULL DEFAULT '',
  output      TEXT NOT NULL DEFAULT '',
  error       TEXT,
  truncated   INTEGER NOT NULL DEFAULT 0,
  started_at  TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_chat_terminal_commands_session
  ON chat_terminal_commands(session_id, started_at);
CREATE INDEX IF NOT EXISTS idx_chat_terminal_access_events_session
  ON chat_terminal_access_events(session_id, id);
`;

export type ChatTerminalAccessDecision = "allow" | "not-allow";

export type ChatTerminalCommandStatus =
  | "running"
  | "done"
  | "failed"
  | "timeout"
  | "canceled"
  | "error"
  | "rejected";

export interface ChatTerminalAccessRow {
  session_id: string;
  decision: string;
  decided_by: string;
  decided_at: string;
  updated_at: string;
}

export interface ChatTerminalAccessEventRow {
  id: number;
  session_id: string;
  decision: string;
  actor: string;
  reason: string | null;
  created_at: string;
}

export interface ChatTerminalCommandRow {
  id: string;
  session_id: string;
  project_id: string;
  isolate_id: string;
  command: string;
  cwd: string;
  status: string;
  exit_code: number | null;
  duration_ms: number;
  stdout: string;
  stderr: string;
  output: string;
  error: string | null;
  truncated: number;
  started_at: string;
  finished_at: string | null;
}

/** Retensi: maksimal 200 perintah terakhir per sesi (yang paling lama dibuang). */
export const CHAT_TERMINAL_COMMAND_RETENTION = 200;

async function ready(): Promise<DatabaseSync> {
  const db = await getDb();
  db.exec(SCHEMA);
  return db;
}

/**
 * Buang perintah lama di luar retensi (LOCAL-67BE3F). Dijalankan saat menulis
 * perintah baru supaya tabel tidak tumbuh tanpa batas walau chat panjang.
 */
function pruneChatTerminalCommands(db: DatabaseSync, sessionId: string): void {
  db.prepare(
    "DELETE FROM chat_terminal_commands WHERE session_id = ? AND id NOT IN (" +
      "SELECT id FROM chat_terminal_commands WHERE session_id = ? " +
      "ORDER BY started_at DESC, rowid DESC LIMIT ?)",
  ).run(sessionId, sessionId, CHAT_TERMINAL_COMMAND_RETENTION);
}

export async function ensureChatTerminalTables(): Promise<void> {
  await ready();
}

/** Terima variasi penulisan (`allowed`, `deny`, `not_allow`, …) → nilai kanonik. */
export function normalizeTerminalAccessDecision(raw: unknown): ChatTerminalAccessDecision | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  if (value === "allow" || value === "allowed" || value === "allow-once") return "allow";
  if (
    value === "not-allow" || value === "not_allow" || value === "notallow" ||
    value === "deny" || value === "denied" || value === "block"
  ) {
    return "not-allow";
  }
  return null;
}

export async function getChatTerminalAccess(
  sessionId: string,
): Promise<ChatTerminalAccessRow | null> {
  const db = await ready();
  const row = db
    .prepare("SELECT * FROM chat_terminal_access WHERE session_id = ?")
    .get(sessionId);
  return (row as ChatTerminalAccessRow | undefined) ?? null;
}

/**
 * Simpan keputusan akses terminal untuk satu sesi + catat audit perubahannya.
 * Setiap penulisan (termasuk yang berasal dari prompt izin di chat) menambah
 * satu baris `chat_terminal_access_events`.
 */
export async function setChatTerminalAccess(
  sessionId: string,
  decision: ChatTerminalAccessDecision,
  options: { actor?: string; reason?: string } = {},
): Promise<ChatTerminalAccessRow> {
  const db = await ready();
  const actor = options.actor?.trim() || "user";
  const reason = options.reason?.trim() || null;
  db.prepare(
    "INSERT INTO chat_terminal_access (session_id, decision, decided_by, decided_at, updated_at) " +
      "VALUES (?, ?, ?, datetime('now'), datetime('now')) " +
      "ON CONFLICT(session_id) DO UPDATE SET decision = excluded.decision, " +
      "decided_by = excluded.decided_by, decided_at = datetime('now'), updated_at = datetime('now')",
  ).run(sessionId, decision, actor);
  db.prepare(
    "INSERT INTO chat_terminal_access_events (session_id, decision, actor, reason) " +
      "VALUES (?, ?, ?, ?)",
  ).run(sessionId, decision, actor, reason);
  return (await getChatTerminalAccess(sessionId))!;
}

export async function listChatTerminalAccessEvents(
  sessionId: string,
  limit = 20,
): Promise<ChatTerminalAccessEventRow[]> {
  const db = await ready();
  const capped = Math.min(Math.max(Math.floor(limit), 1), 200);
  const rows = db
    .prepare(
      "SELECT * FROM chat_terminal_access_events WHERE session_id = ? ORDER BY id DESC LIMIT ?",
    )
    .all(sessionId, capped);
  return (rows as unknown as ChatTerminalAccessEventRow[] | undefined) ?? [];
}

export interface ChatTerminalCommandInput {
  sessionId: string;
  projectId: string;
  isolateId: string;
  command: string;
  cwd: string;
  status?: ChatTerminalCommandStatus;
  output?: string;
  error?: string | null;
}

export async function createChatTerminalCommand(
  input: ChatTerminalCommandInput,
): Promise<ChatTerminalCommandRow> {
  const db = await ready();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO chat_terminal_commands (id, session_id, project_id, isolate_id, command, cwd, " +
      "status, output, error, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))",
  ).run(
    id,
    input.sessionId,
    input.projectId,
    input.isolateId,
    input.command,
    input.cwd,
    input.status ?? "running",
    input.output ?? "",
    input.error ?? null,
  );
  pruneChatTerminalCommands(db, input.sessionId);
  return (await getChatTerminalCommand(id))!;
}

export interface ChatTerminalCommandPatch {
  status: ChatTerminalCommandStatus;
  exitCode?: number | null;
  durationMs?: number;
  stdout?: string;
  stderr?: string;
  output?: string;
  error?: string | null;
  truncated?: boolean;
}

export async function finishChatTerminalCommand(
  id: string,
  patch: ChatTerminalCommandPatch,
): Promise<void> {
  const db = await ready();
  db.prepare(
    "UPDATE chat_terminal_commands SET status = ?, exit_code = ?, duration_ms = ?, stdout = ?, " +
      "stderr = ?, output = ?, error = ?, truncated = ?, finished_at = datetime('now') WHERE id = ?",
  ).run(
    patch.status,
    patch.exitCode ?? null,
    Math.max(0, Math.floor(patch.durationMs ?? 0)),
    patch.stdout ?? "",
    patch.stderr ?? "",
    patch.output ?? "",
    patch.error ?? null,
    patch.truncated ? 1 : 0,
    id,
  );
}

export async function getChatTerminalCommand(
  id: string,
): Promise<ChatTerminalCommandRow | null> {
  const db = await ready();
  const row = db.prepare("SELECT * FROM chat_terminal_commands WHERE id = ?").get(id);
  return (row as ChatTerminalCommandRow | undefined) ?? null;
}

export async function listChatTerminalCommands(
  sessionId: string,
  limit = 50,
): Promise<ChatTerminalCommandRow[]> {
  const db = await ready();
  const capped = Math.min(Math.max(Math.floor(limit), 1), CHAT_TERMINAL_COMMAND_RETENTION);
  const rows = db
    .prepare(
      "SELECT * FROM chat_terminal_commands WHERE session_id = ? " +
        "ORDER BY started_at DESC, rowid DESC LIMIT ?",
    )
    .all(sessionId, capped);
  return (rows as unknown as ChatTerminalCommandRow[] | undefined) ?? [];
}
