import { useSyncExternalStore } from "react";

/**
 * NEXT-13 (LOCAL-F7E518) — status dialog Reports.
 *
 * Sebelumnya state ini lokal di `StatusBar`, jadi aksi palette "buka Reports"
 * tidak bisa membukanya. Sekarang store kecil ini dipakai status bar + command
 * palette (pola sama dengan `lib/problems.ts`).
 */

let open = false;
const listeners = new Set<() => void>();

export function isReportsDialogOpen(): boolean {
  return open;
}

export function subscribeReportsDialog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setReportsDialogOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

export function openReportsDialog(): void {
  setReportsDialogOpen(true);
}

export function closeReportsDialog(): void {
  setReportsDialogOpen(false);
}

export function useReportsDialogOpen(): boolean {
  return useSyncExternalStore(
    subscribeReportsDialog,
    isReportsDialogOpen,
    isReportsDialogOpen,
  );
}
