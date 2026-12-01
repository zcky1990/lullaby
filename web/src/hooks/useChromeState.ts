import { useEffect, useState } from "react";
import { readChromeState, subscribeChromeState, type ChromeState } from "@/lib/chrome";

/**
 * Langganan snapshot chrome (lihat `web/src/lib/chrome.ts`).
 *
 * Nilai awal dibaca dari snapshot modul, bukan konstanta, supaya tombol di strip
 * tab langsung benar ketika host chrome (`TitleBar`) sudah mempublikasikan state
 * sebelum komponen ini ter-mount.
 */
export function useChromeState(): ChromeState {
  const [state, setState] = useState<ChromeState>(readChromeState);
  useEffect(() => subscribeChromeState(setState), []);
  return state;
}
