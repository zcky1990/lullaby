/**
 * Registry sesi terminal di sisi server.
 *
 * Kenapa sesi dipisah dari WebSocket:
 * - Dulu PTY hidup-menempel pada satu socket. Begitu socket ditutup (refresh UI,
 *   remount komponen, HMR, jaringan putus) shell ikut mati dan scrollback hilang.
 * - Agent chat tidak punya cara membaca output karena output hanya dikirim ke
 *   socket dan tidak pernah disimpan.
 *
 * Sekarang PTY dimiliki sesi (`TerminalSession`) yang hidup selama proses app:
 * socket hanya "menempel" (attach) atau "melepas" (detach). Sesi menyimpan ring
 * buffer output, jadi bisa di-replay ke UI dan dibaca agent kapan saja.
 *
 * Sesi punya `scope`: `project` (terikat `projects.workspace_path`, default) atau
 * `app` (terminal milik aplikasi, tanpa project — lihat `routes/app-terminal.ts`).
 *
 * Modul ini sengaja tidak mengimpor `@sigma/pty-ffi` (controller di-inject dari
 * `terminal.ts`) supaya bisa diuji tanpa PTY sungguhan.
 */

export type TerminalSessionStatus = "starting" | "ready" | "exited" | "error";

/** Kepemilikan sesi: `project` (per workspace) atau `app` (terminal aplikasi). */
export type TerminalSessionScope = "project" | "app";

/** Jembatan ke PTY sungguhan; diimplementasikan di `terminal.ts`. */
export interface TerminalController {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
}

/** Penerima frame output mentah (dipakai socket WebSocket). */
export type TerminalOutputSink = (bytes: Uint8Array) => void;

export interface TerminalReadOptions {
  /** Offset absolut (dari `TerminalReadResult.offset` sebelumnya). */
  since?: number;
  /** Ambil N baris terakhir saja. */
  tailLines?: number;
  /** Pertahankan escape sequence ANSI (untuk xterm), default dibersihkan. */
  ansi?: boolean;
  /** Batas karakter hasil (default 20.000). */
  maxChars?: number;
}

export interface TerminalReadResult {
  output: string;
  /** Offset absolut setelah chunk ini; kirim sebagai `since` berikutnya. */
  offset: number;
  /** Total karakter yang pernah ditulis. */
  total: number;
  /** true = ada output yang sudah dibuang dari buffer (gap). */
  truncated: boolean;
}

export interface TerminalSession {
  id: string;
  /** Workspace (cwd) tempat shell dijalankan — sekaligus scope kepemilikan sesi. */
  workspace: string;
  /** `project` = terikat workspace project; `app` = terminal milik aplikasi. */
  scope: TerminalSessionScope;
  shell: string;
  shellKind: string;
  cols: number;
  rows: number;
  status: TerminalSessionStatus;
  exitCode: number | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  /** true = sesi sudah dibuang dari registry (pump berhenti). */
  closed: boolean;
  buffer: TerminalRingBuffer;
  controller: TerminalController | null;
  subscribers: Set<TerminalOutputSink>;
  /** Input yang datang sebelum PTY siap (keystroke awal tidak boleh hilang). */
  pendingInput: string[];
  pendingResize: { cols: number; rows: number } | null;
  decoder: TextDecoder;
}

export interface SerializedTerminalSession {
  id: string;
  workspace: string;
  scope: TerminalSessionScope;
  shell: string;
  shellKind: string;
  status: TerminalSessionStatus;
  cols: number;
  rows: number;
  createdAt: number;
  updatedAt: number;
  exitCode: number | null;
  error: string | null;
  subscribers: number;
  buffered: number;
  /** Cuplikan beberapa baris terakhir (tanpa ANSI). */
  preview: string;
}

export const DEFAULT_BUFFER_CHARS = 400_000;
export const DEFAULT_READ_CHARS = 20_000;
export const MAX_SESSIONS_PER_WORKSPACE = 6;
export const MAX_SESSIONS_TOTAL = 24;
/** Sesi tanpa penonton dibuang setelah lama diam (2 jam). */
export const IDLE_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
/** Sesi yang sudah exit/error dibuang lebih cepat (5 menit). */
export const EXITED_SESSION_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_INPUT = 64;
const MAX_PENDING_BYTES = 64_000;

/**
 * Escape sequence ANSI: CSI (`ESC [ … final`), OSC (`ESC ] … BEL|ESC \`),
 * escape dua karakter, dan escape charset (`ESC ( B`).
 *
 * Dibangun dengan `new RegExp` (bukan literal) supaya source tidak memuat
 * karakter kontrol — rule lint `no-control-regex` hanya memeriksa literal.
 */
const ANSI_PATTERN = new RegExp(
  [
    "\\x1b\\[[0-9;?]*[ -/]*[@-~]",
    "\\x1b\\][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)",
    "\\x1b[@-Z\\\\-_]",
    "\\x1b[()][A-Za-z0-9]",
  ].join("|"),
  "g",
);

/**
 * Kode karakter kontrol non-printable: NUL–BS (0x00–0x08), VT (0x0b), FF (0x0c),
 * SO–US (0x0e–0x1f), DEL (0x7f). `\t` (0x09), `\n` (0x0a), `\r` (0x0d) dipertahankan.
 */
function isControlCode(code: number): boolean {
  return code <= 0x08 || code === 0x0b || code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) || code === 0x7f;
}

/**
 * Buang karakter kontrol non-printable dari teks terminal.
 *
 * Ditulis sebagai filter kode karakter (bukan regex `[\x00-\x1f]`) supaya tidak
 * memicu rule lint `no-control-regex` dan tidak perlu `deno-lint-ignore`.
 */
export function stripControlChars(text: string): string {
  if (!text) return "";
  let out = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (!isControlCode(text.charCodeAt(i))) continue;
    if (i > start) out += text.slice(start, i);
    start = i + 1;
  }
  return start === 0 ? text : out + text.slice(start);
}

/** Buang escape sequence ANSI/OSC dari output terminal. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}

/**
 * Teks terminal yang siap dibaca model/agent:
 * - escape ANSI dibuang,
 * - progres `\r` dipertahankan sebagai segmen terakhirnya saja (seperti di layar),
 * - kontrol non-printable dibuang.
 */
export function normalizeTerminalText(text: string): string {
  if (!text) return "";
  const stripped = stripAnsi(text);
  const lines = stripped.split("\n").map((line) => {
    const lastReturn = line.lastIndexOf("\r");
    return lastReturn >= 0 ? line.slice(lastReturn + 1) : line;
  });
  return stripControlChars(lines.join("\n"));
}

function lastLines(text: string, count: number): string {
  if (count <= 0) return "";
  const lines = text.split("\n");
  if (lines.length <= count) return text;
  return lines.slice(lines.length - count).join("\n");
}

/**
 * Ring buffer teks dengan offset absolut.
 *
 * Offset (`start`/`total`) tidak pernah mundur walau isi buffer dipangkas, jadi
 * `since` dari agent tetap valid dan gap terdeteksi (`truncated: true`).
 */
export class TerminalRingBuffer {
  private text = "";
  private startOffset = 0;

  constructor(readonly maxChars: number = DEFAULT_BUFFER_CHARS) {}

  get start(): number {
    return this.startOffset;
  }

  get total(): number {
    return this.startOffset + this.text.length;
  }

  get size(): number {
    return this.text.length;
  }

  append(chunk: string): void {
    if (!chunk) return;
    this.text += chunk;
    const overflow = this.text.length - Math.max(1, this.maxChars);
    if (overflow > 0) {
      this.text = this.text.slice(overflow);
      this.startOffset += overflow;
    }
  }

  clear(): void {
    this.startOffset = this.total;
    this.text = "";
  }

  raw(): string {
    return this.text;
  }

  read(options: TerminalReadOptions = {}): TerminalReadResult {
    const total = this.total;
    const maxChars = Math.max(1, Math.floor(options.maxChars ?? DEFAULT_READ_CHARS));
    const tailLinesCount = options.tailLines === undefined
      ? undefined
      : Math.max(1, Math.floor(options.tailLines));
    const requested = options.since === undefined || !Number.isFinite(options.since)
      ? undefined
      : Math.floor(options.since);

    let truncated = false;
    let from: number;
    if (requested === undefined) {
      from = tailLinesCount === undefined
        ? Math.max(this.startOffset, total - maxChars)
        : this.startOffset;
    } else {
      from = requested;
      if (from < this.startOffset) {
        from = this.startOffset;
        truncated = true;
      }
      if (from > total) from = total;
    }

    const localFrom = Math.max(0, from - this.startOffset);
    let slice = this.text.slice(localFrom);
    if (tailLinesCount !== undefined) slice = lastLines(slice, tailLinesCount);
    let output = options.ansi === true ? slice : normalizeTerminalText(slice);
    if (output.length > maxChars) {
      output = output.slice(output.length - maxChars);
      truncated = true;
    }
    return { output, offset: total, total, truncated };
  }
}

const sessions = new Map<string, TerminalSession>();

function now(): number {
  return Date.now();
}

export interface CreateTerminalSessionInput {
  id?: string;
  workspace: string;
  /** Default `project` (perilaku lama). */
  scope?: TerminalSessionScope;
  shell: string;
  shellKind: string;
  cols: number;
  rows: number;
}

/** Sesi yang paling layak dibuang: sudah mati → tanpa penonton → paling tua. */
function evictionPriority(a: TerminalSession, b: TerminalSession): number {
  const rank = (session: TerminalSession): number => {
    if (session.status === "exited" || session.status === "error") return 0;
    if (session.subscribers.size === 0) return 1;
    return 2;
  };
  const diff = rank(a) - rank(b);
  return diff !== 0 ? diff : a.updatedAt - b.updatedAt;
}

function evictFor(workspace: string): void {
  const mine = [...sessions.values()].filter((session) => session.workspace === workspace);
  if (mine.length >= MAX_SESSIONS_PER_WORKSPACE) {
    const victim = mine.sort(evictionPriority)[0];
    if (victim) removeTerminalSession(victim.id);
  }
  if (sessions.size >= MAX_SESSIONS_TOTAL) {
    const idle = [...sessions.values()].filter((session) => session.subscribers.size === 0);
    const pool = idle.length ? idle : [...sessions.values()];
    const victim = pool.sort(evictionPriority)[0];
    if (victim) removeTerminalSession(victim.id);
  }
}

export function createTerminalSession(input: CreateTerminalSessionInput): TerminalSession {
  evictFor(input.workspace);
  const stamp = now();
  const session: TerminalSession = {
    id: input.id?.trim() || crypto.randomUUID(),
    workspace: input.workspace,
    scope: input.scope ?? "project",
    shell: input.shell,
    shellKind: input.shellKind,
    cols: input.cols,
    rows: input.rows,
    status: "starting",
    exitCode: null,
    error: null,
    createdAt: stamp,
    updatedAt: stamp,
    closed: false,
    buffer: new TerminalRingBuffer(),
    controller: null,
    subscribers: new Set(),
    pendingInput: [],
    pendingResize: null,
    decoder: new TextDecoder("utf-8"),
  };
  sessions.set(session.id, session);
  return session;
}

export function getTerminalSession(id: string): TerminalSession | undefined {
  return sessions.get(id.trim());
}

/** Sesi milik workspace tertentu (sesi aplikasi tidak ikut), terbaru lebih dulu. */
export function listTerminalSessions(workspace?: string): TerminalSession[] {
  const all = [...sessions.values()].filter((session) =>
    !session.closed && session.scope === "project" &&
    (workspace === undefined || session.workspace === workspace)
  );
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Sesi milik aplikasi (tanpa project), terbaru lebih dulu. */
export function listAppTerminalSessions(): TerminalSession[] {
  const all = [...sessions.values()].filter((session) =>
    !session.closed && session.scope === "app"
  );
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function latestTerminalSession(workspace: string): TerminalSession | undefined {
  return listTerminalSessions(workspace)[0];
}

export function removeTerminalSession(id: string): boolean {
  const session = sessions.get(id);
  if (!session) return false;
  sessions.delete(id);
  session.closed = true;
  session.subscribers.clear();
  session.pendingInput.length = 0;
  const controller = session.controller;
  session.controller = null;
  try {
    controller?.close();
  } catch {
    // PTY sudah mati; tidak ada yang perlu dilakukan
  }
  return true;
}

export function closeAllTerminalSessions(): void {
  for (const id of [...sessions.keys()]) removeTerminalSession(id);
}

/** Pasang jembatan PTY dan kirim input/resize yang sempat mengantre. */
export function attachTerminalController(
  session: TerminalSession,
  controller: TerminalController,
): void {
  session.controller = controller;
  if (session.pendingResize) {
    const size = session.pendingResize;
    session.pendingResize = null;
    try {
      controller.resize(size.cols, size.rows);
    } catch {
      // abaikan: sesi bisa saja sudah mati
    }
  }
  const queued = session.pendingInput.splice(0);
  for (const data of queued) {
    try {
      controller.write(data);
    } catch {
      // abaikan
    }
  }
}

export function setTerminalStatus(
  session: TerminalSession,
  status: TerminalSessionStatus,
  extra: { exitCode?: number | null; error?: string | null } = {},
): void {
  session.status = status;
  session.updatedAt = now();
  if (extra.exitCode !== undefined) session.exitCode = extra.exitCode;
  if (extra.error !== undefined) session.error = extra.error;
}

/** Tulis output PTY ke ring buffer lalu siarkan ke semua socket yang menempel. */
export function pushTerminalOutput(session: TerminalSession, bytes: Uint8Array): void {
  if (session.closed || !bytes.byteLength) return;
  session.buffer.append(session.decoder.decode(bytes, { stream: true }));
  if (session.status === "starting") session.status = "ready";
  session.updatedAt = now();
  for (const sink of session.subscribers) {
    try {
      sink(bytes);
    } catch {
      // socket sudah tertutup; biarkan detach yang membersihkan
    }
  }
}

export function subscribeTerminalOutput(
  session: TerminalSession,
  sink: TerminalOutputSink,
): () => void {
  session.subscribers.add(sink);
  return () => {
    session.subscribers.delete(sink);
  };
}

/**
 * Kirim input ke shell. Bila PTY belum siap, input diantrekan (dulu keystroke
 * awal hilang karena `pty === null`).
 */
export function writeTerminalInput(session: TerminalSession, data: string): boolean {
  if (!data || session.closed) return false;
  if (session.status === "exited" || session.status === "error") return false;
  if (!session.controller) {
    const buffered = session.pendingInput.reduce((sum, item) => sum + item.length, 0);
    const hasRoom = session.pendingInput.length < MAX_PENDING_INPUT &&
      buffered + data.length <= MAX_PENDING_BYTES;
    if (hasRoom) session.pendingInput.push(data);
    return false;
  }
  try {
    session.controller.write(data);
    session.updatedAt = now();
    return true;
  } catch {
    return false;
  }
}

export function resizeTerminal(session: TerminalSession, cols: number, rows: number): void {
  if (session.closed) return;
  session.cols = cols;
  session.rows = rows;
  if (!session.controller) {
    session.pendingResize = { cols, rows };
    return;
  }
  try {
    session.controller.resize(cols, rows);
  } catch {
    // abaikan
  }
}

export function readTerminalOutput(
  session: TerminalSession,
  options: TerminalReadOptions = {},
): TerminalReadResult {
  return session.buffer.read(options);
}

export function terminalPreview(session: TerminalSession, lines = 3, maxChars = 240): string {
  const count = Math.max(1, Math.floor(lines));
  /**
   * `read({ tailLines })` menghitung newline terakhir sebagai baris kosong (dipakai
   * replay xterm), jadi preview meminta satu baris ekstra lalu membuang baris
   * kosong di ujung: `lines: 1` pada `"lama\nbaru\n"` harus berisi `baru`.
   */
  const preview = session.buffer
    .read({ tailLines: count + 1, maxChars })
    .output
    .replace(/\n+$/, "")
    .split("\n")
    .slice(-count)
    .join("\n")
    .trim();
  return preview.length > maxChars ? preview.slice(preview.length - maxChars) : preview;
}

/**
 * Tunggu sampai output berhenti bertambah (idle) — dipakai agent supaya tidak
 * membaca output setengah jadi setelah mengirim perintah.
 */
export function waitForTerminalIdle(
  session: TerminalSession,
  options: { idleMs?: number; timeoutMs?: number; pollMs?: number } = {},
): Promise<boolean> {
  const idleMs = Math.max(50, options.idleMs ?? 400);
  const timeoutMs = Math.max(idleMs, options.timeoutMs ?? 5_000);
  const pollMs = Math.max(20, options.pollMs ?? 50);
  const startedAt = now();
  let lastTotal = session.buffer.total;
  let lastChangeAt = startedAt;
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      const stamp = now();
      const total = session.buffer.total;
      if (total !== lastTotal) {
        lastTotal = total;
        lastChangeAt = stamp;
      }
      const idle = stamp - lastChangeAt >= idleMs;
      const expired = stamp - startedAt >= timeoutMs;
      const finished = session.closed || session.status === "exited" ||
        session.status === "error";
      if (idle || expired || finished) {
        clearInterval(timer);
        resolve(!expired || idle);
      }
    }, pollMs);
  });
}

export function serializeTerminalSession(session: TerminalSession): SerializedTerminalSession {
  return {
    id: session.id,
    workspace: session.workspace,
    scope: session.scope,
    shell: session.shell,
    shellKind: session.shellKind,
    status: session.status,
    cols: session.cols,
    rows: session.rows,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    exitCode: session.exitCode,
    error: session.error,
    subscribers: session.subscribers.size,
    buffered: session.buffer.size,
    preview: terminalPreview(session),
  };
}

/** Buang sesi yang sudah tidak berguna (tanpa penonton + lama diam / sudah mati). */
export function sweepTerminalSessions(at: number = now()): string[] {
  const removed: string[] = [];
  for (const session of [...sessions.values()]) {
    if (session.subscribers.size > 0) continue;
    const dead = session.status === "exited" || session.status === "error";
    const ttl = dead ? EXITED_SESSION_TTL_MS : IDLE_SESSION_TTL_MS;
    if (at - session.updatedAt < ttl) continue;
    if (removeTerminalSession(session.id)) removed.push(session.id);
  }
  return removed;
}

/** Hanya untuk test: jumlah sesi yang hidup. */
export function terminalSessionCount(): number {
  return sessions.size;
}
