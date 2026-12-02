import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { EDITOR_FONT_STACKS, useTheme } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import type { TerminalShell } from "@/lib/api";
import { registerFinder } from "@/lib/find";
import { useI18n } from "@/lib/i18n";
import {
  buildTerminalSocketUrl,
  MAX_RECONNECT_ATTEMPTS,
  reconnectDelayMs,
  socketOriginFrom,
  statusFromServer,
  type TerminalStatus,
} from "@/lib/terminal-attach";
import { cn } from "@/lib/utils";

export type { TerminalStatus } from "@/lib/terminal-attach";

/** Palet xterm mendekati Cursor/VS Code dark (bg menyatu dengan panel). */
const DARK_THEME = {
  background: "#141414",
  foreground: "#d6d6d6",
  cursor: "#e5e5e5",
  cursorAccent: "#141414",
  selectionBackground: "#264f78",
  selectionInactiveBackground: "#3a3d41",
  black: "#1e1e1e",
  red: "#f44747",
  green: "#6a9955",
  yellow: "#d7ba7d",
  blue: "#569cd6",
  magenta: "#c586c0",
  cyan: "#4ec9b0",
  white: "#d4d4d4",
  brightBlack: "#808080",
  brightRed: "#f44747",
  brightGreen: "#b5cea8",
  brightYellow: "#dcdcaa",
  brightBlue: "#9cdcfe",
  brightMagenta: "#c586c0",
  brightCyan: "#4ec9b0",
  brightWhite: "#ffffff",
};

const LIGHT_THEME = {
  background: "#ffffff",
  foreground: "#1e1e1e",
  cursor: "#1e1e1e",
  cursorAccent: "#ffffff",
  selectionBackground: "#add6ff",
  selectionInactiveBackground: "#e5ebf1",
  black: "#000000",
  red: "#cd3131",
  green: "#00bc00",
  yellow: "#949800",
  blue: "#0451a5",
  magenta: "#bc05bc",
  cyan: "#0598bc",
  white: "#555555",
  brightBlack: "#666666",
  brightRed: "#cd3131",
  brightGreen: "#14ce14",
  brightYellow: "#b5ba00",
  brightBlue: "#0451a5",
  brightMagenta: "#bc05bc",
  brightCyan: "#0598bc",
  brightWhite: "#a5a5a5",
};

export interface TerminalHandle {
  clear: () => void;
  focus: () => void;
}

export interface TerminalAttachInfo {
  id: string;
  cwd?: string;
  replayed: number;
  attached: boolean;
}

interface Props {
  projectId: string;
  /** Id sesi stabil: dipakai untuk reattach (shell tidak ikut mati saat refresh). */
  sessionId: string;
  shell: TerminalShell;
  active: boolean;
  onStatus?: (status: TerminalStatus, detail?: string) => void;
  onReady?: (handle: TerminalHandle) => void;
  onAttach?: (info: TerminalAttachInfo) => void;
}

interface ServerMessage {
  type?: string;
  id?: string;
  cwd?: string;
  message?: string;
  code?: number;
  status?: string;
  error?: string;
  replayed?: number;
  attached?: boolean;
}

function canFit(host: HTMLElement | null): boolean {
  if (!host?.isConnected) return false;
  return host.clientWidth >= 16 && host.clientHeight >= 16;
}

function safeFit(fit: FitAddon | null, host: HTMLElement | null): boolean {
  if (!fit || !canFit(host)) return false;
  try {
    fit.fit();
    return true;
  } catch {
    return false;
  }
}

function bytesOf(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (data instanceof Uint8Array) return data;
  return null;
}

export function TerminalSession({
  projectId,
  sessionId,
  shell,
  active,
  onStatus,
  onReady,
  onAttach,
}: Props) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const activeRef = useRef(active);
  const inputRef = useRef<HTMLInputElement>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const statusRef = useRef(onStatus);
  const onReadyRef = useRef(onReady);
  const onAttachRef = useRef(onAttach);
  statusRef.current = onStatus;
  onReadyRef.current = onReady;
  onAttachRef.current = onAttach;
  activeRef.current = active;
  const { resolved, editorFont, editorFontSize } = useTheme();

  useEffect(() => {
    if (!hostRef.current) return;
    const host = hostRef.current;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: EDITOR_FONT_STACKS[editorFont],
      fontSize: editorFontSize,
      lineHeight: 1.2,
      letterSpacing: 0,
      scrollback: 5000,
      theme: resolved === "dark" ? DARK_THEME : LIGHT_THEME,
      allowTransparency: false,
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    searchRef.current = search;
    term.open(host);
    safeFit(fit, host);
    termRef.current = term;
    fitRef.current = fit;
    onReadyRef.current?.({
      clear: () => term.clear(),
      focus: () => term.focus(),
    });
    statusRef.current?.("connecting");

    const encoder = new TextEncoder();
    const origin = socketOriginFrom(location.protocol, location.host);
    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    // Replay scrollback hanya pada attach pertama; setelah itu xterm sudah
    // menyimpan isinya sehingga replay akan menggandakan teks.
    let replay = true;

    const sendJson = (payload: unknown) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
    };

    const sendResize = () => {
      if (term.cols > 1 && term.rows > 1) {
        sendJson({ type: "resize", cols: term.cols, rows: term.rows });
      }
    };

    const resizeIfVisible = () => {
      if (!activeRef.current) return;
      if (!safeFit(fit, host)) return;
      sendResize();
    };

    const connect = () => {
      if (disposed) return;
      socket = new WebSocket(
        buildTerminalSocketUrl({
          origin,
          projectId,
          sessionId,
          shell,
          cols: Math.max(term.cols, 2),
          rows: Math.max(term.rows, 1),
          replay,
        }),
      );
      socket.binaryType = "arraybuffer";
      socketRef.current = socket;

      socket.onopen = () => {
        attempts = 0;
        sendResize();
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== "string") {
          const bytes = bytesOf(event.data);
          if (bytes?.byteLength) term.write(bytes);
          return;
        }
        let message: ServerMessage;
        try {
          message = JSON.parse(event.data) as ServerMessage;
        } catch {
          return;
        }
        if (message.type === "ping") {
          if (socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "pong" }));
          }
          return;
        }
        if (message.type === "ready") {
          replay = false;
          const status = statusFromServer(message.status);
          statusRef.current?.(status, message.cwd);
          if (message.error) statusRef.current?.("error", message.error);
          onAttachRef.current?.({
            id: message.id ?? sessionId,
            cwd: message.cwd,
            replayed: message.replayed ?? 0,
            attached: message.attached === true,
          });
          sendResize();
          return;
        }
        if (message.type === "exit") {
          statusRef.current?.("closed");
          term.write(`\r\n\x1b[2m[process exited ${message.code ?? 0}]\x1b[0m\r\n`);
          return;
        }
        if (message.type === "error") {
          statusRef.current?.("error", message.message);
        }
      };

      socket.onerror = () => {
        // `onclose` yang menentukan reconnect; jangan set status di sini.
      };

      socket.onclose = () => {
        socketRef.current = null;
        if (disposed) return;
        if (attempts >= MAX_RECONNECT_ATTEMPTS) {
          statusRef.current?.("closed");
          return;
        }
        const delay = reconnectDelayMs(attempts);
        attempts += 1;
        statusRef.current?.("reconnecting");
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    connect();

    const input = term.onData((data) => {
      if (socket?.readyState !== WebSocket.OPEN || !data) return;
      socket.send(encoder.encode(data));
    });

    const observer = new ResizeObserver(() => resizeIfVisible());
    observer.observe(host);

    return () => {
      disposed = true;
      if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
      observer.disconnect();
      input.dispose();
      socket?.close();
      socketRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, [projectId, sessionId, shell]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.theme = resolved === "dark" ? DARK_THEME : LIGHT_THEME;
    term.options.fontFamily = EDITOR_FONT_STACKS[editorFont];
    term.options.fontSize = editorFontSize;
    if (active) safeFit(fitRef.current, hostRef.current);
  }, [resolved, editorFont, editorFontSize, active]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let attempts = 0;
    const tryFit = () => {
      if (cancelled) return;
      if (safeFit(fitRef.current, hostRef.current)) {
        const term = termRef.current;
        const socket = socketRef.current;
        if (term && term.cols > 1 && term.rows > 1) {
          term.refresh(0, term.rows - 1);
          if (socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
          }
        }
        return;
      }
      if (attempts++ < 12) requestAnimationFrame(tryFit);
    };
    const frame = requestAnimationFrame(tryFit);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [active]);

  const find = (backwards: boolean) => {
    const value = query.trim();
    if (!value) return;
    if (backwards) searchRef.current?.findPrevious(value, { incremental: true });
    else searchRef.current?.findNext(value, { incremental: true });
  };

  useEffect(() => {
    if (!active) return;
    return registerFinder((context) => {
      if (!context.preferTerminal) return false;
      setFindOpen(true);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return true;
    });
  }, [active]);

  return (
    <div className="terminal-host relative h-full w-full overflow-hidden bg-[var(--terminal,var(--background))]">
      <div
        ref={hostRef}
        className={cn(
          "h-full w-full px-3 pt-2 pb-2",
          resolved === "dark" ? "bg-[#141414]" : "bg-white",
        )}
      />
      {findOpen ? (
        <div
          data-terminal-find
          className="absolute top-2 right-2 z-10 flex w-72 items-center gap-1 rounded-md border border-border/60 bg-popover/95 p-1 shadow-md backdrop-blur-sm"
        >
          <Search className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (event.target.value) {
                searchRef.current?.findNext(event.target.value, { incremental: true });
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setFindOpen(false);
                termRef.current?.focus();
              } else if (event.key === "Enter") {
                event.preventDefault();
                find(event.shiftKey);
              }
            }}
            placeholder={t("terminal.session.findPlaceholder")}
            className="h-7 min-w-0 flex-1 bg-transparent px-1 text-xs outline-none"
          />
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={() => find(true)}
            aria-label={t("terminal.session.previousMatch")}
            title={t("terminal.session.previous")}
          >
            <ChevronUp />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={() => find(false)}
            aria-label={t("terminal.session.nextMatch")}
            title={t("terminal.session.next")}
          >
            <ChevronDown />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={() => {
              setFindOpen(false);
              termRef.current?.focus();
            }}
            aria-label={t("terminal.session.closeFind")}
            title={t("terminal.session.close")}
          >
            <X />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
