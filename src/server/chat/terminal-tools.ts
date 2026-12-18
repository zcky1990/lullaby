/**
 * Tool chat untuk membaca/mengirim input ke sesi terminal yang sedang berjalan.
 *
 * Sebelumnya output terminal hanya dikirim ke socket WebSocket, jadi agent tidak
 * punya cara melihat error build/dev-server yang muncul di terminal pengguna.
 * Registry sesi (`terminal-sessions.ts`) menyimpan ring buffer output, sehingga:
 * - `list_terminals` → sesi apa saja yang hidup di workspace ini,
 * - `read_terminal`   → baca output (default hanya baris terakhir, ANSI dibuang),
 * - `write_terminal`  → kirim perintah (approval-gated, seperti tool tulis lain).
 */
import {
  createChatTerminalCommand,
  finishChatTerminalCommand,
  getChatTerminalAccess,
  normalizeTerminalAccessDecision,
  setChatTerminalAccess,
} from "../../db/chat-terminal.ts";
import { publish } from "../bus.ts";
import {
  getTerminalSession,
  latestTerminalSession,
  listTerminalSessions,
  readTerminalOutput,
  serializeTerminalSession,
  terminalPreview,
  type TerminalSession,
  waitForTerminalIdle,
  writeTerminalInput,
} from "../terminal-sessions.ts";
import { ensureTerminalAccess } from "./terminal-access.ts";
import {
  clampCommandTimeout,
  DEFAULT_COMMAND_TIMEOUT_MS,
  ensureChatIsolate,
  MAX_COMMAND_OUTPUT_CHARS,
  runCommandInIsolate,
} from "./terminal-isolate.ts";
import type { Run } from "./types.ts";

/**
 * LOCAL-67BE3F: payload dasar event SSE isolate sesi chat. Semua event membawa
 * `sessionId` + `commandId` supaya panel aktivitas read-only di UI bisa
 * mencocokkan perintah tanpa refresh manual.
 */
interface CommandEventBase {
  sessionId: string;
  projectId: string;
  isolateId: string;
  commandId: string;
  command: string;
  cwd: string;
}

/** Cap output yang dikirim balik ke model per field (record DB tetap lebih panjang). */
const MAX_MODEL_STDOUT_CHARS = 8_000;
const MAX_MODEL_STDERR_CHARS = 4_000;
const MAX_MODEL_OUTPUT_CHARS = 12_000;

const MAX_OUTPUT_CHARS = 20_000;
const MAX_INPUT_CHARS = 4_000;
const DEFAULT_TAIL_LINES = 40;
const MAX_TAIL_LINES = 400;
const WAIT_IDLE_MS = 400;
const WAIT_TIMEOUT_MS = 5_000;
const SETTLE_IDLE_MS = 150;
const SETTLE_TIMEOUT_MS = 1_500;

function noWorkspace(): string {
  return "Error: workspace belum diatur untuk project ini.";
}

function pickSession(
  workspace: string | null,
  raw: unknown,
): { session: TerminalSession } | { error: string } {
  if (!workspace) return { error: noWorkspace() };
  const id = typeof raw === "string" ? raw.trim() : "";
  if (id) {
    const session = getTerminalSession(id);
    if (!session || session.workspace !== workspace) {
      return { error: `Sesi terminal "${id}" tidak ditemukan di workspace ini.` };
    }
    return { session };
  }
  const latest = latestTerminalSession(workspace);
  if (!latest) {
    return {
      error: "Belum ada sesi terminal di workspace ini. " +
        "Minta pengguna membuka panel Terminal (Activity bar → Terminal) lebih dulu.",
    };
  }
  return { session: latest };
}

function asNumber(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function listTerminalsTool(workspace: string | null): string {
  if (!workspace) return noWorkspace();
  const sessions = listTerminalSessions(workspace);
  if (!sessions.length) {
    return "Belum ada sesi terminal untuk workspace ini. " +
      "Buka panel Terminal (Activity bar → Terminal) untuk membuat sesi.";
  }
  const payload = sessions.map((session) => ({
    ...serializeTerminalSession(session),
    updatedAt: new Date(session.updatedAt).toISOString(),
  }));
  return `Sesi terminal aktif (${sessions.length}):\n${JSON.stringify(payload, null, 2)}`;
}

export async function readTerminalTool(
  workspace: string | null,
  args: Record<string, unknown>,
): Promise<string> {
  const picked = pickSession(workspace, args.session);
  if ("error" in picked) return `Error: ${picked.error}`;
  const session = picked.session;

  const tailLinesRaw = asNumber(args.tailLines);
  const tailLines = Math.min(Math.max(tailLinesRaw ?? DEFAULT_TAIL_LINES, 1), MAX_TAIL_LINES);
  const since = asNumber(args.since);
  const wait = args.wait === true;

  if (wait) {
    await waitForTerminalIdle(session, { idleMs: WAIT_IDLE_MS, timeoutMs: WAIT_TIMEOUT_MS });
  }

  const result = readTerminalOutput(session, {
    since: since !== undefined && since >= 0 ? since : undefined,
    tailLines,
    ansi: args.ansi === true,
    maxChars: MAX_OUTPUT_CHARS,
  });

  return JSON.stringify(
    {
      session: session.id,
      status: session.status,
      exitCode: session.exitCode,
      shell: session.shell,
      cwd: session.workspace,
      lines: tailLines,
      offset: result.offset,
      total: result.total,
      truncated: result.truncated,
      output: result.output,
      hint: result.truncated
        ? "Output lama sudah dibuang dari buffer; pakai offset terbaru untuk pembacaan berikutnya."
        : "Kirim offset ini sebagai since untuk hanya membaca output baru.",
    },
    null,
    2,
  );
}

export async function writeTerminalTool(
  workspace: string | null,
  args: Record<string, unknown>,
): Promise<string> {
  const picked = pickSession(workspace, args.session);
  if ("error" in picked) return `Error: ${picked.error}`;
  const session = picked.session;

  if (session.status === "exited" || session.status === "error") {
    return `Error: sesi terminal ${session.id} sudah ${session.status}. ` +
      "Minta pengguna membuka terminal baru.";
  }

  const raw = typeof args.input === "string" ? args.input : "";
  if (!raw.trim()) return "Error: input wajib diisi.";
  const input = raw.length > MAX_INPUT_CHARS ? raw.slice(0, MAX_INPUT_CHARS) : raw;
  const submit = args.submit !== false;
  const data = submit ? `${input}\r` : input;
  const delivered = writeTerminalInput(session, data);

  // Beri kesempatan perintah menghasilkan output awal, supaya `preview` di
  // bawah berguna dan model tidak perlu langsung menembak read_terminal.
  if (delivered && submit) {
    await waitForTerminalIdle(session, { idleMs: SETTLE_IDLE_MS, timeoutMs: SETTLE_TIMEOUT_MS });
  }

  return JSON.stringify(
    {
      session: session.id,
      status: session.status,
      sent: data.length,
      submitted: submit,
      queued: !delivered,
      preview: terminalPreview(session, 3),
      hint: delivered
        ? "Baca hasilnya dengan read_terminal (wait: true) untuk menunggu perintah selesai."
        : "PTY belum siap; input diantrekan dan akan dikirim setelah sesi siap.",
    },
    null,
    2,
  );
}

function tailForModel(text: string, max: number): string {
  if (text.length <= max) return text;
  const dropped = text.length - max;
  return `… (dipotong: ${dropped} karakter awal dibuang)\n${text.slice(dropped)}`;
}

/** Event SSE: perintah mulai berjalan di isolate sesi (pelakunya AI). */
function publishCommandStarted(base: CommandEventBase, startedAt: string): void {
  publish({
    type: "chat.terminal.command_started",
    payload: { ...base, actor: "ai", status: "running", startedAt },
  });
}

/** Event SSE: perintah selesai (status akhir + output) untuk panel aktivitas. */
function publishCommandFinished(
  base: CommandEventBase,
  final: {
    status: string;
    exitCode: number | null;
    durationMs: number;
    output: string;
    stdout?: string;
    stderr?: string;
    error?: string | null;
    truncated?: boolean;
    finishedAt: string;
  },
): void {
  publish({
    type: "chat.terminal.command_finished",
    payload: { ...base, actor: "ai", ...final },
  });
}

function commandHint(status: string): string {
  switch (status) {
    case "done":
      return "Perintah sukses (exit code 0). Lanjutkan langkah berikutnya (perintah lain atau edit kode).";
    case "failed":
      return "Exit code bukan 0 — baca stdout/stderr, perbaiki, lalu jalankan lagi bila perlu.";
    case "timeout":
      return "Perintah dihentikan karena timeout. Naikkan timeoutMs (maks 600000) atau pecah jadi langkah lebih kecil.";
    case "canceled":
      return "Chat dihentikan saat perintah berjalan.";
    default:
      return "Perintah gagal dijalankan di isolate; baca field error.";
  }
}

/**
 * LOCAL-9E4116: `run_terminal_command` — AI meminta eksekusi perintah di
 * isolate terminal milik sesi chat ini (bukan terminal pengguna).
 *
 * Alur:
 * 1. gate izin (`terminal-access.ts`): keputusan tersimpan → prompt izin →
 *    tolak. Penolakan tidak pernah mengeksekusi apa pun.
 * 2. isolate sesi diambil/dibuat (`terminal-isolate.ts`); isolate yang sudah
 *    terminated otomatis dibuat ulang.
 * 3. perintah dijalankan dengan timeout + streaming (`chat.terminal.output`),
 *    lalu exit code/stdout/stderr/durasi dicatat di `chat_terminal_commands`.
 */
export async function runTerminalCommandTool(
  run: Run,
  args: Record<string, unknown>,
): Promise<string> {
  const workspace = run.workspace;
  if (!workspace) return "Error: workspace belum diatur untuk project ini.";
  const sessionId = (run.sessionId ?? "").trim();
  if (!sessionId) {
    return "Error: isolate terminal terikat ke sesi chat, tetapi run ini tidak punya sessionId.";
  }
  const command = typeof args.command === "string" ? args.command.trim() : "";
  if (!command) return "Error: perintah (`command`) wajib diisi.";

  const gate = await ensureTerminalAccess({
    sessionId,
    label: `Menjalankan perintah di isolate terminal: ${command.slice(0, 120)}`,
    read: async (id) => {
      const row = await getChatTerminalAccess(id);
      return row ? normalizeTerminalAccessDecision(row.decision) : null;
    },
    write: async (id, decision, reason) => {
      await setChatTerminalAccess(id, decision, { actor: "user", reason });
    },
    prompt: run.requestTerminalAccess ?? null,
  });

  const { isolate, recreated } = ensureChatIsolate({
    sessionId,
    projectId: run.projectId,
    workspace,
  });

  if (!gate.allowed) {
    // Penolakan ikut dicatat supaya jejaknya bisa diinspeksi ("kenapa tidak jalan").
    const rejected = await createChatTerminalCommand({
      sessionId,
      projectId: run.projectId,
      isolateId: isolate.id,
      command,
      cwd: workspace,
      status: "rejected",
      output: gate.message,
      error: gate.message,
    });
    publishCommandFinished({
      sessionId,
      projectId: run.projectId,
      isolateId: isolate.id,
      commandId: rejected.id,
      command,
      cwd: workspace,
    }, {
      status: "rejected",
      exitCode: null,
      durationMs: 0,
      output: gate.message,
      stdout: "",
      stderr: "",
      error: gate.message,
      truncated: false,
      finishedAt: rejected.started_at,
    });
    return `Error: ${gate.message} (akses terminal sesi ini: ${
      gate.decision ?? "belum ditentukan"
    }; isolate ${isolate.id}${recreated ? " (dibuat ulang)" : ""}; catatan ${rejected.id})`;
  }

  const timeoutMs = clampCommandTimeout(args.timeoutMs);
  const record = await createChatTerminalCommand({
    sessionId,
    projectId: run.projectId,
    isolateId: isolate.id,
    command,
    cwd: workspace,
  });
  const eventBase: CommandEventBase = {
    sessionId,
    projectId: run.projectId,
    isolateId: isolate.id,
    commandId: record.id,
    command,
    cwd: workspace,
  };
  publishCommandStarted(eventBase, record.started_at);

  const result = await runCommandInIsolate(isolate, {
    command,
    timeoutMs,
    maxOutputChars: MAX_COMMAND_OUTPUT_CHARS,
    signal: run.abort?.signal,
    onOutput: (chunk) => {
      publish({
        type: "chat.terminal.output",
        payload: {
          sessionId,
          isolateId: isolate.id,
          commandId: record.id,
          stream: chunk.stream,
          text: chunk.text,
        },
      });
    },
  });

  await finishChatTerminalCommand(record.id, {
    status: result.status,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    stdout: result.stdout,
    stderr: result.stderr,
    output: result.output,
    error: result.error ?? null,
    truncated: result.truncated,
  });
  publishCommandFinished(eventBase, {
    status: result.status,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    output: result.output,
    stdout: result.stdout,
    stderr: result.stderr,
    error: result.error ?? null,
    truncated: result.truncated,
    finishedAt: new Date().toISOString(),
  });

  return JSON.stringify(
    {
      command: result.command,
      cwd: result.cwd,
      isolate: result.isolateId,
      session: sessionId,
      access: gate.decision,
      status: result.status,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
      truncated: result.truncated,
      stdout: tailForModel(result.stdout, MAX_MODEL_STDOUT_CHARS),
      stderr: tailForModel(result.stderr, MAX_MODEL_STDERR_CHARS),
      output: tailForModel(result.output, MAX_MODEL_OUTPUT_CHARS),
      ...(result.error ? { error: result.error } : {}),
      recordId: record.id,
      hint: commandHint(result.status),
    },
    null,
    2,
  );
}

/** Timeout default tool (diekspor untuk test/dokumentasi). */
export const RUN_TERMINAL_COMMAND_DEFAULT_TIMEOUT_MS = DEFAULT_COMMAND_TIMEOUT_MS;
