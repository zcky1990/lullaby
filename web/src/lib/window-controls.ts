import { getBindings } from "@/lib/bindings";

/**
 * Kontrol jendela kustom untuk dedicated `TitleBar`.
 *
 * Supaya bar judul OS tidak muncul sebagai baris kedua di atas title bar kustom,
 * `src/desktop/window.ts` memilih gaya per platform (`src/desktop/window-chrome.ts`):
 *
 * | Gaya | Platform | Tombol window |
 * | ---- | -------- | ------------- |
 * | `frameless` | Windows/Linux | dirender webview (minimize + close) |
 * | `overlay` | macOS (`transparentTitlebar`) | traffic light native |
 * | `native` | `LULLABY_FRAMED_WINDOW=1` | milik OS sepenuhnya |
 *
 * Sisi Deno mengekspos dua binding:
 *
 * - `windowCapabilities()` - gaya title bar + aksi yang benar-benar didukung,
 * - `windowControl(action)` - `close` / `minimize` / `maximize`.
 *
 * `maximize()` tidak ada di docs Deno; double-click mengirim `screen.avail*`
 * dan backend memakai `setSize`/`setPosition`. `close` memakai hide+exit
 * (hindari segfault programmatic `win.close()`).
 */

export type WindowAction = "close" | "minimize" | "maximize";

/** Gaya title bar (cermin `TitlebarStyle` di `src/desktop/window-chrome.ts`). */
export type TitlebarStyle = "frameless" | "overlay" | "native";

export interface WindowCapabilities {
  /** Chrome mana yang harus dirender. */
  titlebar: TitlebarStyle;
  /** Jendela dibuat tanpa frame native (title bar OS tidak ada). */
  frameless: boolean;
  /** Title bar OS transparan (macOS): traffic light native sudah menimpa konten. */
  overlay: boolean;
  minimize: boolean;
  maximize: boolean;
  close: boolean;
}

export const NO_WINDOW_CAPABILITIES: WindowCapabilities = {
  titlebar: "native",
  frameless: false,
  overlay: false,
  minimize: false,
  maximize: false,
  close: false,
};

const TITLEBAR_STYLES: readonly TitlebarStyle[] = ["frameless", "overlay", "native"];

let cached: WindowCapabilities | null = null;
let inflight: Promise<WindowCapabilities> | null = null;

function readTitlebar(value: unknown, frameless: boolean, overlay: boolean): TitlebarStyle {
  if (typeof value === "string" && (TITLEBAR_STYLES as readonly string[]).includes(value)) {
    return value as TitlebarStyle;
  }
  if (frameless) return "frameless";
  if (overlay) return "overlay";
  return "native";
}

/** Normalisasi payload binding (bisa datang sebagai boolean/undefined). */
export function normalizeCapabilities(value: unknown): WindowCapabilities {
  if (!value || typeof value !== "object") return NO_WINDOW_CAPABILITIES;
  const record = value as Record<string, unknown>;
  const frameless = record.frameless === true;
  const overlay = record.overlay === true;
  return {
    titlebar: readTitlebar(record.titlebar, frameless, overlay),
    frameless,
    overlay,
    minimize: record.minimize === true,
    maximize: record.maximize === true,
    close: record.close === true,
  };
}

/**
 * Probe kapabilitas sekali per sesi halaman.
 *
 * Di browser biasa (tanpa `bindings`) hasilnya `NO_WINDOW_CAPABILITIES`, jadi
 * tidak ada tombol window yang dirender dan shell tetap bersih.
 */
export function readWindowCapabilities(): Promise<WindowCapabilities> {
  if (cached) return Promise.resolve(cached);
  const probe = getBindings()?.windowCapabilities;
  if (typeof probe !== "function") return Promise.resolve(NO_WINDOW_CAPABILITIES);
  if (!inflight) {
    inflight = (async () => {
      try {
        cached = normalizeCapabilities(await probe());
      } catch {
        cached = NO_WINDOW_CAPABILITIES;
      } finally {
        inflight = null;
      }
      return cached ?? NO_WINDOW_CAPABILITIES;
    })();
  }
  return inflight;
}

/** Jalankan aksi window; `false` bila runtime tidak mendukung. Tidak pernah melempar. */
export async function runWindowAction(action: WindowAction): Promise<boolean> {
  const control = getBindings()?.windowControl;
  if (typeof control !== "function") return false;
  try {
    return (await control(action)) === true;
  } catch {
    return false;
  }
}

/**
 * Toggle maximize/restore. Mengirim `screen.avail*` supaya backend bisa
 * `setSize` tanpa API `maximize()` native.
 */
export async function toggleMaximizeWindow(): Promise<boolean> {
  const control = getBindings()?.windowControl;
  if (typeof control !== "function") return false;
  try {
    const screenObj = globalThis.screen;
    return (await control({
      action: "maximize",
      width: screenObj?.availWidth,
      height: screenObj?.availHeight,
      x: typeof screenObj?.availLeft === "number" ? screenObj.availLeft : 0,
      y: typeof screenObj?.availTop === "number" ? screenObj.availTop : 0,
    })) === true;
  } catch {
    return false;
  }
}

/** Lupakan hasil probe; hanya untuk test. */
export function resetWindowCapabilities(): void {
  cached = null;
  inflight = null;
}
