import { getBindings } from "@/lib/bindings";

/**
 * Kontrol jendela kustom untuk window `frameless` (LOCAL-C7E1A4 rev. 2).
 *
 * Dengan `frameless: true`, title bar OS hilang, jadi tombol window harus
 * dirender webview. Sisi Deno mengekspos dua binding (`src/desktop/window.ts`):
 *
 * - `windowCapabilities()` - apa yang benar-benar didukung runtime,
 * - `windowControl(action)` - `close` / `minimize` / `maximize`.
 *
 * Dokumentasi resmi (<https://docs.deno.com/runtime/desktop/windows/>) hanya
 * memuat `close()`. `minimize()`/`maximize()` **tidak** terdaftar, sehingga
 * tombolnya tidak boleh diasumsikan ada: kapabilitas diprobe lebih dulu dan
 * tombol yang tidak didukung tidak dirender. Ini lebih baik daripada tombol yang
 * diklik tetapi tidak melakukan apa pun.
 */

export type WindowAction = "close" | "minimize" | "maximize";

export interface WindowCapabilities {
  /** Jendela dibuat tanpa frame native (title bar OS tidak ada). */
  frameless: boolean;
  minimize: boolean;
  maximize: boolean;
  close: boolean;
}

export const NO_WINDOW_CAPABILITIES: WindowCapabilities = {
  frameless: false,
  minimize: false,
  maximize: false,
  close: false,
};

let cached: WindowCapabilities | null = null;
let inflight: Promise<WindowCapabilities> | null = null;

/** Normalisasi payload binding (bisa datang sebagai boolean/undefined). */
export function normalizeCapabilities(value: unknown): WindowCapabilities {
  if (!value || typeof value !== "object") return NO_WINDOW_CAPABILITIES;
  const record = value as Record<string, unknown>;
  return {
    frameless: record.frameless === true,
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

/** Lupakan hasil probe; hanya untuk test. */
export function resetWindowCapabilities(): void {
  cached = null;
  inflight = null;
}
