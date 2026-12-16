/**
 * Single-instance lock berbasis berkas (BG-3).
 *
 * Kenapa perlu: sejak window bisa disembunyikan ke tray (mode `background`),
 * membuka aplikasi lagi akan menjalankan proses kedua dengan server + penulis
 * SQLite kedua ke `data.db` yang sama. Berkas `<appData>/instance.json`
 * menyimpan `{ pid, port, token, startedAt }` milik proses yang sedang hidup:
 *
 * - `main.ts` membacanya **sebelum** `bootstrap()` (jangan buka DB kalau
 *   instance lain sudah hidup),
 * - instance hidup diprobe lewat `GET /api/health` (harus menjawab `{ ok: true }`
 *   milik app ini, bukan aplikasi lain di port yang sama),
 * - instance hidup diminta menampilkan window-nya lewat
 *   `POST /api/instance/open-window` (auth `x-app-token`), lalu proses baru
 *   keluar,
 * - berkas basi (proses mati / port sudah dipakai hal lain) dihapus dan start
 *   berjalan normal.
 *
 * Berkas memuat token sesi → ditulis dengan mode 0600.
 */

import { instancePath } from "./paths.ts";

export const INSTANCE_FILE_MODE = 0o600;
export const INSTANCE_OPEN_WINDOW_PATH = "/api/instance/open-window";

export interface InstanceInfo {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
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
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    return false;
  }
  try {
    const data = await res.json() as { ok?: unknown } | null;
    return data?.ok === true;
  } catch {
    return false;
  }
}

/** Minta instance lama menampilkan window-nya (mis. setelah disembunyikan ke tray). */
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
  try {
    await res.body?.cancel();
  } catch {
    // ignore
  }
  return res.ok;
}
