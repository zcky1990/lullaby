/**
 * Bus state chrome jendela (LOCAL-C7E1A4 rev. 2).
 *
 * Sejarah chrome aplikasi:
 * 1. top bar 52 px (dihapus, LOCAL-53944F),
 * 2. rail vertikal kanan 36 px (LOCAL-8A470B),
 * 3. title bar 36 px terpisah di atas shell (LOCAL-C7E1A4),
 * 4. **tab bar sebagai title bar kustom** (revisi ini): tidak ada bar tambahan,
 *    tombol Chat/Focus/kontrol jendela hidup di ujung kanan strip tab.
 *
 * Kenapa perlu bus ini?
 * `App.tsx` (70,8 KB) hanya merender SATU komponen chrome, yaitu
 * `<RightRail chatOpen onToggleChat projectName workspace />` yang merupakan
 * flex sibling terakhir baris shell. Di revisi ini komponen itu tidak lagi
 * menggambar bar sendiri (ia menjadi *host* tanpa DOM). Tombolnya dirender oleh
 * `TabBarChrome` di dalam strip tab - jauh di subtree lain - sehingga state
 * (chatOpen, focusMode, projectName) harus mengalir dari host ke tombol, dan
 * perintah (toggle chat/layout) mengalir balik dari tombol ke host.
 *
 * Kenapa listener set modul, bukan `window.dispatchEvent`?
 * Semua pemakai berada di bundle yang sama, dan listener set bisa diuji di
 * lingkungan Node (vitest) tanpa DOM. Selain itu, satu efek di `TabStrip` tidak
 * bisa "lupa berhenti mendengarkan" seperti pada event bus global.
 */

import { APP_NAME } from "@/lib/window-title";

/** Perintah dari tombol chrome ke pemilik state di shell. */
export type ChromeCommand =
  | { type: "toggle-chat" }
  | { type: "toggle-layout" };

/** Snapshot yang dibutuhkan tombol chrome. */
export interface ChromeState {
  chatOpen: boolean;
  focusMode: boolean;
  /** Nama project aktif (null bila belum ada project). */
  projectName: string | null;
  /** Workspace project, dipakai untuk tooltip path. */
  workspacePath: string | null;
  /** Judul pendek: nama project atau nama aplikasi. */
  title: string;
}

export const EMPTY_CHROME_STATE: ChromeState = {
  chatOpen: false,
  focusMode: false,
  projectName: null,
  workspacePath: null,
  title: APP_NAME,
};

let snapshot: ChromeState = EMPTY_CHROME_STATE;

type StateListener = (state: ChromeState) => void;
type CommandListener = (command: ChromeCommand) => void;

const stateListeners = new Set<StateListener>();
const commandListeners = new Set<CommandListener>();

/** Perbandingan dangkal; dipakai untuk tidak memicu render saat nilai sama. */
export function chromeStateEqual(a: ChromeState, b: ChromeState): boolean {
  return a.chatOpen === b.chatOpen &&
    a.focusMode === b.focusMode &&
    a.projectName === b.projectName &&
    a.workspacePath === b.workspacePath &&
    a.title === b.title;
}

/**
 * Snapshot terakhir.
 *
 * Dibaca juga sebagai nilai awal hook, sehingga tombol chrome yang ter-mount
 * lebih dulu (strip tab) tidak berkedip ke default saat host menyusul.
 */
export function readChromeState(): ChromeState {
  return snapshot;
}

/** Simpan snapshot baru dan beri tahu pelanggan. Idempoten bila tidak berubah. */
export function publishChromeState(next: ChromeState): ChromeState {
  if (chromeStateEqual(snapshot, next)) return snapshot;
  snapshot = next;
  for (const listener of [...stateListeners]) {
    try {
      listener(snapshot);
    } catch (error) {
      console.error(error);
    }
  }
  return snapshot;
}

export function subscribeChromeState(listener: StateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/** Kirim perintah ke host chrome (satu-satunya pemilik state shell). */
export function requestChromeCommand(command: ChromeCommand): void {
  for (const listener of [...commandListeners]) {
    try {
      listener(command);
    } catch (error) {
      console.error(error);
    }
  }
}

export function subscribeChromeCommand(listener: CommandListener): () => void {
  commandListeners.add(listener);
  return () => {
    commandListeners.delete(listener);
  };
}

/** Reset total; hanya untuk test. */
export function resetChromeBus(): void {
  snapshot = EMPTY_CHROME_STATE;
  stateListeners.clear();
  commandListeners.clear();
}
