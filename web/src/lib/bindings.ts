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
  chooseDirectory?: () => Promise<string | null>;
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

export function canPickDirectory(): boolean {
  return typeof getBindings()?.chooseDirectory === "function";
}

export async function chooseWorkspaceDirectory(): Promise<string | null> {
  const bindings = getBindings();
  if (!bindings?.chooseDirectory) return null;
  try {
    const result = await bindings.chooseDirectory();
    return typeof result === "string" && result.length > 0 ? result : null;
  } catch {
    return null;
  }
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
