/**
 * BG-9: popover panel di bawah ikon tray (`tray.attachPanel`) — bagian
 * `tray_and_dock` yang belum dipakai setelah BG-8.
 *
 * Docs: <https://docs.deno.com/runtime/desktop/tray_and_dock/> (§ Popover
 * panels; salinan vendored: `.agents/skills/deno-desktop/references/tray_and_dock.md`):
 *
 * ```ts
 * const panel = tray.attachPanel({ url: `http://127.0.0.1:${port}/panel`, width: 360, height: 480 });
 * panel.window.bind("doThing", async () => {});
 * panel.show(); panel.hide(); panel.toggle(); console.log(panel.visible); panel.destroy();
 * ```
 *
 * Seperti `dock.ts`, modul ini **murni** (tanpa API window native) supaya
 * bisa di-import dari `src/desktop/window.ts` **dan** diuji lewat `deno test`
 * tanpa `--desktop`. Semua akses ke API tray memakai cast longgar + `typeof` +
 * `try/catch`: `attachPanel` belum tentu ada di runtime/type lib yang terpasang,
 * dan `trayId === 0` berarti backend tidak punya status area (Linux tanpa
 * AppIndicator) sehingga tidak ada ikon untuk dijadikan jangkar panel.
 *
 * Yang tidak didukung = `null`/`false` (no-op), bukan melempar: pemanggil
 * (`window.ts`) lalu tetap memakai menu tray BG-2/BG-7 yang sudah ada.
 */

/** Halaman panel sesi (SPA `web/`, dilayani `serveAsset()` sebagai fallback). */
export const TRAY_PANEL_PATH = "/panel/sessions";

/** Ukuran popover (docs memakai 360×480 untuk daftar sesi). */
export const TRAY_PANEL_WIDTH = 360;
export const TRAY_PANEL_HEIGHT = 480;

/** Channel binding untuk aksi dari dalam panel (Cancel/Quit/Close). */
export const TRAY_PANEL_BINDING = "panelAction";

/** Aksi yang boleh dikirim panel ke proses desktop. */
export type TrayPanelAction = "cancel" | "quit" | "close";

const PANEL_ACTIONS: readonly TrayPanelAction[] = ["cancel", "quit", "close"];

/** `null` = payload bukan aksi yang dikenal (diabaikan, bukan melempar). */
export function parsePanelAction(value: unknown): TrayPanelAction | null {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (PANEL_ACTIONS as readonly string[]).includes(raw) ? raw as TrayPanelAction : null;
}

/** Bagian window panel yang dipakai: `win.bind()` per-window (docs). */
export type PanelWindowApi = {
  bind?: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => void;
  navigate?: (url: string) => void;
};

/** Handle popover yang dikembalikan `tray.attachPanel()` (semua opsional). */
export type AttachedPanelApi = {
  window?: PanelWindowApi | null;
  show?: () => void;
  hide?: () => void;
  toggle?: () => void;
  destroy?: () => void;
  visible?: boolean;
};

/** Bagian `Deno.Tray` yang dibutuhkan modul ini, sengaja longgar. */
export type TrayPanelApi = {
  trayId?: number;
  attachPanel?: (options: { url: string; width: number; height: number }) => unknown;
  /** Posisi ikon tray di layar; tidak bisa di-query di Linux. */
  getBounds?: () => PanelRect | null;
};

/** Kotak di layar (koordinat piksel). */
export type PanelRect = { x: number; y: number; width: number; height: number };

/** Ukuran panel yang dipakai untuk menghitung posisi fallback. */
export type PanelSize = { width: number; height: number };

/** Handle panel yang sudah terpasang (semua method aman dipanggil). */
export interface TrayPanelHandle {
  /** URL halaman panel (sudah termasuk path `/panel/sessions`). */
  url: string;
  show(): boolean;
  hide(): boolean;
  /** `true` bila panel sekarang terlihat setelah toggle. */
  toggle(): boolean;
  destroy(): void;
  visible(): boolean;
  /** Window panel — dipakai mendaftarkan ulang binding (`win.bind` per-window). */
  window: PanelWindowApi | null;
}

/**
 * URL halaman panel dari base URL aplikasi (`http://127.0.0.1:<port>/`).
 *
 * `null` bila base tidak bisa dipakai (kosong / bukan http) — panel tidak bisa
 * dimuat, jadi pemanggil jatuh ke perilaku lama.
 */
export function trayPanelUrl(base: string | null | undefined): string | null {
  const raw = (base ?? "").trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) return null;
  const trimmed = raw.replace(/\/+$/, "");
  if (!trimmed) return null;
  return `${trimmed}${TRAY_PANEL_PATH}`;
}

/**
 * `true` bila tray ini bisa memasang popover panel: `attachPanel` ada dan
 * `trayId` bukan 0 (backend tanpa status area tidak punya ikon).
 */
export function trayPanelAvailable(tray: TrayPanelApi | null | undefined): boolean {
  if (!tray || typeof tray.attachPanel !== "function") return false;
  return !(typeof tray.trayId === "number" && tray.trayId === 0);
}

/** `tray.getBounds()` yang dijaga: `null` bila tidak ada / gagal (Linux). */
export function trayBounds(tray: TrayPanelApi | null | undefined): PanelRect | null {
  if (!tray || typeof tray.getBounds !== "function") return null;
  try {
    const bounds = tray.getBounds();
    if (!bounds || typeof bounds !== "object") return null;
    const rect = bounds as Record<string, unknown>;
    const x = Number(rect.x);
    const y = Number(rect.y);
    const width = Number(rect.width);
    const height = Number(rect.height);
    if (![x, y, width, height].every((value) => Number.isFinite(value))) return null;
    return { x, y, width, height };
  } catch {
    return null;
  }
}

/**
 * Posisi panel **di bawah ikon tray** (alternatif manual docs: `getBounds()` +
 * `BrowserWindow({ frameless, noActivate })`).
 *
 * Ikon tray bisa berada di atas (menu bar macOS, taskbar atas Windows) atau di
 * bawah layar (taskbar bawah): panel diletakkan di sisi yang masih punya ruang
 * — di bawah ikon bila ikon ada di paruh atas layar, di atasnya bila tidak.
 * Hasilnya selalu di-clamp ke dalam `screen` (bila diketahui) supaya panel tidak
 * pernah terbuka di luar layar. `null` = posisi ikon tidak diketahui.
 */
export function panelPositionUnderTray(
  bounds: PanelRect | null,
  size: PanelSize,
  screen?: PanelSize | null,
): { x: number; y: number } | null {
  if (!bounds) return null;
  const width = Math.max(1, Math.round(size.width));
  const height = Math.max(1, Math.round(size.height));
  const centerX = bounds.x + bounds.width / 2;
  let x = Math.round(centerX - width / 2);
  let y = Math.round(bounds.y + bounds.height);

  if (screen) {
    const screenH = Math.max(1, Math.round(screen.height));
    const screenW = Math.max(1, Math.round(screen.width));
    // Ikon di paruh bawah layar → panel dibuka ke atas.
    if (y + height > screenH && bounds.y > screenH / 2) {
      y = Math.round(bounds.y - height);
    }
    x = Math.max(0, Math.min(x, Math.max(0, screenW - width)));
    y = Math.max(0, Math.min(y, Math.max(0, screenH - height)));
  }
  return { x, y };
}

/** Opsi `attachTrayPanel()`; `url` = **base** URL aplikasi, bukan URL panel. */
export interface AttachTrayPanelOptions {
  url: string;
  width?: number;
  height?: number;
  onAction?: (action: TrayPanelAction) => void;
}

/**
 * Daftarkan binding panel (`panel.window.bind(...)`).
 *
 * Binding di Deno desktop bersifat **per-window**: popover panel adalah window
 * sendiri, jadi channel `panelAction` harus didaftarkan di sini — bukan
 * diwarisi dari window utama. Handler tidak pernah melempar: error dari
 * `onAction` ditelan supaya event loop native tidak ikut mati.
 */
export function bindPanelWindow(
  panelWindow: PanelWindowApi | null | undefined,
  onAction: (action: TrayPanelAction) => void,
): boolean {
  if (!panelWindow || typeof panelWindow.bind !== "function") return false;
  try {
    panelWindow.bind(TRAY_PANEL_BINDING, (raw: unknown) => {
      const action = parsePanelAction(raw);
      if (!action) return Promise.resolve(false);
      try {
        onAction(action);
      } catch {
        // error handler tidak boleh lolos ke event loop native
      }
      return Promise.resolve(true);
    });
    return true;
  } catch {
    return false;
  }
}

/** Bungkus handle `attachPanel` (longgar) jadi handle yang aman dipanggil. */
function wrapPanel(url: string, raw: AttachedPanelApi): TrayPanelHandle {
  const call = (fn: (() => void) | undefined): boolean => {
    if (typeof fn !== "function") return false;
    try {
      fn();
      return true;
    } catch {
      return false;
    }
  };
  const handle: TrayPanelHandle = {
    url,
    window: (raw.window ?? null) as PanelWindowApi | null,
    show: () => call(raw.show),
    hide: () => call(raw.hide),
    toggle: () => {
      // `toggle()` milik runtime diutamakan; kalau tidak ada, pakai `visible`.
      if (typeof raw.toggle === "function") {
        if (!call(raw.toggle)) return false;
      } else if (handle.visible()) {
        if (!handle.hide()) return false;
      } else if (!handle.show()) {
        return false;
      }
      return handle.visible();
    },
    destroy: () => {
      call(raw.destroy);
    },
    visible: () => {
      try {
        return raw.visible === true;
      } catch {
        return false;
      }
    },
  };
  return handle;
}

/**
 * Pasang popover panel untuk tray ini (docs `tray.attachPanel`).
 *
 * `null` = tidak tersedia: `attachPanel` tidak ada, `trayId === 0`, runtime
 * menolak, atau hasilnya kosong. Pemanggil **wajib** menyiapkan fallback (menu
 * tray BG-2/BG-7 atau window frameless dari `panelPositionUnderTray()`).
 */
export function attachTrayPanel(
  tray: TrayPanelApi | null | undefined,
  options: AttachTrayPanelOptions,
): TrayPanelHandle | null {
  if (!trayPanelAvailable(tray)) return null;
  const base = trayPanelUrl(options.url);
  if (!base) return null;
  const width = Math.max(1, Math.round(options.width ?? TRAY_PANEL_WIDTH));
  const height = Math.max(1, Math.round(options.height ?? TRAY_PANEL_HEIGHT));
  let raw: unknown;
  try {
    raw = tray!.attachPanel!({ url: base, width, height });
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const panel = wrapPanel(base, raw as AttachedPanelApi);
  if (options.onAction) bindPanelWindow(panel.window, options.onAction);
  return panel;
}
