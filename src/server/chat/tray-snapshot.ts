/**
 * Cache daftar chat per project untuk menu tray/dock.
 *
 * `src/desktop/window.ts` membangun menu tray secara sinkron dan tidak boleh
 * membuka SQLite sendiri (proses thin client tidak memanggil `bootstrap()`).
 * Karena itu snapshot diisi oleh *loader* yang disuntikkan `main.ts`:
 *
 * - proses server/daemon: query DB + run aktif (`loadTrayChatGroups`),
 * - proses thin client: `GET /api/tray/chats` dari daemon.
 *
 * Modul ini murni (tanpa DB/jaringan) supaya aman di-import dari mana saja.
 */

export interface TrayChatItem {
  sessionId: string;
  title: string;
  /** `true` = sesi ini punya run chat yang sedang berjalan. */
  active: boolean;
}

export interface TrayProjectGroup {
  projectId: string;
  name: string;
  chats: TrayChatItem[];
}

let snapshot: TrayProjectGroup[] = [];
let loader: (() => Promise<TrayProjectGroup[]>) | null = null;
let refreshing: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function setTrayChatLoader(fn: (() => Promise<TrayProjectGroup[]>) | null): void {
  loader = fn;
}

export function trayChatSnapshot(): readonly TrayProjectGroup[] {
  return snapshot;
}

export function onTrayChatSnapshotChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyListeners(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // listener UI tidak boleh menggagalkan refresh berikutnya
    }
  }
}

export function refreshTrayChatSnapshot(): Promise<void> {
  if (!loader) return Promise.resolve();
  if (refreshing) return refreshing;
  const current = loader;
  refreshing = current()
    .then((groups) => {
      const nextJson = JSON.stringify(groups);
      if (nextJson === JSON.stringify(snapshot)) return;
      snapshot = Array.isArray(groups) ? groups : [];
      notifyListeners();
    })
    .catch(() => {
      // best-effort: pertahankan snapshot lama
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** Hanya untuk test: isi snapshot langsung tanpa loader. */
export function setTrayChatSnapshotForTest(groups: TrayProjectGroup[]): void {
  snapshot = groups;
  notifyListeners();
}
