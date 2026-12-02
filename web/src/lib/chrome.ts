/**
 * Bus state chrome jendela.
 *
 * Dedicated title bar (`TitleBar`) owns the visible chrome. This bus still
 * publishes shell state for listeners and forwards commands (`toggle-chat`,
 * `toggle-layout`, `toggle-sidebar`, `open-settings`) to the host.
 */

import { APP_NAME } from "@/lib/window-title";

/** Perintah dari tombol chrome ke pemilik state di shell. */
export type ChromeCommand =
  | { type: "toggle-chat" }
  | { type: "toggle-layout" }
  | { type: "toggle-sidebar" }
  | { type: "open-settings" };

/** Snapshot yang dibutuhkan chrome. */
export interface ChromeState {
  chatOpen: boolean;
  focusMode: boolean;
  /** Left aside collapsed (activity bar stays). */
  asideCollapsed: boolean;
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
  asideCollapsed: false,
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
    a.asideCollapsed === b.asideCollapsed &&
    a.projectName === b.projectName &&
    a.workspacePath === b.workspacePath &&
    a.title === b.title;
}

/**
 * Snapshot terakhir.
 *
 * Dibaca juga sebagai nilai awal hook, sehingga pelanggan yang ter-mount
 * lebih dulu tidak berkedip ke default saat host menyusul.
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
