/**
 * Single-instance lock berbasis berkas (BG-3) + penanda daemon headless (BG-5).
 *
 * Kenapa perlu: sejak window bisa disembunyikan ke tray (mode `background`),
 * membuka aplikasi lagi akan menjalankan proses kedua dengan server + penulis
 * SQLite kedua ke `data.db` yang sama. Berkas `<appData>/instance.json`
 * menyimpan `{ pid, port, token, startedAt, daemon? }` milik proses yang sedang
 * hidup:
 *
 * - `main.ts` membacanya **sebelum** `bootstrap()` (jangan buka DB kalau
 *   instance lain sudah hidup),
 * - instance hidup diprobe lewat `GET /api/health` (harus menjawab `{ ok: true }`
 *   milik app ini, bukan aplikasi lain di port yang sama),
 * - instance hidup diminta menampilkan window-nya lewat
 *   `POST /api/instance/open-window` (auth `x-app-token`), lalu proses baru
 *   keluar,
 * - BG-5: bila instance hidup **tidak punya window** (daemon: jawabannya
 *   `{ ok: false }`), proses baru menjadi thin client dan membuka window yang
 *   menempel ke `http://127.0.0.1:<port>` milik daemon itu,
 * - bila daemon sudah punya thin client hidup, `open-window` menjawab
 *   `{ ok: true }` setelah meminta client itu menampilkan window-nya,
 * - BG-5: daemon dimatikan lewat `POST /api/instance/shutdown` (auth
 *   `x-app-token`), satu-satunya jalan resmi keluar dari mode headless,
 * - berkas basi (proses mati / port sudah dipakai hal lain) dihapus dan start
 *   berjalan normal.
 *
 * Berkas memuat token sesi → ditulis dengan mode 0600.
 */

import { instancePath } from "./paths.ts";

export const INSTANCE_FILE_MODE = 0o600;
export const INSTANCE_OPEN_WINDOW_PATH = "/api/instance/open-window";
export const INSTANCE_SHUTDOWN_PATH = "/api/instance/shutdown";
export const INSTANCE_CLIENTS_PATH = "/api/instance/clients";
export const INSTANCE_CLIENTS_SHOW_PATH = "/api/instance/clients/show";
export const THIN_CLIENT_SHOW_POLL_MS = 250;

export interface InstanceInfo {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
  /** BG-5: `true` = proses ini daemon headless (tidak punya window). */
  daemon?: boolean;
}

/** Berapa lama menunggu health check / permintaan open-window. */
export const INSTANCE_PROBE_TIMEOUT_MS = 800;
export const INSTANCE_OPEN_TIMEOUT_MS = 1500;

function normalize(value: unknown): InstanceInfo | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const pid = typeof record.pid === "number" && Number.isFinite(record.pid) ? record.pid : null;
  const port = typeof record.port === "number" && Number.isFinite(record.port) ? record.port : null;
  const token = typeof record.token === "string" ? record.token : "";
  if (pid === null || port === null || port <= 0 || !token) return null;
  return {
    pid,
    port,
    token,
    startedAt: typeof record.startedAt === "string" ? record.startedAt : "",
    ...(record.daemon === true ? { daemon: true } : {}),
  };
}

export function readInstanceFile(path = instancePath()): InstanceInfo | null {
  try {
    return normalize(JSON.parse(Deno.readTextFileSync(path)));
  } catch {
    return null;
  }
}

export function writeInstanceFile(info: InstanceInfo, path = instancePath()): boolean {
  try {
    Deno.writeTextFileSync(path, JSON.stringify(info), { mode: INSTANCE_FILE_MODE });
    return true;
  } catch {
    return false;
  }
}

export function clearInstanceFile(path = instancePath()): void {
  try {
    Deno.removeSync(path);
  } catch {
    // berkas sudah tidak ada / tidak bisa dihapus: bukan alasan menggagalkan exit
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function discardBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // ignore
  }
}

/**
 * true = instance ini masih hidup dan memang Lullaby (`/api/health` → `{ ok: true }`).
 * Port yang menjawab hal lain dianggap basi: lebih baik mencoba start (dan gagal
 * di bind) daripada tidak sengaja keluar karena aplikasi lain.
 */
export async function probeInstance(
  info: InstanceInfo,
  timeoutMs = INSTANCE_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const res = await fetchWithTimeout(
    `http://127.0.0.1:${info.port}/api/health`,
    { headers: { "x-app-token": info.token } },
    timeoutMs,
  );
  if (!res) return false;
  if (!res.ok) {
    await discardBody(res);
    return false;
  }
  try {
    const data = await res.json() as { ok?: unknown } | null;
    return data?.ok === true;
  } catch {
    return false;
  }
}

/**
 * Minta instance lama menampilkan window-nya (mis. setelah disembunyikan ke tray).
 *
 * BG-5: `true` hanya bila instance itu **benar-benar** punya window yang
 * ditampilkan (`{ ok: true }`). Daemon menjawab `{ ok: false }` bila tidak ada
 * thin client hidup — pemanggil memakai jawaban itu untuk beralih ke mode thin
 * client alih-alih keluar percuma. Bila window thin client sudah ada, daemon
 * menjawab `{ ok: true }` setelah meminta client itu fokus.
 */
export async function requestOpenWindow(
  info: InstanceInfo,
  timeoutMs = INSTANCE_OPEN_TIMEOUT_MS,
): Promise<boolean> {
  const res = await fetchWithTimeout(
    `http://127.0.0.1:${info.port}${INSTANCE_OPEN_WINDOW_PATH}`,
    { method: "POST", headers: { "x-app-token": info.token } },
    timeoutMs,
  );
  if (!res) return false;
  if (!res.ok) {
    await discardBody(res);
    return false;
  }
  try {
    const data = await res.json() as { ok?: unknown } | null;
    return data?.ok === true;
  } catch {
    return false;
  }
}

function instanceHeaders(info: InstanceInfo): HeadersInit {
  return { "x-app-token": info.token, "content-type": "application/json" };
}

export async function registerInstanceClient(
  info: InstanceInfo,
  pid: number,
  timeoutMs = INSTANCE_OPEN_TIMEOUT_MS,
): Promise<boolean> {
  const res = await fetchWithTimeout(
    `http://127.0.0.1:${info.port}${INSTANCE_CLIENTS_PATH}`,
    {
      method: "POST",
      headers: instanceHeaders(info),
      body: JSON.stringify({ pid }),
    },
    timeoutMs,
  );
  if (!res) return false;
  await discardBody(res);
  return res.ok;
}

export async function unregisterInstanceClient(
  info: InstanceInfo,
  pid: number,
  timeoutMs = INSTANCE_OPEN_TIMEOUT_MS,
): Promise<boolean> {
  const res = await fetchWithTimeout(
    `http://127.0.0.1:${info.port}${INSTANCE_CLIENTS_PATH}`,
    {
      method: "DELETE",
      headers: instanceHeaders(info),
      body: JSON.stringify({ pid }),
    },
    timeoutMs,
  );
  if (!res) return false;
  await discardBody(res);
  return res.ok;
}

export async function readInstanceShowSeq(
  info: InstanceInfo,
  timeoutMs = INSTANCE_PROBE_TIMEOUT_MS,
): Promise<number | null> {
  const res = await fetchWithTimeout(
    `http://127.0.0.1:${info.port}${INSTANCE_CLIENTS_SHOW_PATH}`,
    { headers: { "x-app-token": info.token } },
    timeoutMs,
  );
  if (!res) return null;
  if (!res.ok) {
    await discardBody(res);
    return null;
  }
  try {
    const data = await res.json() as { seq?: unknown } | null;
    return typeof data?.seq === "number" && Number.isFinite(data.seq) ? data.seq : null;
  } catch {
    return null;
  }
}

/**
 * BG-5: minta instance mematikan dirinya (`POST /api/instance/shutdown`).
 *
 * Best-effort: server boleh menutup koneksi lebih dulu, jadi `false` di sini
 * belum tentu berarti gagal — pakai `shutdownInstance()` (`src/core/daemon.ts`)
 * bila butuh kepastian prosesnya benar-benar berhenti.
 */
export async function requestShutdown(
  info: InstanceInfo,
  timeoutMs = INSTANCE_OPEN_TIMEOUT_MS,
): Promise<boolean> {
  const res = await fetchWithTimeout(
    `http://127.0.0.1:${info.port}${INSTANCE_SHUTDOWN_PATH}`,
    { method: "POST", headers: { "x-app-token": info.token } },
    timeoutMs,
  );
  if (!res) return false;
  await discardBody(res);
  return res.ok;
}
