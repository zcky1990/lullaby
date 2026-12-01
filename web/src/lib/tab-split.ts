/**
 * Lebar pane split (editor group kanan) — preferensi UI lokal, sama seperti
 * lebar panel kiri (`rnd.panelWidth:v1`) dan zoom.
 *
 * Disimpan di `localStorage` per mesin; tidak ikut export/import config.
 */

export const SPLIT_WIDTH_KEY = "rnd.splitWidth:v1";
export const SPLIT_MIN_WIDTH = 280;
export const SPLIT_MAX_WIDTH = 960;
export const SPLIT_DEFAULT_WIDTH = 480;

/** Pane split tidak boleh memakan lebih dari 60% lebar yang tersedia. */
export const SPLIT_MAX_RATIO = 0.6;

/**
 * Batasi lebar pane split. `available` adalah lebar area konten; dipakai agar
 * pane kiri tidak pernah hilang di layar sempit (mis. saat chat terbuka).
 *
 * `available` yang tidak terdefinisi/`Infinity` berarti "tanpa batas area" —
 * batas atas jatuh ke `SPLIT_MAX_WIDTH`.
 */
export function clampSplitWidth(value: number, available = Number.POSITIVE_INFINITY): number {
  const ratioCap = Number.isFinite(available) && available > 0
    ? available * SPLIT_MAX_RATIO
    : SPLIT_MAX_WIDTH;
  const upper = Math.max(SPLIT_MIN_WIDTH, Math.min(SPLIT_MAX_WIDTH, Math.round(ratioCap)));
  const raw = Number.isFinite(value) ? Math.round(value) : SPLIT_DEFAULT_WIDTH;
  return Math.max(SPLIT_MIN_WIDTH, Math.min(upper, raw));
}

/**
 * Lebar hasil "reset" (double-click grip / `Enter`): setengah area konten,
 * seperti VS Code saat grip pembagi di-double-click.
 */
export function resetSplitWidth(available = Number.POSITIVE_INFINITY): number {
  if (!Number.isFinite(available) || available <= 0) return SPLIT_DEFAULT_WIDTH;
  return clampSplitWidth(available / 2, available);
}

export function readSplitWidth(): number {
  try {
    const raw = localStorage.getItem(SPLIT_WIDTH_KEY);
    if (raw === null) return SPLIT_DEFAULT_WIDTH;
    const value = Number(raw);
    return Number.isFinite(value) ? clampSplitWidth(value) : SPLIT_DEFAULT_WIDTH;
  } catch {
    return SPLIT_DEFAULT_WIDTH;
  }
}

export function persistSplitWidth(width: number): void {
  try {
    localStorage.setItem(SPLIT_WIDTH_KEY, String(clampSplitWidth(width)));
  } catch {
    // ignore storage errors
  }
}
