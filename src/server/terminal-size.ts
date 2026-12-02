/**
 * Helper ukuran/shell terminal — modul murni (tanpa FFI) supaya bisa diimpor
 * oleh test dan oleh registry sesi tanpa menarik `@sigma/pty-ffi`.
 *
 * `terminal.ts` me-re-export fungsi di sini agar import lama tetap valid.
 */
import type { TerminalShell } from "../config/schema.ts";

export interface TerminalSize {
  cols: number;
  rows: number;
}

export const MIN_TERMINAL_COLS = 2;
export const MAX_TERMINAL_COLS = 500;
export const MIN_TERMINAL_ROWS = 1;
export const MAX_TERMINAL_ROWS = 200;
export const DEFAULT_TERMINAL_SIZE: TerminalSize = { cols: 80, rows: 24 };

export function clampTerminalSize(cols: number, rows: number): TerminalSize {
  const nextCols = Number.isFinite(cols) && cols > 0
    ? Math.floor(cols)
    : DEFAULT_TERMINAL_SIZE.cols;
  const nextRows = Number.isFinite(rows) && rows > 0
    ? Math.floor(rows)
    : DEFAULT_TERMINAL_SIZE.rows;
  return {
    cols: Math.min(Math.max(nextCols, MIN_TERMINAL_COLS), MAX_TERMINAL_COLS),
    rows: Math.min(Math.max(nextRows, MIN_TERMINAL_ROWS), MAX_TERMINAL_ROWS),
  };
}

export function parseTerminalSize(url: string): TerminalSize {
  try {
    const parsed = new URL(url);
    return clampTerminalSize(
      Number(parsed.searchParams.get("cols")),
      Number(parsed.searchParams.get("rows")),
    );
  } catch {
    return { ...DEFAULT_TERMINAL_SIZE };
  }
}

export function parseTerminalShell(url: string): TerminalShell | null {
  try {
    const value = new URL(url).searchParams.get("shell");
    if (value === "zsh" || value === "bash") return value;
  } catch {
    // ignore malformed URL
  }
  return null;
}

/** `replay=0` mematikan pengiriman scrollback saat attach (reconnect). */
export function parseTerminalReplay(url: string): boolean {
  try {
    return new URL(url).searchParams.get("replay") !== "0";
  } catch {
    return true;
  }
}

/** Id sesi yang diminta klien (`?session=`), string kosong bila tidak ada. */
export function parseTerminalSessionId(url: string): string {
  try {
    return new URL(url).searchParams.get("session")?.trim() ?? "";
  } catch {
    return "";
  }
}
