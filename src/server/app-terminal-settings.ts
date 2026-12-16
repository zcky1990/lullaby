/**
 * Sakelar "terminal milik aplikasi" (tanpa project).
 *
 * Dipisah dari `terminal.ts` supaya modul ini bisa diuji tanpa memuat
 * `@sigma/pty-ffi` (PTY asli). Default mati: sesi terminal aplikasi baru
 * diizinkan setelah pengguna menyalakannya di Global Settings → Terminal
 * (`GET/PUT /api/settings/app-terminal`).
 */
import { getAppSetting, setAppSetting } from "../db/db.ts";

export const APP_TERMINAL_ENABLED_KEY = "app_terminal_enabled";

export async function readAppTerminalEnabled(): Promise<boolean> {
  return (await getAppSetting(APP_TERMINAL_ENABLED_KEY)) === "1";
}

export async function writeAppTerminalEnabled(enabled: boolean): Promise<void> {
  await setAppSetting(APP_TERMINAL_ENABLED_KEY, enabled ? "1" : "0");
}
