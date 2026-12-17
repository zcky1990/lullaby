/**
 * BG-11: dialog params workflow di luar popover panel.
 *
 * Klik item menu tray **Workflows** untuk workflow ber-`params` membuka
 * halaman `/panel/workflow-params?projectId=…&slug=…`
 * (`web/src/components/WorkflowParamsPanel.tsx`): window frameless kecil saat
 * tray dimiliki proses ini (window mode `background`), atau thin client dengan
 * `LULLABY_THIN_CLIENT_OPEN_PATH` saat tray dimiliki daemon (BG-5).
 *
 * Semua akses ke `Deno.BrowserWindow` longgar (`typeof` + `try/catch`) dan
 * modul ini **tidak** memakai tipe `Deno.BrowserWindow` supaya bisa di-import
 * dari `deno test` tanpa `--desktop` (sama seperti `tray-panel.ts`).
 */
import { parsePanelAction } from "./tray-panel.ts";

/** Ukuran dialog params (cukup untuk form + tombol, tidak menutupi layar). */
export const WORKFLOW_PARAMS_WINDOW_WIDTH = 420;
export const WORKFLOW_PARAMS_WINDOW_HEIGHT = 460;

const WORKFLOW_PARAMS_WINDOW_TITLE = "Lullaby workflow params";

/** Bagian window yang dipakai di sini (semuanya opsional). */
type LooseWindow = {
  navigate?: (url: string) => void;
  show?: () => void;
  hide?: () => void;
  close?: () => void;
  focus?: () => void;
  bind?: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => void;
  addEventListener?: (
    type: string,
    listener: (event: { preventDefault?: () => void }) => void,
  ) => void;
};

type LooseWindowCtor = new (options: Record<string, unknown>) => LooseWindow;

/** Window dialog params yang sedang terbuka (satu per proses). */
let paramsWindow: LooseWindow | null = null;

function windowCtor(): LooseWindowCtor | null {
  const ctor = (Deno as unknown as { BrowserWindow?: unknown }).BrowserWindow;
  return typeof ctor === "function" ? ctor as LooseWindowCtor : null;
}

/** `true` bila runtime ini bisa membuat window (desktop, bukan `deno run`). */
export function isWorkflowParamsWindowRuntime(): boolean {
  return windowCtor() !== null;
}

/** Tutup window dialog params bila ada; `false` = tidak ada window terbuka. */
export function closeWorkflowParamsWindow(): boolean {
  const win = paramsWindow;
  if (!win) return false;
  paramsWindow = null;
  try {
    win.close?.();
  } catch {
    try {
      win.hide?.();
    } catch {
      // window sudah hilang / backend menolak: tidak ada yang bisa dilakukan
    }
  }
  return true;
}

/**
 * Buka (atau pakai ulang) window dialog params untuk `url`.
 *
 * `false` = runtime tanpa `Deno.BrowserWindow`, URL tidak valid, atau window
 * gagal dibuat → pemanggil jatuh ke jalur thin client / membiarkan aksi
 * diabaikan.
 */
export function openWorkflowParamsWindow(options: { url: string }): boolean {
  const url = (options.url ?? "").trim();
  if (!/^https?:\/\//i.test(url)) return false;

  const existing = paramsWindow;
  if (existing) {
    try {
      existing.show?.();
      existing.focus?.();
    } catch {
      // show/focus opsional
    }
    try {
      existing.navigate?.(url);
      return true;
    } catch {
      closeWorkflowParamsWindow();
    }
  }

  const Ctor = windowCtor();
  if (!Ctor) return false;
  try {
    const win = new Ctor({
      title: WORKFLOW_PARAMS_WINDOW_TITLE,
      width: WORKFLOW_PARAMS_WINDOW_WIDTH,
      height: WORKFLOW_PARAMS_WINDOW_HEIGHT,
      frameless: true,
    });
    // `bind()` per-window: aksi "close" dari halaman params didaftarkan di sini.
    win.bind?.("panelAction", (raw: unknown) => {
      const action = parsePanelAction(raw);
      if (action === "close") closeWorkflowParamsWindow();
      return Promise.resolve(action !== null);
    });
    win.addEventListener?.("close", (event) => {
      event?.preventDefault?.();
      closeWorkflowParamsWindow();
    });
    paramsWindow = win;
    try {
      win.navigate?.(url);
    } catch {
      // navigasi gagal: window tetap dibuat, isinya bisa dimuat runtime
    }
    return true;
  } catch {
    return false;
  }
}
