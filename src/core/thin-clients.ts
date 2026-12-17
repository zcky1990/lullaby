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
