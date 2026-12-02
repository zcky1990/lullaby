/**
 * Gestur pointer di area drag title bar / strip tab (LOCAL-C7E1A4 rev. 3).
 *
 * **Kenapa tidak bergantung pada `onDoubleClick` saja.** Area drag memanggil
 * `preventDefault()` pada `pointerdown` (supaya teks tidak ter-select dan window
 * tidak "melekat" ke kursor) lalu langsung mengirim `windowDrag({ phase:
 * "start" })`. Pada webview Deno kombinasi itu membuat event `dblclick` tidak
 * selalu sampai ke React:
 *
 * - compatibility mouse event (`mousedown` → `click` → `dblclick`) bisa ditekan
 *   oleh `preventDefault()` pada `pointerdown`, dan
 * - window yang bergeser di antara dua klik mengacaukan hitungan klik ganda
 *   pada sebagian backend webview.
 *
 * Akibatnya double-click untuk maximize "hilang" walau handler `onDoubleClick`
 * masih terpasang. Karena itu gesture dideteksi sendiri dari dua `pointerdown`
 * berurutan:
 *
 * - jarak waktu ≤ `DOUBLE_PRESS_MS`,
 * - jarak kursor ≤ `DOUBLE_PRESS_PX` memakai **koordinat layar** (`screenX/Y`),
 *   bukan `clientX/Y`: saat window bergeser, koordinat klien ikut berubah
 *   sehingga posisi jari/mouse terlihat "melompat" padahal diam.
 *
 * Modul ini murni (tanpa React/DOM global) supaya bisa diuji langsung dan
 * dipakai bersama oleh `TitleBar` dan `TabStrip` lewat
 * `web/src/hooks/useTitlebarDrag.ts`.
 */

/** Satu sampel `pointerdown` di area drag. */
export interface PressSample {
  /** `PointerEvent.timeStamp` (ms). */
  time: number;
  /** Koordinat kursor pada ruang layar (`screenX`). */
  x: number;
  /** Koordinat kursor pada ruang layar (`screenY`). */
  y: number;
}

/** Batas waktu antara dua klik agar dihitung sebagai klik ganda. */
export const DOUBLE_PRESS_MS = 400;

/** Toleransi pergeseran kursor (px layar) selama klik ganda. */
export const DOUBLE_PRESS_PX = 6;

/**
 * Jarak minimum sebelum drag window benar-benar menggeser jendela.
 *
 * Tanpa ambang ini, klik tunggal yang bergoyang 1 px langsung memindahkan
 * jendela - dan klik kedua dari double-click ikut "bergeser" sehingga terasa
 * seperti maximize tidak jalan.
 */
export const DRAG_START_PX = 3;

/**
 * Elemen yang tetap menerima klik normal walau berada di dalam area drag.
 *
 * Tombol window (minimize/close), tombol Chat/Focus/Settings, dan kontrol lain
 * tidak boleh men-drag jendela. `[data-no-window-drag]` adalah jalan keluar
 * eksplisit untuk elemen baru yang belum tercakup selector ini.
 */
export const NO_DRAG_SELECTOR = [
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "label",
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="separator"]',
  "[data-no-window-drag]",
].join(", ");

/** Jarak dua sampel pointer pada ruang layar. */
export function pressDistance(a: PressSample, b: PressSample): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Apakah `next` adalah klik kedua dari sebuah klik ganda setelah `previous`.
 *
 * `previous` `null`/`undefined` (klik pertama) selalu `false`.
 */
export function isDoublePress(
  previous: PressSample | null | undefined,
  next: PressSample,
  limits: { maxDelayMs?: number; maxDistancePx?: number } = {},
): boolean {
  if (!previous) return false;
  const delay = next.time - previous.time;
  const maxDelayMs = limits.maxDelayMs ?? DOUBLE_PRESS_MS;
  if (!Number.isFinite(delay) || delay < 0 || delay > maxDelayMs) return false;
  return pressDistance(previous, next) <= (limits.maxDistancePx ?? DOUBLE_PRESS_PX);
}

/** Apakah pointer sudah bergerak cukup jauh untuk memulai drag window. */
export function crossesDragThreshold(
  origin: PressSample,
  point: PressSample,
  threshold = DRAG_START_PX,
): boolean {
  return pressDistance(origin, point) > threshold;
}

/**
 * Apakah target pointer adalah kontrol interaktif (tombol/input/tab/...).
 *
 * Menerima `unknown` karena dipanggil dengan `event.target` React yang bisa saja
 * berupa `null` atau node non-elemen (mis. `document`).
 */
export function isInteractiveTarget(target: unknown): boolean {
  const element = target as { closest?: (selector: string) => Element | null } | null | undefined;
  if (!element || typeof element.closest !== "function") return false;
  try {
    return element.closest(NO_DRAG_SELECTOR) !== null;
  } catch {
    return false;
  }
}
