/**
 * LOCAL-67BE3F: view-model aktivitas isolate terminal milik satu chat session.
 *
 * Modul murni (tanpa DOM/React) supaya bisa dipakai komponen UI, test vitest,
 * dan test Deno end-to-end. Data berasal dari dua sumber:
 * - snapshot REST `GET /api/projects/:id/chat/sessions/:sid/terminal-commands`
 *   (`normalizeIsolateActivity` / `mergeIsolateSnapshot`),
 * - event SSE live (`applyIsolateEvent`): `chat.terminal.command_started`,
 *   `chat.terminal.output`, dan `chat.terminal.command_finished`.
 *
 * Retensi mengikuti server: maksimal 200 perintah per sesi (yang paling lama
 * dibuang) dan output per perintah dipotong ekornya. Tampilan memakai cap lebih
 * kecil (`MAX_DISPLAY_OUTPUT_CHARS`) supaya DOM tetap ringan.
 */

/** Cap output yang dirender per perintah (ekor dipertahankan). */
export const MAX_DISPLAY_OUTPUT_CHARS = 20_000;
/** Samakan dengan `CHAT_TERMINAL_COMMAND_RETENTION` di `src/db/chat-terminal.ts`. */
export const MAX_ACTIVITY_COMMANDS = 200;

export type ChatIsolateStatus = "ready" | "terminated";

export type ChatIsolateCommandStatus =
  | "running"
  | "done"
  | "failed"
  | "timeout"
  | "canceled"
  | "error"
  | "rejected";

export interface ChatIsolateInfo {
  id: string;
  sessionId: string;
  projectId: string;
  workspace: string;
  shell: string;
  status: ChatIsolateStatus;
  createdAt: number;
  updatedAt: number;
  terminatedAt?: number;
  terminateReason?: string;
  activeCommands: number;
  buffered: number;
}

export interface ChatIsolateCommand {
  id: string;
  sessionId: string;
  command: string;
  cwd: string;
  isolateId: string;
  /** Pelaku perintah; perintah di isolate selalu diminta AI (`"ai"`). */
  actor: string;
  status: ChatIsolateCommandStatus;
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  output: string;
  error: string | null;
  truncated: boolean;
  startedAt: string;
  finishedAt: string | null;
}

export interface ChatIsolateActivity {
  sessionId: string;
  /** `null` = isolate belum pernah dibuat untuk sesi ini. */
  isolate: ChatIsolateInfo | null;
  /** Terbaru lebih dulu supaya perintah yang sedang berjalan ada di atas. */
  commands: ChatIsolateCommand[];
}

export interface IsolateStreamEvent {
  type: string;
  payload?: unknown;
}

export type ChatIsolateEmptyKind = "no-session" | "no-isolate" | "no-commands";

export type CommandStatusTone = "running" | "success" | "danger" | "warning" | "neutral";

const COMMAND_STATUSES: readonly ChatIsolateCommandStatus[] = [
  "running",
  "done",
  "failed",
  "timeout",
  "canceled",
  "error",
  "rejected",
];

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

export function normalizeCommandStatus(value: unknown): ChatIsolateCommandStatus {
  const raw = asString(value).trim().toLowerCase();
  return (COMMAND_STATUSES as readonly string[]).includes(raw)
    ? raw as ChatIsolateCommandStatus
    : "error";
}

export function normalizeIsolateStatus(value: unknown): ChatIsolateStatus {
  return asString(value).trim().toLowerCase() === "terminated" ? "terminated" : "ready";
}

export function normalizeIsolateCommand(raw: unknown): ChatIsolateCommand | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const id = asString(source.id);
  if (!id) return null;
  return {
    id,
    sessionId: asString(source.sessionId),
    command: asString(source.command),
    cwd: asString(source.cwd),
    isolateId: asString(source.isolateId),
    actor: asString(source.actor) || "ai",
    status: normalizeCommandStatus(source.status),
    exitCode: asNullableNumber(source.exitCode),
    durationMs: Math.max(0, asNumber(source.durationMs)),
    stdout: asString(source.stdout),
    stderr: asString(source.stderr),
    output: asString(source.output),
    error: typeof source.error === "string" && source.error ? source.error : null,
    truncated: asBoolean(source.truncated),
    startedAt: asString(source.startedAt),
    finishedAt: asString(source.finishedAt) || null,
  };
}

export function normalizeIsolate(raw: unknown): ChatIsolateInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const id = asString(source.id);
  if (!id) return null;
  const terminatedAt = asNumber(source.terminatedAt);
  return {
    id,
    sessionId: asString(source.sessionId),
    projectId: asString(source.projectId),
    workspace: asString(source.workspace),
    shell: asString(source.shell),
    status: normalizeIsolateStatus(source.status),
    createdAt: asNumber(source.createdAt),
    updatedAt: asNumber(source.updatedAt),
    ...(terminatedAt > 0 ? { terminatedAt } : {}),
    ...(asString(source.terminateReason) ? { terminateReason: asString(source.terminateReason) } : {}),
    activeCommands: Math.max(0, asNumber(source.activeCommands)),
    buffered: Math.max(0, asNumber(source.buffered)),
  };
}

export function emptyIsolateActivity(sessionId: string): ChatIsolateActivity {
  return { sessionId: sessionId.trim(), isolate: null, commands: [] };
}

const SQLITE_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * SQLite `datetime('now')` menghasilkan `YYYY-MM-DD HH:MM:SS` (UTC, tanpa zona),
 * sedangkan event memakai ISO. Keduanya dinormalkan ke epoch ms.
 */
export function isolateTimestampValue(value: string): number {
  const raw = (value ?? "").trim();
  if (!raw) return 0;
  const iso = SQLITE_UTC.test(raw) ? `${raw.replace(" ", "T")}Z` : raw;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Terbaru lebih dulu (`startedAt` menurun, tie-break id menurun). */
export function sortIsolateCommands(commands: ChatIsolateCommand[]): ChatIsolateCommand[] {
  return [...commands].sort((a, b) => {
    const diff = isolateTimestampValue(b.startedAt) - isolateTimestampValue(a.startedAt);
    return diff !== 0 ? diff : b.id.localeCompare(a.id);
  });
}

/** Sisipkan/ganti satu perintah lalu terapkan retensi (buang yang paling lama). */
export function upsertIsolateCommand(
  commands: ChatIsolateCommand[],
  command: ChatIsolateCommand,
): ChatIsolateCommand[] {
  const next = commands.filter((item) => item.id !== command.id);
  next.unshift(command);
  return sortIsolateCommands(next).slice(0, MAX_ACTIVITY_COMMANDS);
}

export function normalizeIsolateActivity(
  sessionId: string,
  raw: unknown,
): ChatIsolateActivity {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const commands = Array.isArray(source.commands)
    ? source.commands
      .map(normalizeIsolateCommand)
      .filter((item): item is ChatIsolateCommand => item !== null)
    : [];
  const seen = new Set<string>();
  const unique = commands.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return {
    sessionId: sessionId.trim(),
    isolate: normalizeIsolate(source.isolate),
    commands: sortIsolateCommands(unique).slice(0, MAX_ACTIVITY_COMMANDS),
  };
}

/**
 * Gabungkan snapshot REST dengan state live. Perintah yang sudah masuk lewat
 * event (tetapi belum ada di snapshot karena request-nya lebih awal) tetap
 * dipertahankan supaya tidak hilang sesaat.
 */
export function mergeIsolateSnapshot(
  current: ChatIsolateActivity,
  snapshot: ChatIsolateActivity,
): ChatIsolateActivity {
  if (!snapshot.sessionId || snapshot.sessionId !== current.sessionId) {
    return snapshot.sessionId ? snapshot : current;
  }
  const byId = new Map<string, ChatIsolateCommand>();
  for (const command of snapshot.commands) byId.set(command.id, command);
  for (const command of current.commands) {
    if (!byId.has(command.id)) byId.set(command.id, command);
  }
  return {
    sessionId: current.sessionId,
    isolate: snapshot.isolate ?? current.isolate,
    commands: sortIsolateCommands([...byId.values()]).slice(0, MAX_ACTIVITY_COMMANDS),
  };
}

/** Simpan ekor output sampai `max` karakter (awal yang dibuang). */
export function capOutputTail(text: string, max = MAX_DISPLAY_OUTPUT_CHARS): string {
  if (text.length <= max) return text;
  return text.slice(text.length - max);
}

export function formatIsolateTime(value: string): string {
  const stamp = isolateTimestampValue(value);
  if (stamp <= 0) return "";
  try {
    return new Date(stamp).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return new Date(stamp).toISOString().slice(11, 19);
  }
}

export function formatIsolateDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 ms";
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1_000;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.round(seconds - minutes * 60)}s`;
}

function appendTail(current: string, chunk: string): string {
  const next = current + chunk;
  return capOutputTail(next);
}

/**
 * Terapkan satu event SSE isolate ke state view. Event milik sesi lain atau
 * perintah yang tidak dikenal diabaikan (snapshot REST tetap sumber kebenaran).
 */
export function applyIsolateEvent(
  activity: ChatIsolateActivity,
  event: IsolateStreamEvent,
): ChatIsolateActivity {
  const payload = (event?.payload ?? null) as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") return activity;
  if (asString(payload.sessionId).trim() !== activity.sessionId) return activity;

  switch (event.type) {
    case "chat.terminal.command_started": {
      const commandId = asString(payload.commandId);
      if (!commandId) return activity;
      const existing = activity.commands.find((item) => item.id === commandId);
      if (existing) return activity;
      const started: ChatIsolateCommand = {
        id: commandId,
        sessionId: activity.sessionId,
        command: asString(payload.command),
        cwd: asString(payload.cwd),
        isolateId: asString(payload.isolateId),
        actor: asString(payload.actor) || "ai",
        status: "running",
        exitCode: null,
        durationMs: 0,
        stdout: "",
        stderr: "",
        output: "",
        error: null,
        truncated: false,
        startedAt: asString(payload.startedAt),
        finishedAt: null,
      };
      return { ...activity, commands: upsertIsolateCommand(activity.commands, started) };
    }
    case "chat.terminal.output": {
      const commandId = asString(payload.commandId);
      const text = asString(payload.text);
      if (!commandId || !text) return activity;
      const stream = asString(payload.stream) === "stderr" ? "stderr" : "stdout";
      let touched = false;
      const commands = activity.commands.map((item) => {
        if (item.id !== commandId) return item;
        touched = true;
        const nextOutput = appendTail(item.output, text);
        const nextStream = appendTail(item[stream], text);
        return {
          ...item,
          output: nextOutput,
          stdout: stream === "stdout" ? nextStream : item.stdout,
          stderr: stream === "stderr" ? nextStream : item.stderr,
          truncated: item.truncated ||
            nextOutput.length < item.output.length + text.length,
        };
      });
      return touched ? { ...activity, commands } : activity;
    }
    case "chat.terminal.command_finished": {
      const commandId = asString(payload.commandId);
      if (!commandId) return activity;
      const existing = activity.commands.find((item) => item.id === commandId);
      const output = asString(payload.output);
      const stdout = asString(payload.stdout);
      const stderr = asString(payload.stderr);
      const finished: ChatIsolateCommand = {
        id: commandId,
        sessionId: activity.sessionId,
        command: asString(payload.command) || existing?.command || "",
        cwd: asString(payload.cwd) || existing?.cwd || "",
        isolateId: asString(payload.isolateId) || existing?.isolateId || "",
        actor: asString(payload.actor) || existing?.actor || "ai",
        status: normalizeCommandStatus(payload.status),
        exitCode: payload.exitCode === undefined || payload.exitCode === null
          ? existing?.exitCode ?? null
          : asNumber(payload.exitCode, 0),
        durationMs: Math.max(0, asNumber(payload.durationMs, existing?.durationMs ?? 0)),
        stdout: capOutputTail(stdout || existing?.stdout || ""),
        stderr: capOutputTail(stderr || existing?.stderr || ""),
        output: capOutputTail(output || existing?.output || ""),
        error: typeof payload.error === "string" && payload.error ? payload.error : null,
        truncated: payload.truncated === true || existing?.truncated === true,
        startedAt: asString(payload.startedAt) || existing?.startedAt || "",
        finishedAt: asString(payload.finishedAt) || null,
      };
      return { ...activity, commands: upsertIsolateCommand(activity.commands, finished) };
    }
    default:
      return activity;
  }
}

/** Alasan tampilan kosong (`null` = ada perintah untuk ditampilkan). */
export function isolateActivityEmptyKind(
  activity: ChatIsolateActivity,
): ChatIsolateEmptyKind | null {
  if (!activity.sessionId) return "no-session";
  if (activity.commands.length > 0) return null;
  return activity.isolate ? "no-commands" : "no-isolate";
}

export function commandStatusLabelKey(status: ChatIsolateCommandStatus): string {
  return `terminal.isolate.commandStatus.${status}`;
}

export function isolateStatusLabelKey(status: ChatIsolateStatus): string {
  return `terminal.isolate.status.${status}`;
}

export function commandStatusTone(status: ChatIsolateCommandStatus): CommandStatusTone {
  switch (status) {
    case "running":
      return "running";
    case "done":
      return "success";
    case "failed":
    case "error":
      return "danger";
    case "timeout":
    case "rejected":
      return "warning";
    default:
      return "neutral";
  }
}
