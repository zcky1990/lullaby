/**
 * Klien tipis untuk binding Deno (`win.bind(...)` di `src/desktop/window.ts`).
 *
 * Semua fungsi di sini **tidak pernah melempar** dan mengembalikan nilai netral
 * bila binding tidak ada (browser biasa) atau gagal. Itu penting karena shell
 * harus tetap bisa dirender tanpa desktop runtime (`deno task start`).
 */
interface AppBindings {
  appInfo?: () => Promise<{
    name: string;
    version: string;
    dataDir: string;
    platform?: string;
  }>;
  /**
   * Pemilih folder native. `title` menyebut apa yang dipilih (mis. "folder
   * worktree API"), `defaultPath` menentukan folder tempat dialog dibuka —
   * diabaikan Deno bila folder itu tidak ada.
   */
  chooseDirectory?: (title?: string, defaultPath?: string) => Promise<string | null>;
  checkDirectory?: (path: string) => Promise<boolean>;
  /** Mirror `document.title` ke judul window native (desktop saja). */
  setWindowTitle?: (title: string) => Promise<boolean>;
  /** Kontrol jendela kustom untuk window `frameless` (close/minimize/maximize). */
  windowControl?: (
    action:
      | string
      | { action: string; width?: number; height?: number; x?: number; y?: number },
  ) => Promise<boolean>;
  /**
   * Gaya title bar + kemampuan window aktual. Dipakai untuk memilih chrome mana
   * yang dirender (`frameless` = tombol window milik webview, `overlay` =
   * traffic light macOS, `native` = semuanya milik OS).
   */
  windowCapabilities?: () => Promise<{
    titlebar?: string;
    frameless?: boolean;
    overlay?: boolean;
    minimize?: boolean;
    maximize?: boolean;
    close?: boolean;
  }>;
  /** Pindahkan window tanpa title bar OS (pengganti drag title bar). */
  windowDrag?: (payload: {
    phase: "start" | "move" | "end";
    screenX?: number;
    screenY?: number;
  }) => Promise<boolean>;
  /**
   * BG-9: aksi dari popover panel sesi (daftar sesi di bawah ikon tray).
   * Binding ini milik **window panel** (didaftarkan ulang di
   * `src/desktop/tray-panel.ts`), jadi tidak ada di window utama.
   */
  panelAction?: (action: string) => Promise<boolean>;
}

export function getBindings(): AppBindings | undefined {
  return (globalThis as unknown as { bindings?: AppBindings }).bindings;
}

export async function getAppPlatform(): Promise<string | null> {
  const bindings = getBindings();
  if (!bindings?.appInfo) return null;
  try {
    const info = await bindings.appInfo();
    return typeof info.platform === "string" ? info.platform : null;
  } catch {
    return null;
  }
}

/** `true` bila runtime menyediakan dialog folder native (desktop). */
export function canPickDirectory(): boolean {
  return typeof getBindings()?.chooseDirectory === "function";
}

/**
 * Buka dialog folder native dan kembalikan path absolut yang dipilih.
 *
 * `title` + `defaultPath` diteruskan ke Deno (`src/desktop/dialogs.ts`) yang
 * menormalkan keduanya; `defaultPath` hanya membuka dialog di folder itu bila
 * foldernya (atau parent-nya) memang ada. Mengembalikan `null` bila dibatalkan
 * atau runtime tidak mendukung.
 */
export async function chooseDirectory(
  title?: string,
  defaultPath?: string,
): Promise<string | null> {
  const bindings = getBindings();
  if (!bindings?.chooseDirectory) return null;
  try {
    const result = await bindings.chooseDirectory(title, defaultPath);
    return typeof result === "string" && result.length > 0 ? result : null;
  } catch {
    return null;
  }
}

/** Pemilih folder untuk workspace project (judul default Deno). */
export async function chooseWorkspaceDirectory(): Promise<string | null> {
  return await chooseDirectory();
}

/**
 * Judul window native mengikuti judul project (LOCAL-C7E1A4).
 *
 * `document.title` sudah dipakai sebagai sumber utama; binding ini menutup
 * kasus webview yang tidak meneruskan perubahan judul dokumen ke window
 * (`src/desktop/window.ts` -> `win.bind("setWindowTitle", ...)`).
 *
 * Selalu `Promise<boolean>` dan **tidak pernah melempar**: di browser biasa
 * binding tidak ada (return `false`), dan implementasi native boleh menolak
 * tanpa mengganggu render.
 */
export async function syncWindowTitle(title: string): Promise<boolean> {
  const bindings = getBindings();
  if (!bindings?.setWindowTitle) return false;
  const next = typeof title === "string" ? title.trim() : "";
  if (next.length === 0) return false;
  try {
    return (await bindings.setWindowTitle(next)) === true;
  } catch {
    return false;
  }
}

/** BG-9: aksi yang dipahami binding `panelAction` di window popover panel. */
export type PanelAction = "cancel" | "quit" | "close";

/** `true` bila panel sesi dirender di dalam popover desktop (binding ada). */
export function hasPanelBindings(): boolean {
  return typeof getBindings()?.panelAction === "function";
}

/**
 * BG-9: kirim aksi dari panel sesi ke proses desktop (`Cancel`, `Quit`,
 * `Close`). Dipakai lebih dulu daripada HTTP karena binding tidak butuh cookie
 * sesi; `false` = binding tidak ada (browser biasa) → pemanggil pakai HTTP.
 */
export async function callPanelAction(action: PanelAction): Promise<boolean> {
  const bindings = getBindings();
  if (!bindings?.panelAction) return false;
  try {
    return (await bindings.panelAction(action)) === true;
  } catch {
    return false;
  }
}
