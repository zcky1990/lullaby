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
