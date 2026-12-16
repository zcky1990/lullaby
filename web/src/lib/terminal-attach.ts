/**
 * Helper murni untuk sesi terminal di UI.
 *
 * Sebelumnya URL WebSocket dirakit langsung di dalam komponen dan tidak ada
 * mekanisme reconnect: begitu socket tertutup (HMR, refresh, jaringan putus,
 * server restart) terminal dianggap "Exited" selamanya. Helper di sini membuat
 * perakitan URL dan strategi backoff bisa diuji tanpa DOM/WebSocket.
 *
 * Dua jenis sesi: sesi project (`/api/projects/:id/terminal`) dan sesi milik
 * aplikasi (`/api/app-terminal`, tanpa project). `projectId` kosong = sesi
 * aplikasi, jadi komponen tidak perlu tahu bedanya.
 */

export type TerminalStatus = "connecting" | "ready" | "reconnecting" | "closed" | "error";

export interface TerminalSocketParams {
  /** Origin WebSocket, mis. `ws://127.0.0.1:8123`. */
  origin: string;
  /** Kosong (`""`) = sesi terminal milik aplikasi (tanpa project). */
  projectId: string;
  /** Id sesi stabil milik komponen; dipakai untuk reattach setelah reconnect. */
  sessionId: string;
  shell: string;
  cols: number;
  rows: number;
  /** Kirim scrollback server saat attach (matikan saat reconnect). */
  replay: boolean;
}

/** Batas percobaan reconnect sebelum status dianggap `closed`. */
export const MAX_RECONNECT_ATTEMPTS = 6;
const RECONNECT_BASE_MS = 300;
const RECONNECT_MAX_MS = 5_000;

function terminalQuery(params: Omit<TerminalSocketParams, "origin" | "projectId">): string {
  return new URLSearchParams({
    cols: String(Math.max(2, Math.floor(params.cols))),
    rows: String(Math.max(1, Math.floor(params.rows))),
    shell: params.shell,
    session: params.sessionId,
    replay: params.replay ? "1" : "0",
  }).toString();
}

/** URL WebSocket sesi terminal milik aplikasi (tanpa project). */
export function buildAppTerminalSocketUrl(
  params: Omit<TerminalSocketParams, "projectId">,
): string {
  const origin = params.origin.replace(/\/+$/, "");
  return `${origin}/api/app-terminal?${terminalQuery(params)}`;
}

export function buildTerminalSocketUrl(params: TerminalSocketParams): string {
  if (!params.projectId.trim()) return buildAppTerminalSocketUrl(params);
  const origin = params.origin.replace(/\/+$/, "");
  return `${origin}/api/projects/${encodeURIComponent(params.projectId)}/terminal?${
    terminalQuery(params)
  }`;
}

/** 300ms, 600ms, 1.2s, 2.4s, 4.8s, lalu dibatasi 5s. */
export function reconnectDelayMs(attempt: number): number {
  const safe = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return Math.min(RECONNECT_BASE_MS * 2 ** safe, RECONNECT_MAX_MS);
}

export function shortSessionId(id: string): string {
  const trimmed = id.trim();
  return trimmed.length <= 8 ? trimmed : trimmed.slice(0, 8);
}

/** Status awal sebelum server mengirim frame `ready`. */
export function initialTerminalStatus(): TerminalStatus {
  return "connecting";
}

/** Status dari frame `ready` server (`starting` masih dianggap connecting). */
export function statusFromServer(status: string | undefined): TerminalStatus {
  switch ((status ?? "").toLowerCase()) {
    case "ready":
      return "ready";
    case "exited":
    case "closed":
      return "closed";
    case "error":
      return "error";
    default:
      return "connecting";
  }
}

/** origin WebSocket dari `location` (dipisah agar mudah di-mock di test). */
export function socketOriginFrom(protocol: string, host: string): string {
  return `${protocol === "https:" ? "wss" : "ws"}://${host}`;
}
