/**
 * BG-11 (fix "tray tidak muncul"): penerapan menu tray yang tidak pernah
 * menjatuhkan tray.
 *
 * `createTray()` di `src/desktop/window.ts` membungkus seluruh proses pembuatan
 * tray dalam satu `try/catch` yang mengembalikan `null`. Artinya **satu** bentuk
 * menu yang ditolak backend (`setMenu()` melempar — mis. karena submenu) sudah
 * cukup untuk membuat ikon tray tidak pernah muncul sama sekali, tanpa pesan
 * yang jelas.
 *
 * BG-11 menambahkan submenu **Workflows** yang selalu ada di menu tray (bahkan
 * saat daftar workflow masih kosong), jadi jalur ini jadi terpakai setiap start.
 * Modul ini menerapkan menu lewat tangga fallback:
 *
 * 1. menu lengkap (apa adanya dari `trayMenuItems()`),
 * 2. menu tanpa submenu **Workflows** (submenu daftar chat tetap),
 * 3. menu inti saja (`show` / `sessions` / `cancel` / `quit`, tanpa submenu),
 * 4. menyerah (`"unavailable"`).
 *
 * Tidak pernah melempar, jadi tray tetap hidup dengan menu yang lebih sederhana
 * dan penyebabnya tercatat sekali di log (bukan tiap refresh 5 detik).
 *
 * Modul **murni** (tanpa API window native) supaya bisa di-import dari
 * `src/desktop/window.ts` (graf `deno check --desktop`) dan diuji lewat
 * `deno test` tanpa `--desktop`.
 */
import { TRAY_WORKFLOW_SUBMENU_LABEL } from "./tray-workflow-menu.ts";

/** Bagian `Deno.Tray` yang dipakai di sini: hanya `setMenu`. */
export type TrayMenuApplier = { setMenu?: (items: unknown[]) => void } | null | undefined;

/** Hasil penerapan menu terakhir. */
export type TrayMenuApplyResult = "full" | "without-workflows" | "minimal" | "unavailable";

/** Item inti yang selalu diselamatkan di fallback terakhir. */
const CORE_TRAY_MENU_IDS: readonly string[] = ["show", "sessions", "cancel", "quit"];

/** Menu inti minimal bila tidak satu pun item inti bisa dikenali. */
const FALLBACK_CORE_MENU: readonly unknown[] = [
  { item: { label: "Show window", id: "show", enabled: true } },
  "separator",
  { item: { label: "Quit", id: "quit", enabled: true } },
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

/** `true` = item pemisah (`"separator"` pada `Deno.MenuItem`). */
export function isTraySeparator(value: unknown): boolean {
  return value === "separator";
}

/** `true` = item submenu (`{ submenu: { label, items } }`). */
export function isTraySubmenu(value: unknown): boolean {
  return asRecord(value)?.submenu !== undefined;
}

function submenuLabel(value: unknown): string {
  const submenu = asRecord(asRecord(value)?.submenu);
  return typeof submenu?.label === "string" ? submenu.label : "";
}

function itemId(value: unknown): string | null {
  const item = asRecord(asRecord(value)?.item);
  return typeof item?.id === "string" ? item.id : null;
}

/**
 * Buang pemisah yang menggantung: di awal, di akhir, atau berurutan. Backend
 * menu tidak konsisten menolak `"separator"` di posisi itu.
 */
export function collapseTraySeparators(items: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const value of items) {
    if (isTraySeparator(value)) {
      if (out.length === 0) continue;
      if (isTraySeparator(out[out.length - 1])) continue;
    }
    out.push(value);
  }
  while (out.length > 0 && isTraySeparator(out[out.length - 1])) out.pop();
  return out;
}

/**
 * Menu tanpa submenu **Workflows** (submenu daftar chat per project tetap
 * dipertahankan supaya fitur BG-2 tidak hilang).
 */
export function withoutWorkflowSubmenu(items: readonly unknown[]): unknown[] {
  return collapseTraySeparators(
    items.filter(
      (value) => !(isTraySubmenu(value) && submenuLabel(value) === TRAY_WORKFLOW_SUBMENU_LABEL),
    ),
  );
}

/**
 * Menu inti: hanya item ber-id `show`/`sessions`/`cancel`/`quit` — tanpa
 * submenu, tanpa item chat. Fallback terakhir sebelum tray dibiarkan tanpa menu
 * yang lengkap.
 */
export function minimalTrayMenu(items: readonly unknown[]): unknown[] {
  const core: unknown[] = [];
  for (const value of items) {
    if (isTraySubmenu(value) || isTraySeparator(value)) continue;
    const id = itemId(value);
    if (id && CORE_TRAY_MENU_IDS.includes(id)) core.push(value);
  }
  if (core.length === 0) return [...FALLBACK_CORE_MENU];
  const out: unknown[] = [];
  for (const value of core) {
    if (out.length > 0) out.push("separator");
    out.push(value);
  }
  return out;
}

/** Logger yang bisa ditukar di test (default: `console.warn`). */
export type TrayMenuWarn = (message: string, detail?: Record<string, unknown>) => void;

let lastResult: TrayMenuApplyResult | null = null;

/** Hasil penerapan menu terakhir (dipakai diagnosa + test). */
export function lastTrayMenuApplyResult(): TrayMenuApplyResult | null {
  return lastResult;
}

export function resetTrayMenuApplyForTest(): void {
  lastResult = null;
}

/**
 * Terapkan menu tray dengan tangga fallback. Tidak pernah melempar.
 *
 * `"unavailable"` = tray/`setMenu` tidak ada **atau** semua bentuk menu
 * ditolak backend; pemanggil tetap membiarkan tray hidup (ikon + tooltip).
 */
export function applyTrayMenu(
  tray: TrayMenuApplier,
  items: readonly unknown[],
  warn: TrayMenuWarn = (message, detail) => console.warn(message, detail ?? {}),
): TrayMenuApplyResult {
  const setMenu = tray?.setMenu;
  if (!tray || typeof setMenu !== "function") {
    lastResult = "unavailable";
    return "unavailable";
  }
  const attempts: { result: TrayMenuApplyResult; next: unknown[] }[] = [
    { result: "full", next: [...items] },
    { result: "without-workflows", next: withoutWorkflowSubmenu(items) },
    { result: "minimal", next: minimalTrayMenu(items) },
  ];
  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      setMenu.call(tray, attempt.next);
      if (attempt.result !== "full" && lastResult !== attempt.result) {
        // Sekali saja per bentuk: refresh tray bisa jalan tiap 5 detik.
        warn("menu tray dipasang dengan bentuk cadangan", {
          result: attempt.result,
          reason: lastError instanceof Error ? lastError.message : String(lastError ?? ""),
        });
      }
      lastResult = attempt.result;
      return attempt.result;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastResult !== "unavailable") {
    warn("menu tray ditolak semua bentuk (tray tetap hidup tanpa menu)", {
      error: lastError instanceof Error ? lastError.message : String(lastError),
    });
  }
  lastResult = "unavailable";
  return "unavailable";
}
