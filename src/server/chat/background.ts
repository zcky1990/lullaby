/**
 * Kebijakan "tutup aplikasi sementara run chat masih berjalan" (REL-3).
 *
 * Kenapa ada modul sendiri: kebijakan ini dibaca oleh proses desktop
 * (`src/desktop/window.ts`) yang **tidak boleh** menyentuh SQLite. Jadi
 * nilainya di-cache di sini: `bootstrap()` membacanya sekali dari
 * `app_settings['chat_keep_running_on_close']` + `app_settings['chat_background_mode']`,
 * dan `window.ts` cukup memanggil `shouldKeepProcessAlive()` / `chatBackgroundMode()`.
 *
 * Override lewat env (`LULLABY_KEEP_RUNNING_ON_CLOSE=0`) selalu menang, supaya
 * perilaku ini bisa dimatikan tanpa membuka aplikasi (mis. saat debugging atau
 * menjalankan app headless di CI).
 *
 * Mode (BG-2):
 * - `off`        — menutup window = keluar (run ikut mati).
 * - `park`       — perilaku REL-3: window di-minimize/hide, proses hidup.
 * - `background` — window disembunyikan ke tray (kalau tray tersedia), proses
 *                  hidup lewat listener `Deno.serve` + tray + keepalive timer.
 */

import { activeRunCount, cancelAllActiveRuns } from "./state.ts";

export const KEEP_RUNNING_ON_CLOSE_KEY = "chat_keep_running_on_close";
export const KEEP_RUNNING_ON_CLOSE_ENV = "LULLABY_KEEP_RUNNING_ON_CLOSE";
export const CHAT_BACKGROUND_MODE_KEY = "chat_background_mode";

const TRUE_WORDS = new Set(["1", "true", "on", "yes", "enabled", "enable"]);
const FALSE_WORDS = new Set(["0", "false", "off", "no", "disabled", "disable"]);

/** Bagaimana window diperlakukan saat ditutup sementara run chat masih jalan. */
export type ChatBackgroundMode = "off" | "park" | "background";

let enabled = true;
let mode: ChatBackgroundMode | null = null;
/** true = window sedang tidak terlihat (di-minimize/di-hide ke tray). */
let windowHidden = false;

/** Parse nilai setting; default `true` (fitur ini yang diminta pengguna). */
export function parseKeepRunningOnClose(raw: string | null | undefined): boolean {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) return true;
  if (FALSE_WORDS.has(value)) return false;
  if (TRUE_WORDS.has(value)) return true;
  return true;
}

export function setKeepRunningOnClose(value: boolean): void {
  enabled = value;
}

/**
 * Parse `chat_background_mode`. `null` = tidak di-set (mode diturunkan dari
 * `keepRunningOnClose`: aktif → `park`, mati → `off`).
 */
export function parseChatBackgroundMode(
  raw: string | null | undefined,
): ChatBackgroundMode | null {
  const value = raw?.trim().toLowerCase() ?? "";
  if (value === "off" || value === "park" || value === "background") return value;
  return null;
}

export function setChatBackgroundMode(value: ChatBackgroundMode | null): void {
  mode = value;
}

/** Override env; `null` = tidak di-set (pakai nilai dari setting). */
function envOverride(): boolean | null {
  try {
    const raw = Deno.env.get(KEEP_RUNNING_ON_CLOSE_ENV)?.trim().toLowerCase() ?? "";
    if (!raw) return null;
    if (FALSE_WORDS.has(raw)) return false;
    if (TRUE_WORDS.has(raw)) return true;
    return null;
  } catch {
    return null;
  }
}

export function keepRunningOnCloseEnabled(): boolean {
  const override = envOverride();
  return override === null ? enabled : override;
}

/**
 * Mode efektif. `keepRunningOnClose === false` (atau env `=0`) selalu berarti
 * `off`: sakelar lama itu tetap berlaku sebagai master switch.
 */
export function chatBackgroundMode(): ChatBackgroundMode {
  if (!keepRunningOnCloseEnabled()) return "off";
  return mode ?? "park";
}

/** Jumlah run chat yang benar-benar masih berjalan. */
export function activeChatRunCount(): number {
  try {
    return activeRunCount();
  } catch {
    return 0;
  }
}

/**
 * true = menutup window tidak boleh mematikan proses, karena ada run yang masih
 * bekerja dan pengguna tidak mematikannya lewat env.
 */
export function shouldKeepProcessAlive(): boolean {
  return chatBackgroundMode() !== "off" && activeChatRunCount() > 0;
}

/**
 * true = window boleh disembunyikan ke tray (mode `background` + ada run).
 * `window.ts` tetap memeriksa ketersediaan tray sebelum menyembunyikan window:
 * tanpa tray, window yang tidak terlihat tidak bisa dipulihkan.
 */
export function shouldBackgroundWindow(): boolean {
  return chatBackgroundMode() === "background" && activeChatRunCount() > 0;
}

/** Batalkan semua run aktif (menu tray "Cancel all runs"). */
export function cancelAllChatRuns(): number {
  try {
    return cancelAllActiveRuns();
  } catch {
    return 0;
  }
}

/**
 * Dilaporkan lapisan desktop saat window di-minimize/di-hide (`parkWindow`,
 * `backgroundWindow`) atau tampil lagi (`showWindow`).
 */
export function setWindowHidden(hidden: boolean): void {
  windowHidden = hidden;
}

export function isWindowHidden(): boolean {
  return windowHidden;
}

/**
 * BG-4: notifikasi akhir run hanya dikirim saat tidak ada yang menonton.
 *
 * Sengaja tidak memakai jumlah subscriber stream: `hide()` tidak memutus webview,
 * jadi stream tetap menempel walaupun pengguna tidak melihat layarnya.
 */
export function shouldNotifyRunEnd(): boolean {
  return chatBackgroundMode() !== "off" && windowHidden;
}

/**
 * BG-4: di mode `background` tidak ada penonton yang bisa menyetujui Review mode
 * `before`, jadi write selalu diterapkan lalu di-review di akhir
 * (`writeReviewMode: "end"`), supaya run bisa selesai tanpa ditunggui.
 */
export function forceDeferReview(): boolean {
  return chatBackgroundMode() === "background";
}
