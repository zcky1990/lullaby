/**
 * Kebijakan title bar jendela desktop (pure, tanpa `Deno.BrowserWindow`).
 *
 * Satu-satunya keputusan yang diambil di sini: **bagaimana** frame OS
 * diperlakukan supaya aplikasi punya **satu** baris judul saja - strip tab
 * (35 px) yang juga memegang tombol Chat & Focus Mode.
 *
 * Dua opsi Deno yang relevan (creation-only, lihat
 * <https://docs.deno.com/runtime/desktop/windows/>):
 *
 * | Opsi | Efek |
 * | ---- | ---- |
 * | `frameless: true` | title bar OS dihapus total; kontrol window harus dirender webview |
 * | `transparentTitlebar: true` | title bar OS menyatu dengan konten; tombol window native (traffic light macOS) tetap ada |
 *
 * Yang dipakai per platform:
 *
 * - **Windows/Linux**: `frameless` - frame OS + bar HTML = dua baris judul.
 * - **macOS**: `transparentTitlebar` (frame tetap) - `frameless` di macOS
 *   menghapus traffic light, dan window tanpa traffic light terasa asing di
 *   macOS. Title bar transparan menyatukan bar judul OS dengan strip tab, jadi
 *   tetap satu baris sambil mempertahankan close/minimize/zoom native.
 * - `LULLABY_FRAMED_WINDOW=1`: frame OS penuh (escape hatch, mis. resize tepi
 *   tidak jalan pada backend tertentu).
 * - `LULLABY_FRAMELESS_WINDOW=1`: paksa `frameless` di semua platform (mis.
 *   bila `transparentTitlebar` pada build macOS masih menyisakan bar judul).
 *
 * Berkas ini murni supaya bisa diuji tanpa desktop runtime; pemakaiannya di
 * `src/desktop/window.ts`.
 */

/** Gaya chrome yang dilaporkan ke webview (`windowCapabilities().titlebar`). */
export type TitlebarStyle =
  /** Tanpa frame OS; webview merender minimize/close sendiri. */
  | "frameless"
  /** Title bar OS transparan (macOS): traffic light native menimpa konten. */
  | "overlay"
  /** Frame OS penuh: judul + tombol window semuanya milik OS. */
  | "native";

export interface WindowChrome {
  style: TitlebarStyle;
  /** Dikirim ke `new Deno.BrowserWindow({ frameless })`. */
  frameless: boolean;
  /** Dikirim ke `new Deno.BrowserWindow({ transparentTitlebar })`. */
  transparentTitlebar: boolean;
}

export interface WindowChromeOptions {
  /** `Deno.build.os` (`darwin` / `windows` / `linux`). */
  os: string;
  /** `LULLABY_FRAMED_WINDOW` aktif: kembali ke frame OS penuh. */
  forceFramed?: boolean;
  /** `LULLABY_FRAMELESS_WINDOW` aktif: paksa frameless di semua platform. */
  forceFrameless?: boolean;
}

const TITLEBAR_STYLES: readonly TitlebarStyle[] = ["frameless", "overlay", "native"];

/**
 * Nilai env dianggap "aktif" bila `1`/`true`/`yes` (case-insensitive).
 *
 * Dipakai dua escape hatch di atas; nilai aneh (`0`, string kosong, env tidak
 * ada) berarti "tidak aktif" supaya default platform yang menang.
 */
export function envFlagEnabled(value: string | null | undefined): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function isTitlebarStyle(value: unknown): value is TitlebarStyle {
  return typeof value === "string" && (TITLEBAR_STYLES as readonly string[]).includes(value);
}

/**
 * Pilih gaya title bar. Escape hatch menang atas default platform.
 *
 * `transparentTitlebar` hanya dikirim pada gaya `overlay`; pada `frameless`
 * opsi itu tidak ada gunanya (title bar OS sudah tidak ada) dan dokumentasi
 * menyebutnya creation-only, jadi tidak boleh "diubah" setelah konstruksi.
 */
export function resolveWindowChrome(options: WindowChromeOptions): WindowChrome {
  if (options.forceFramed) {
    return { style: "native", frameless: false, transparentTitlebar: false };
  }
  if (options.forceFrameless) {
    return { style: "frameless", frameless: true, transparentTitlebar: false };
  }
  if (options.os === "darwin") {
    return { style: "overlay", frameless: false, transparentTitlebar: true };
  }
  return { style: "frameless", frameless: true, transparentTitlebar: false };
}
