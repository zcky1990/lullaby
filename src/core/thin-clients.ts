/**
 * Registry PID thin client milik daemon (klik tray tidak boleh spawn window baru
 * selama window masih hidup).
 *
 * Modul murni: tanpa `Deno.BrowserWindow` dan tanpa `node:url`, supaya
 * `src/desktop/window.ts` boleh meng-import-nya.
 */

const clients = new Set<number>();
let showSeq = 0;

export function registerThinClient(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  clients.add(pid);
  return true;
}

export function unregisterThinClient(pid: number): boolean {
  return clients.delete(pid);
}

export function pruneThinClients(alive: (pid: number) => boolean): number[] {
  const live: number[] = [];
  for (const pid of [...clients]) {
    if (alive(pid)) live.push(pid);
    else clients.delete(pid);
  }
  return live;
}

export function liveThinClientPids(alive: (pid: number) => boolean): number[] {
  return pruneThinClients(alive);
}

export function requestThinClientShow(): number {
  showSeq += 1;
  return showSeq;
}

export function thinClientShowSeq(): number {
  return showSeq;
}

/**
 * `true` = ada thin client hidup; pemanggil menaikkan seq show dan tidak spawn.
 */
export function focusRegisteredThinClients(alive: (pid: number) => boolean): boolean {
  if (pruneThinClients(alive).length === 0) return false;
  requestThinClientShow();
  return true;
}

export function resetThinClientsForTest(): void {
  clients.clear();
  showSeq = 0;
}

/* -------------------------------------------------------------------------- */
/* BG-11: thin client yang dibuka untuk halaman tertentu                       */
/* -------------------------------------------------------------------------- */

/**
 * Env yang dibaca thin client untuk membuka path internal tertentu (bukan shell
 * aplikasi). Dipakai menu tray daemon: item workflow ber-params membuka dialog
 * params `/panel/workflow-params` di window thin client yang baru.
 */
export const THIN_CLIENT_OPEN_PATH_ENV = "LULLABY_THIN_CLIENT_OPEN_PATH";

/**
 * Normalisasi path internal untuk thin client.
 *
 * `null` = tidak dipakai: kosong, URL penuh (`http://…`), protocol-relative
 * (`//host`), mengandung `..`, backslash, atau whitespace. Path selalu diawali
 * `/` supaya `new URL(path, base)` tetap di origin aplikasi.
 */
export function normalizeThinClientOpenPath(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  const candidate = raw.startsWith("/") ? raw : `/${raw}`;
  if (candidate.startsWith("//")) return null;
  if (/[\s\\]/.test(candidate)) return null;
  if (candidate.includes("..")) return null;
  if (candidate.includes("://")) return null;
  if (!/^\/[A-Za-z0-9\-._~!$&'()*+,;=:@/?%]*$/.test(candidate)) return null;
  return candidate;
}

/**
 * Env tambahan untuk `Deno.Command` thin client: hanya berisi
 * `LULLABY_THIN_CLIENT_OPEN_PATH` bila path-nya valid (selain itu `{}` supaya
 * thin client membuka shell aplikasi seperti biasa).
 */
export function thinClientOpenPathEnv(value: unknown): Record<string, string> {
  const path = normalizeThinClientOpenPath(value);
  return path ? { [THIN_CLIENT_OPEN_PATH_ENV]: path } : {};
}
