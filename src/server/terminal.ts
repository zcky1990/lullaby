/**
 * Endpoint WebSocket terminal (`/api/projects/:id/terminal`).
 *
 * Sejak sesi terminal dipindah ke registry (`terminal-sessions.ts`):
 * - PTY tidak lagi dimiliki socket. Socket hanya attach/detach, jadi refresh
 *   UI, remount komponen, atau HMR tidak lagi membunuh shell.
 * - Output disimpan di ring buffer sesi → bisa di-replay (`?replay=1`) dan
 *   dibaca agent chat (`read_terminal`).
 * - Pesan `input`/`resize` yang datang sebelum PTY siap tidak hilang lagi
 *   (dulu di-drop karena `pty === null`).
 * - Ada ping/pong JSON: socket mati karena sleep/jaringan putus terdeteksi,
 *   bukan menggantung "ready" selamanya.
 *
 * `handleTerminal` juga dipakai terminal milik aplikasi
 * (`routes/app-terminal.ts`) lewat parameter `scope` (`project` default,
 * `app` = tanpa project, sakelarnya di `app-terminal-settings.ts`).
 */
import { Pty } from "@sigma/pty-ffi";
import type { TerminalShell } from "../config/schema.ts";
import { getAppSetting } from "../db/db.ts";
import {
  attachTerminalController,
  createTerminalSession,
  getTerminalSession,
  pushTerminalOutput,
  resizeTerminal,
  setTerminalStatus,
  subscribeTerminalOutput,
  sweepTerminalSessions,
  type TerminalSession,
  type TerminalSessionScope,
  writeTerminalInput,
} from "./terminal-sessions.ts";
import {
  clampTerminalSize,
  parseTerminalReplay,
  parseTerminalSessionId,
  parseTerminalShell,
  parseTerminalSize,
} from "./terminal-size.ts";

export { clampTerminalSize, parseTerminalShell, parseTerminalSize } from "./terminal-size.ts";

const POLL_IDLE_MS = 8;
const PING_INTERVAL_MS = 20_000;
const PONG_TIMEOUT_MS = 60_000;
const SWEEP_INTERVAL_MS = 60_000;
const MAX_PRE_ATTACH_INPUT = 32;

export const TERMINAL_SHELL_KEY = "terminal_shell";

const SHELL_CANDIDATES: Record<TerminalShell, string[]> = {
  zsh: ["/bin/zsh", "/usr/bin/zsh", "/usr/local/bin/zsh", "/opt/homebrew/bin/zsh"],
  bash: ["/bin/bash", "/usr/bin/bash", "/usr/local/bin/bash", "/opt/homebrew/bin/bash"],
};

export function inferTerminalShell(): TerminalShell {
  const env = Deno.env.get("SHELL") ?? "";
  const base = env.split("/").pop()?.toLowerCase() ?? "";
  if (base === "bash") return "bash";
  if (base === "zsh") return "zsh";
  return "zsh";
}

export async function readTerminalShellSetting(): Promise<TerminalShell> {
  const raw = await getAppSetting(TERMINAL_SHELL_KEY);
  if (raw === "zsh" || raw === "bash") return raw;
  return inferTerminalShell();
}

export async function resolveShellPath(kind: TerminalShell): Promise<string> {
  for (const path of SHELL_CANDIDATES[kind]) {
    try {
      const st = await Deno.stat(path);
      if (st.isFile) return path;
    } catch {
      // coba kandidat berikutnya
    }
  }
  return SHELL_CANDIDATES[kind][0];
}

function shellArgs(shell: string): string[] {
  const base = shell.split("/").pop() ?? shell;
  if (base === "zsh" || base === "bash" || base === "fish") return ["-i"];
  return [];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let sweeper: ReturnType<typeof setInterval> | undefined;

function ensureSweeper(): void {
  if (sweeper !== undefined) return;
  sweeper = setInterval(() => {
    try {
      sweepTerminalSessions();
    } catch {
      // sweeper tidak boleh mematikan server
    }
  }, SWEEP_INTERVAL_MS);
}

/**
 * Pompa output PTY seumur sesi (bukan seumur socket), sehingga output tetap
 * terkumpul walau tidak ada UI yang menempel.
 */
function startPump(session: TerminalSession, pty: Pty): void {
  void (async () => {
    while (!session.closed) {
      let got = false;
      try {
        for (let i = 0; i < 64; i++) {
          const { data, done } = pty.readBytes();
          if (done) {
            setTerminalStatus(session, "exited", { exitCode: pty.exitCode ?? 0 });
            return;
          }
          if (data.byteLength) {
            pushTerminalOutput(session, data);
            got = true;
          } else {
            break;
          }
        }
      } catch (error) {
        setTerminalStatus(session, "error", { error: (error as Error).message });
        return;
      }
      await sleep(got ? 0 : POLL_IDLE_MS);
    }
  })();
}

export function handleTerminal(
  req: Request,
  cwd: string,
  defaultShell: TerminalShell = "zsh",
  scope: TerminalSessionScope = "project",
): Response {
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("WebSocket upgrade required", { status: 400 });
  }

  ensureSweeper();

  const initialSize = parseTerminalSize(req.url);
  const shellKind = parseTerminalShell(req.url) ?? defaultShell;
  const requestedSessionId = parseTerminalSessionId(req.url);
  const replay = parseTerminalReplay(req.url);
  const { socket, response } = Deno.upgradeWebSocket(req);

  let detached = false;
  let attached = false;
  let pendingFrames: Uint8Array[] = [];
  /** Input yang masuk sebelum sesi terpasang (PTY masih dibuat). */
  let pendingInput: string[] = [];
  let unsubscribe: (() => void) | null = null;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let pongAt = Date.now();
  // Sesi aktif untuk koneksi ini. Penting: koneksi pertama tidak mengirim
  // `?session=`, jadi id tidak bisa dibaca ulang dari URL di `onmessage`.
  let current: TerminalSession | null = null;

  const sendBytes = (bytes: Uint8Array) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(bytes);
  };

  const sendJson = (payload: unknown) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  };

  // Frame yang datang sebelum replay selesai dikirim ditahan agar urutannya benar.
  const sink = (bytes: Uint8Array) => {
    if (attached) {
      sendBytes(bytes);
      return;
    }
    pendingFrames.push(bytes);
    if (pendingFrames.length > 512) pendingFrames.shift();
  };

  const detach = () => {
    if (detached) return;
    detached = true;
    if (pingTimer !== undefined) clearInterval(pingTimer);
    pingTimer = undefined;
    unsubscribe?.();
    unsubscribe = null;
    pendingFrames = [];
    pendingInput = [];
    // Sesi sengaja TIDAK ditutup: shell tetap hidup supaya bisa di-reattach dan
    // dibaca agent. Pembersihan lewat `sweepTerminalSessions` atau tombol Kill.
  };

  const attach = (session: TerminalSession, created: boolean) => {
    unsubscribe = subscribeTerminalOutput(session, sink);
    if (replay) {
      const text = session.buffer.raw();
      if (text) sendBytes(new TextEncoder().encode(text));
    }
    attached = true;
    for (const chunk of pendingFrames) sendBytes(chunk);
    pendingFrames = [];
    for (const data of pendingInput.splice(0)) writeTerminalInput(session, data);
    sendJson({
      type: "ready",
      id: session.id,
      cwd: session.workspace,
      shell: session.shell,
      shellKind: session.shellKind,
      status: session.status,
      cols: session.cols,
      rows: session.rows,
      attached: !created,
      replayed: replay ? session.buffer.size : 0,
      error: session.error ?? undefined,
    });
    if (session.status === "exited") sendJson({ type: "exit", code: session.exitCode ?? 0 });
    pongAt = Date.now();
    pingTimer = setInterval(() => {
      if (Date.now() - pongAt > PONG_TIMEOUT_MS) {
        try {
          socket.close();
        } catch {
          // sudah tertutup
        }
        return;
      }
      sendJson({ type: "ping" });
    }, PING_INTERVAL_MS);
  };

  socket.onopen = () => {
    void (async () => {
      let session = requestedSessionId ? getTerminalSession(requestedSessionId) : undefined;
      if (session && (session.workspace !== cwd || session.scope !== scope)) session = undefined;
      const shellPath = session?.shell ?? await resolveShellPath(shellKind);
      let created = false;

      if (!session) {
        session = createTerminalSession({
          id: requestedSessionId || undefined,
          workspace: cwd,
          scope,
          shell: shellPath,
          shellKind,
          cols: initialSize.cols,
          rows: initialSize.rows,
        });
        created = true;
      }
      const active = session;

      if (created) {
        try {
          const pty = new Pty(shellPath, {
            args: shellArgs(shellPath),
            cwd,
            env: {
              ...Deno.env.toObject(),
              TERM: "xterm-256color",
              COLORTERM: "truecolor",
              SHELL: shellPath,
            },
            size: { cols: active.cols, rows: active.rows },
          });
          attachTerminalController(active, {
            write: (data: string) => pty.write(data),
            resize: (cols: number, rows: number) => pty.resize({ cols, rows }),
            close: () => {
              try {
                pty.close();
              } catch {
                // sudah mati
              }
            },
          });
          setTerminalStatus(active, "ready");
          startPump(active, pty);
        } catch (error) {
          setTerminalStatus(active, "error", { error: (error as Error).message });
        }
      }

      current = active;
      if (detached) return;
      attach(active, created);
    })();
  };

  const queueInput = (data: string) => {
    if (!data) return;
    if (current) {
      writeTerminalInput(current, data);
      return;
    }
    pendingInput.push(data);
    if (pendingInput.length > MAX_PRE_ATTACH_INPUT) pendingInput.shift();
  };

  socket.onmessage = (event) => {
    if (typeof event.data !== "string") {
      const applyBytes = (bytes: Uint8Array) => {
        if (!bytes.byteLength) return;
        queueInput(new TextDecoder().decode(bytes));
      };
      if (event.data instanceof ArrayBuffer) {
        applyBytes(new Uint8Array(event.data));
      } else if (event.data instanceof Uint8Array) {
        applyBytes(event.data);
      } else if (event.data instanceof Blob) {
        void event.data.arrayBuffer().then((buf) => applyBytes(new Uint8Array(buf)));
      }
      return;
    }
    let message: { type?: string; data?: string; cols?: number; rows?: number };
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === "pong") {
      pongAt = Date.now();
      return;
    }
    if (message.type === "input" && typeof message.data === "string") {
      queueInput(message.data);
      return;
    }
    if (message.type === "resize") {
      const size = clampTerminalSize(Number(message.cols), Number(message.rows));
      if (current) resizeTerminal(current, size.cols, size.rows);
    }
  };

  socket.onclose = detach;
  socket.onerror = detach;

  return response;
}
