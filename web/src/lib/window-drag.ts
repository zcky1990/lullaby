import { getBindings } from "@/lib/bindings";

/**
 * Memindahkan window `frameless` dari webview (LOCAL-C7E1A4 rev. 2).
 *
 * Window tanpa frame tidak punya title bar OS untuk di-drag, dan CSS
 * `-webkit-app-region: drag` **tidak** terdokumentasi untuk webview Deno
 * (properi itu milik Electron/Chromium PWA). Karena itu drag dikerjakan eksplisit
 * lewat binding `windowDrag` di `src/desktop/window.ts`:
 *
 * - `phase: "start"` - rekam posisi window + posisi kursor (layar),
 * - `phase: "move"` - `setPosition(origin + delta)`,
 * - `phase: "end"` - bersihkan state.
 *
 * Semua fungsi bersifat fire-and-forget: drag tidak boleh memblokir render, dan
 * di browser biasa (tanpa binding) semuanya menjadi no-op.
 */

export type WindowDragPhase = "start" | "move" | "end";

export interface WindowDragPayload {
  phase: WindowDragPhase;
  /** Koordinat kursor dalam ruang layar (`PointerEvent.screenX`). */
  screenX?: number;
  screenY?: number;
}

/** Apakah runtime bisa memindahkan window dari webview. */
export function hasWindowDrag(): boolean {
  return typeof getBindings()?.windowDrag === "function";
}

function send(payload: WindowDragPayload): void {
  const drag = getBindings()?.windowDrag;
  if (typeof drag !== "function") return;
  try {
    void Promise.resolve(drag(payload)).catch(() => {});
  } catch {
    // Binding bisa melempar bila window sudah ditutup di tengah drag.
  }
}

export function startWindowDrag(screenX: number, screenY: number): void {
  send({ phase: "start", screenX, screenY });
}

export function moveWindowDrag(screenX: number, screenY: number): void {
  send({ phase: "move", screenX, screenY });
}

export function endWindowDrag(): void {
  send({ phase: "end" });
}
