import { useSyncExternalStore } from "react";

/**
 * NEXT-13 (LOCAL-F7E518) — status buka/tutup Command Palette.
 *
 * Store eksternal (pola sama dengan `lib/problems.ts`) supaya pintasan
 * `Cmd/Ctrl+Shift+P` bisa membuka palette tanpa meneruskan state lewat
 * `App.tsx` (±78 KB, tidak bisa ditulis ulang utuh lewat tool).
 */

let open = false;
const listeners = new Set<() => void>();

export function isCommandPaletteOpen(): boolean {
  return open;
}

export function subscribeCommandPalette(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setCommandPaletteOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

export function openCommandPalette(): void {
  setCommandPaletteOpen(true);
}

export function closeCommandPalette(): void {
  setCommandPaletteOpen(false);
}

export function toggleCommandPalette(): void {
  setCommandPaletteOpen(!open);
}

export function useCommandPaletteOpen(): boolean {
  return useSyncExternalStore(
    subscribeCommandPalette,
    isCommandPaletteOpen,
    isCommandPaletteOpen,
  );
}
