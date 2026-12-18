/**
 * Zoom UI shell (skala seluruh webview).
 *
 * Sebelum NEXT-13, modul ini memasang listener `keydown` sendiri. Sekarang
 * pintasannya (`Cmd/Ctrl+=`, `Cmd/Ctrl+-`, `Cmd/Ctrl+0`) terdaftar di
 * `lib/keybindings.ts` dan handler-nya (`lib/command-actions.ts`) memanggil
 * `zoomIn()` / `zoomOut()` / `zoomReset()`. `initZoom()` hanya menerapkan nilai
 * tersimpan sebelum React mount.
 */

const STORAGE_KEY = "rnd.zoom:v1";
const MIN = 0.7;
const MAX = 1.8;
const STEP = 0.1;

let current = 1;

function clamp(value: number): number {
  return Math.min(MAX, Math.max(MIN, Math.round(value * 100) / 100));
}

function apply(value: number): number {
  current = clamp(value);
  try {
    document.documentElement.style.zoom = String(current);
  } catch {
    // environment tanpa DOM (test)
  }
  try {
    localStorage.setItem(STORAGE_KEY, String(current));
  } catch {
    // ignore storage errors
  }
  return current;
}

export function readZoom(): number {
  return current;
}

export function readStoredZoom(): number {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(value) && value >= MIN && value <= MAX) return value;
  } catch {
    // ignore storage errors
  }
  return 1;
}

/** Terapkan zoom tersimpan (dipanggil `main.tsx` sebelum React mount). */
export function initZoom(): number {
  return apply(readStoredZoom());
}

export function zoomIn(): number {
  return apply(current + STEP);
}

export function zoomOut(): number {
  return apply(current - STEP);
}

export function zoomReset(): number {
  return apply(1);
}
