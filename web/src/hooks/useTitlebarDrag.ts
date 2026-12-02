import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  crossesDragThreshold,
  isDoublePress,
  isInteractiveTarget,
  type PressSample,
} from "@/lib/window-gesture";
import { toggleMaximizeWindow } from "@/lib/window-controls";
import { endWindowDrag, hasWindowDrag, moveWindowDrag, startWindowDrag } from "@/lib/window-drag";

/**
 * Gestur area drag title bar: drag window + klik ganda = maximize.
 *
 * Dipakai `TitleBar` (seluruh bar) dan `TabStrip` (`[data-tabbar-drag]`) supaya
 * perilakunya identik dan hanya ada **satu** implementasi.
 *
 * Kenapa bukan `onDoubleClick` React: lihat komentar di
 * `web/src/lib/window-gesture.ts` - `preventDefault()` pada `pointerdown` dan
 * window yang bergeser membuat event `dblclick` tidak bisa diandalkan di webview
 * Deno. Deteksi klik ganda dilakukan dari dua `pointerdown` berurutan.
 *
 * Di browser biasa (tanpa binding `windowDrag`/`windowControl`) seluruh handler
 * menjadi no-op: `hasWindowDrag()` `false`, `toggleMaximizeWindow()` `false`.
 */
export interface TitlebarDragHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function useTitlebarDrag(): TitlebarDragHandlers {
  /** Sampel `pointerdown` terakhir, untuk mendeteksi klik ganda. */
  const lastPress = useRef<PressSample | null>(null);
  /** Pembersih listener drag yang sedang berjalan (juga saat unmount). */
  const stopDrag = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      stopDrag.current?.();
      stopDrag.current = null;
    };
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    // Tombol/input/tab di dalam bar tetap menerima klik normal.
    if (isInteractiveTarget(event.target)) return;

    const press: PressSample = {
      time: event.timeStamp,
      x: event.screenX,
      y: event.screenY,
    };
    const previous = lastPress.current;
    lastPress.current = press;

    if (isDoublePress(previous, press)) {
      // Klik kedua: maximize/restore, jangan memulai drag supaya window tidak
      // bergoyang di antara dua klik.
      lastPress.current = null;
      void toggleMaximizeWindow();
      return;
    }

    if (!hasWindowDrag()) return;
    event.preventDefault();
    stopDrag.current?.();

    const onMove = (moveEvent: PointerEvent) => {
      const point: PressSample = {
        time: moveEvent.timeStamp,
        x: moveEvent.screenX,
        y: moveEvent.screenY,
      };
      // Ambang kecil: klik tunggal (dan klik pertama dari double-click) tidak
      // boleh memindahkan window.
      if (!crossesDragThreshold(press, point)) return;
      moveWindowDrag(point.x, point.y);
    };
    const finish = () => {
      endWindowDrag();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      stopDrag.current = null;
    };

    startWindowDrag(press.x, press.y);
    stopDrag.current = finish;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }, []);

  return { onPointerDown };
}
