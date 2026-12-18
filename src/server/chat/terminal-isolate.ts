/**
 * LOCAL-4C40AA + LOCAL-9E4116: isolate terminal milik satu chat session.
 *
 * Kenapa bukan sesi PTY biasa (`terminal-sessions.ts`):
 * - Sesi terminal pengguna adalah shell interaktif milik mereka; agent tidak
 *   boleh menumpang di sana (input/output bercampur, user bisa memutusnya).
 * - Isolate di sini adalah **proses anak sekali pakai** per perintah, terikat
 *   1:1 ke `sessionId` chat, dengan env sendiri (`LULLABY_CHAT_SESSION_ID`,
 *   `LULLABY_TERMINAL_ISOLATE_ID`), tanpa stdin (`stdin: "null"`) sehingga
 *   perintah interaktif gagal cepat alih-alih menggantung.
 * - Tidak ada state yang bocor antar sesi maupun ke terminal pengguna: tiap
 *   perintah = proses baru, output hanya masuk record milik sesi chat itu.
 *
 * Batas aman: timeout per perintah (default 120 dtk, maks 10 menit) dan cap
 * output (default 60.000 karakter, menyimpan ekor). Isolate yang sudah
 * dihentikan menolak perintah dengan error jelas; pemanggil (`terminal-tools`)
 * membuat isolate baru saat isolate lama sudah terminated.
 */
import { TerminalRingBuffer } from "../terminal-sessions.ts";

export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
export const MAX_COMMAND_TIMEOUT_MS = 10 * 60_000;
export const MAX_COMMAND_OUTPUT_CHARS = 60_000;
/** Jeda sebelum SIGKILL setelah SIGTERM (proses yang mengabaikan SIGTERM). */
const KILL_GRACE_MS = 1_000;

export type ChatIsolateStatus = "ready" | "terminated";

export type ChatCommandStatus = "done" | "failed" | "timeout" | "canceled" | "error";

export interface ChatTerminalIsolate {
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
  /** Jumlah perintah yang sedang berjalan di isolate ini. */
  activeCommands: number;
  /** Ring buffer aktivitas terbaru (dipakai UI untuk melihat apa yang terjadi). */
  buffer: TerminalRingBuffer;
  children: Set<Deno.ChildProcess>;
}

export interface SerializedChatIsolate {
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

export interface RunChatCommandOptions {
  command: string;
  timeoutMs?: number;
  maxOutputChars?: number;
  signal?: AbortSignal;
  onOutput?: (chunk: { stream: "stdout" | "stderr"; text: string }) => void;
  env?: Record<string, string>;
}

export interface ChatCommandResult {
  isolateId: string;
  sessionId: string;
  command: string;
  cwd: string;
  status: ChatCommandStatus;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  output: string;
  durationMs: number;
  timedOut: boolean;
  truncated: boolean;
  error?: string;
  startedAt: number;
  finishedAt: number;
}

const isolates = new Map<string, ChatTerminalIsolate>();

function now(): number {
  return Date.now();
}

function shellInvocation(): { shell: string; args: string[] } {
  const raw = Deno.env.get("SHELL") ?? "";
  const base = raw.split("/").pop() ?? "";
  if (raw.startsWith("/") && (base === "zsh" || base === "bash")) {
    return { shell: raw, args: ["-lc"] };
  }
  return { shell: "/bin/sh", args: ["-c"] };
}

export interface EnsureChatIsolateInput {
  sessionId: string;
  projectId: string;
  workspace: string;
}

export interface EnsureChatIsolateResult {
  isolate: ChatTerminalIsolate;
  /** true = isolate baru dibuat (belum ada sebelumnya). */
  created: boolean;
  /** true = isolate lama sudah terminated sehingga dibuat ulang. */
  recreated: boolean;
}

/**
 * Ambil isolate milik sesi chat; buat bila belum ada. Isolate yang sudah
 * terminated **tidak** dihidupkan lagi (id barunya baru) supaya jejak
 * penghentian tetap jelas di record perintah.
 */
export function ensureChatIsolate(input: EnsureChatIsolateInput): EnsureChatIsolateResult {
  const existing = isolates.get(input.sessionId);
  if (existing && existing.status === "ready" && existing.workspace === input.workspace) {
    existing.updatedAt = now();
    return { isolate: existing, created: false, recreated: false };
  }
  const recreated = existing !== undefined;
  if (existing) terminateChatIsolate(input.sessionId, "Isolate dibuat ulang");
  const stamp = now();
  const { shell } = shellInvocation();
  const isolate: ChatTerminalIsolate = {
    id: `isolate-${crypto.randomUUID()}`,
    sessionId: input.sessionId,
    projectId: input.projectId,
    workspace: input.workspace,
    shell,
    status: "ready",
    createdAt: stamp,
    updatedAt: stamp,
    activeCommands: 0,
    buffer: new TerminalRingBuffer(),
    children: new Set(),
  };
  isolates.set(input.sessionId, isolate);
  return { isolate, created: true, recreated };
}

export function getChatIsolate(sessionId: string): ChatTerminalIsolate | undefined {
  return isolates.get(sessionId.trim());
}

/** Hentikan isolate + bunuh perintah yang masih berjalan (lifecycle/reset). */
export function terminateChatIsolate(sessionId: string, reason = "Dihentikan pengguna"): boolean {
  const isolate = isolates.get(sessionId.trim());
  if (!isolate || isolate.status === "terminated") return false;
  isolate.status = "terminated";
  isolate.terminatedAt = now();
  isolate.updatedAt = isolate.terminatedAt;
  isolate.terminateReason = reason;
  for (const child of [...isolate.children]) killChild(child);
  isolate.children.clear();
  return true;
}

export function terminateAllChatIsolates(reason = "Reset"): void {
  for (const sessionId of [...isolates.keys()]) terminateChatIsolate(sessionId, reason);
  isolates.clear();
}

/** Hanya untuk test: jumlah isolate yang terdaftar (termasuk yang terminated). */
export function chatIsolateCount(): number {
  return isolates.size;
}

export function serializeChatIsolate(isolate: ChatTerminalIsolate): SerializedChatIsolate {
  return {
    id: isolate.id,
    sessionId: isolate.sessionId,
    projectId: isolate.projectId,
    workspace: isolate.workspace,
    shell: isolate.shell,
    status: isolate.status,
    createdAt: isolate.createdAt,
    updatedAt: isolate.updatedAt,
    ...(isolate.terminatedAt ? { terminatedAt: isolate.terminatedAt } : {}),
    ...(isolate.terminateReason ? { terminateReason: isolate.terminateReason } : {}),
    activeCommands: isolate.activeCommands,
    buffered: isolate.buffer.size,
  };
}

export function clampCommandTimeout(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_COMMAND_TIMEOUT_MS;
  return Math.min(MAX_COMMAND_TIMEOUT_MS, Math.max(1_000, Math.floor(n)));
}

/**
 * Dibaca lewat fungsi supaya narrowing TypeScript dari pengecekan awal
 * (`status === "terminated"` → return) tidak berlaku untuk pengecekan setelah
 * perintah selesai (isolate bisa dihentikan di tengah jalan).
 */
function isolateStatus(isolate: ChatTerminalIsolate): ChatIsolateStatus {
  return isolate.status;
}

function killChild(child: Deno.ChildProcess): void {
  try {
    child.kill("SIGTERM");
  } catch {
    // proses sudah keluar
  }
  const timer = setTimeout(() => {
    try {
      child.kill("SIGKILL");
    } catch {
      // proses sudah keluar
    }
  }, KILL_GRACE_MS);
  try {
    Deno.unrefTimer(timer);
  } catch {
    // runtime tanpa unrefTimer: timer tetap jalan, hanya menahan sebentar
  }
}

/** Simpan ekor output sampai `max` karakter (yang paling awal dibuang). */
function appendCapped(current: string, chunk: string, max: number): string {
  const next = current + chunk;
  return next.length > max ? next.slice(next.length - max) : next;
}

function emptyResult(
  isolate: ChatTerminalIsolate,
  command: string,
  startedAt: number,
  status: ChatCommandStatus,
  error: string,
): ChatCommandResult {
  const finishedAt = now();
  return {
    isolateId: isolate.id,
    sessionId: isolate.sessionId,
    command,
    cwd: isolate.workspace,
    status,
    exitCode: null,
    stdout: "",
    stderr: "",
    output: error,
    durationMs: Math.max(0, finishedAt - startedAt),
    timedOut: status === "timeout",
    truncated: false,
    error,
    startedAt,
    finishedAt,
  };
}

/**
 * Jalankan satu perintah di isolate sesi chat.
 *
 * Isolate yang sudah terminated ditolak (`status: "error"`) — pemanggil yang
 * ingin melanjutkan harus meminta isolate baru lewat `ensureChatIsolate`.
 */
export async function runCommandInIsolate(
  isolate: ChatTerminalIsolate,
  options: RunChatCommandOptions,
): Promise<ChatCommandResult> {
  const startedAt = now();
  const command = options.command.trim();
  if (!command) return emptyResult(isolate, "", startedAt, "error", "Perintah kosong.");
  if (isolate.status === "terminated") {
    return emptyResult(
      isolate,
      command,
      startedAt,
      "error",
      "Isolate terminal sesi chat ini sudah dihentikan" +
        (isolate.terminateReason ? ` (${isolate.terminateReason})` : "") +
        ". Perintah tidak dijalankan; minta isolate baru sebelum mencoba lagi.",
    );
  }

  const timeoutMs = clampCommandTimeout(options.timeoutMs);
  const maxOutputChars = Math.max(1_000, options.maxOutputChars ?? MAX_COMMAND_OUTPUT_CHARS);
  const { shell, args } = shellInvocation();

  let child: Deno.ChildProcess;
  try {
    child = new Deno.Command(shell, {
      args: [...args, command],
      cwd: isolate.workspace,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      env: {
        ...Deno.env.toObject(),
        NO_COLOR: "1",
        TERM: "dumb",
        PAGER: "cat",
        GIT_PAGER: "cat",
        GIT_TERMINAL_PROMPT: "0",
        LULLABY_CHAT_SESSION_ID: isolate.sessionId,
        LULLABY_TERMINAL_ISOLATE_ID: isolate.id,
        ...(options.env ?? {}),
      },
    }).spawn();
  } catch (error) {
    return emptyResult(
      isolate,
      command,
      startedAt,
      "error",
      `Gagal memulai perintah di isolate: ${(error as Error).message}`,
    );
  }

  isolate.children.add(child);
  isolate.activeCommands++;
  isolate.updatedAt = now();

  let stdout = "";
  let stderr = "";
  let output = "";
  let truncated = false;
  let timedOut = false;
  let canceled = false;

  const record = (stream: "stdout" | "stderr", text: string) => {
    if (!text) return;
    isolate.buffer.append(text);
    const combined = appendCapped(output, text, maxOutputChars);
    if (combined.length < output.length + text.length) truncated = true;
    output = combined;
    if (stream === "stdout") {
      const next = appendCapped(stdout, text, maxOutputChars);
      if (next.length < stdout.length + text.length) truncated = true;
      stdout = next;
    } else {
      const next = appendCapped(stderr, text, maxOutputChars);
      if (next.length < stderr.length + text.length) truncated = true;
      stderr = next;
    }
    options.onOutput?.({ stream, text });
    isolate.updatedAt = now();
  };

  const pump = async (stream: "stdout" | "stderr", readable: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    const reader = readable.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        record(stream, decoder.decode(value, { stream: true }));
      }
      const tail = decoder.decode();
      if (tail) record(stream, tail);
    } catch {
      // stream ditutup saat proses dibunuh
    } finally {
      reader.releaseLock();
    }
  };

  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    killChild(child);
  }, timeoutMs);
  const onAbort = () => {
    canceled = true;
    killChild(child);
  };
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }

  let exitCode: number | null = null;
  let spawnError: string | undefined;
  try {
    const [status] = await Promise.all([
      child.status,
      pump("stdout", child.stdout),
      pump("stderr", child.stderr),
    ]);
    exitCode = status.code ?? null;
  } catch (error) {
    spawnError = (error as Error).message;
  } finally {
    clearTimeout(timeoutTimer);
    options.signal?.removeEventListener("abort", onAbort);
    isolate.children.delete(child);
    isolate.activeCommands = Math.max(0, isolate.activeCommands - 1);
    isolate.updatedAt = now();
  }

  const finishedAt = now();
  const durationMs = Math.max(0, finishedAt - startedAt);

  let status: ChatCommandStatus;
  let error: string | undefined = spawnError;
  if (canceled) {
    status = "canceled";
    error = "Perintah dibatalkan (chat dihentikan).";
  } else if (timedOut) {
    status = "timeout";
    error = `Perintah melewati batas waktu ${timeoutMs} ms dan dihentikan.`;
  } else if (spawnError) {
    status = "error";
  } else if (isolateStatus(isolate) === "terminated") {
    status = "error";
    error = "Isolate terminal dihentikan saat perintah berjalan.";
  } else if (exitCode === 0) {
    status = "done";
  } else {
    status = "failed";
  }

  return {
    isolateId: isolate.id,
    sessionId: isolate.sessionId,
    command,
    cwd: isolate.workspace,
    status,
    exitCode,
    stdout,
    stderr,
    output,
    durationMs,
    timedOut,
    truncated,
    ...(error ? { error } : {}),
    startedAt,
    finishedAt,
  };
}
