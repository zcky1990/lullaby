import { clearInstanceFile, readInstanceFile, requestShutdown } from "../core/instance.ts";
import { appDataDir, windowStatePath } from "../core/paths.ts";
import { focusRegisteredThinClients, requestThinClientShow } from "../core/thin-clients.ts";
import {
  activeChatRunCount,
  cancelAllChatRuns,
  chatBackgroundMode,
  setWindowHidden,
  shouldBackgroundWindow,
  shouldKeepProcessAlive,
} from "../server/chat/background.ts";
import {
  onTrayChatSnapshotChange,
  refreshTrayChatSnapshot,
  trayChatSnapshot,
} from "../server/chat/tray-snapshot.ts";
import { directoryExists, pickDirectory } from "./dialogs.ts";
import { installDockMenu, onDockReopen, setDockBadge, setDockMenu } from "./dock.ts";
import {
  attachTrayPanel,
  panelPositionUnderTray,
  parsePanelAction,
  TRAY_PANEL_HEIGHT,
  TRAY_PANEL_WIDTH,
  trayBounds,
  type TrayPanelAction,
  type TrayPanelHandle,
  trayPanelUrl,
} from "./tray-panel.ts";
import { handleTrayWorkflowAction, isTrayWorkflowMenuId } from "./tray-workflow-actions.ts";
import { trayWorkflowSubmenu } from "./tray-workflow-menu.ts";
import { applyTrayMenu } from "./tray-menu-safe.ts";
import { startTrayWorkflowRefresh, trayWorkflowSnapshot } from "./tray-workflow-source.ts";
import { applyMacTrayIcon, usesNativeMacTrayIcon } from "./tray-icon-mac.ts";
import { copyTrayPng, isSafeTrayPng } from "./tray-icon.ts";
import { envFlagEnabled, resolveWindowChrome, type WindowChrome } from "./window-chrome.ts";
import {
  parseGeometry,
  sameGeometry,
  serializeGeometry,
  type WindowGeometry,
} from "./window-state.ts";

export function isDesktopRuntime(): boolean {
  return typeof Deno.BrowserWindow === "function";
}

/* -------------------------------------------------------------------------- */
/* Mode daemon & thin client (BG-5)                                            */
/* -------------------------------------------------------------------------- */

/**
 * `true` = proses ini daemon headless (BG-5): tidak punya window sama sekali.
 *
 * `main.ts` menyetelnya dari flag `--daemon` **sebelum** lapisan desktop
 * dipakai, sehingga `createMainWindow()`/`createSecondaryWindow()` tidak pernah
 * membuat window atau mendaftarkan binding di proses daemon.
 */
let daemonMode = false;

export function setDaemonMode(value: boolean): void {
  daemonMode = value;
}

export function isDaemonMode(): boolean {
  return daemonMode;
}

/**
 * `false` = `instance.json` milik proses **lain** (thin client menempel ke
 * daemon). Keluar dari proses thin client tidak boleh menghapus penanda
 * instance daemon yang masih hidup.
 */
let ownsInstanceFile = true;

export function setInstanceOwner(value: boolean): void {
  ownsInstanceFile = value;
}

function isThinClientProcess(): boolean {
  return !daemonMode && !ownsInstanceFile;
}

let beforeProcessExit: (() => void) | null = null;

export function setBeforeProcessExit(hook: (() => void) | null): void {
  beforeProcessExit = hook;
}

/** Batas panjang judul window (window manager memotong jauh di bawah ini). */
const MAX_TITLE = 200;

/** Jeda penulisan geometri: `resize`/`move` memicu puluhan event per detik. */
const SAVE_DEBOUNCE_MS = 400;

/** Lingkungan untuk kembali ke frame OS penuh (mis. saat butuh tombol window bawaan). */
const FRAMED_WINDOW_ENV = "LULLABY_FRAMED_WINDOW";

/** Lingkungan untuk memaksa `frameless` di semua platform (lihat window-chrome.ts). */
const FRAMELESS_WINDOW_ENV = "LULLABY_FRAMELESS_WINDOW";

/** Lingkungan untuk menunjuk berkas PNG ikon tray (default: icons/tray-template.png). */
const TRAY_ICON_ENV = "LULLABY_TRAY_ICON";

/** Lingkungan untuk menunjuk berkas PNG ikon tray versi gelap (opsional). */
const TRAY_ICON_DARK_ENV = "LULLABY_TRAY_ICON_DARK";

/**
 * Kandidat ikon tray, urut sesuai docs `tray_and_dock`: template 22×22
 * (siluet) lebih dulu, lalu ikon aplikasi sebagai fallback.
 */
const TRAY_ICON_FILES: readonly string[] = ["icons/tray-template.png", "icons/lullaby-512.png"];

/** Kandidat ikon tray untuk menu bar gelap (`setIconDark`, opsional). */
const TRAY_ICON_DARK_FILES: readonly string[] = ["icons/tray-dark.png"];

/** Jeda penyegaran menu tray selama window disembunyikan (sekaligus keepalive). */
const BACKGROUND_KEEPALIVE_MS = 30_000;

/** Jeda polling snapshot chat per project untuk menu tray. */
const TRAY_CHAT_REFRESH_MS = 5_000;

/** BG-8: jeda anti-spawn ganda thin client (klik tray beruntun). */
const THIN_CLIENT_SPAWN_COOLDOWN_MS = 3_000;

/** Batas pergeseran drag per event; nilai aneh dari webview tidak boleh merusak posisi. */
const MAX_DRAG_DELTA = 20000;

/**
 * Tipe handle timer, bukan `number`.
 *
 * `setTimeout` di Deno mengembalikan `number`, tetapi type lib lain yang ikut
 * termuat (mis. `@types/node` lewat dependency) mengembalikan `Timeout`. Menulis
 * `number` membuat `deno check --desktop` gagal dengan
 * `TS2322: Type 'Timeout' is not assignable to type 'number'`, jadi handle
 * diturunkan dari fungsi aslinya dan `clearTimeout` tetap menerima nilai itu.
 */
type TimerHandle = ReturnType<typeof setTimeout>;

/** Aksi yang bisa diminta webview lewat binding `windowControl`. */
export type WindowAction = "close" | "minimize" | "maximize";

const WINDOW_ACTIONS: readonly WindowAction[] = ["close", "minimize", "maximize"];

/** Kapabilitas window yang dilaporkan ke webview (dipakai menyembunyikan tombol). */
export interface WindowCapabilities {
  /** `frameless` / `overlay` / `native` - menentukan chrome mana yang dirender. */
  titlebar: WindowChrome["style"];
  /** Tidak ada frame OS: webview wajib menggambar minimize/close sendiri. */
  frameless: boolean;
  /** Title bar OS transparan (macOS): traffic light native menimpa konten. */
  overlay: boolean;
  minimize: boolean;
  maximize: boolean;
  close: boolean;
}

/** State drag window (satu per window, bukan global). */
interface DragState {
  active: boolean;
  startX: number;
  startY: number;
  windowX: number;
  windowY: number;
}

/**
 * Bagian API window yang dipakai di sini, sengaja longgar.
 *
 * Dokumentasi resmi (`docs.deno.com/runtime/desktop/windows/`) memuat
 * `setTitle()`, `getSize()`, `getPosition()`, `setPosition()`, dan `close()`,
 * tetapi **tidak** memuat `minimize()`/`maximize()`/`hide()`/`show()`. Cast ini
 * membuat berkas ini tetap lolos `deno check --desktop` pada type lib mana pun,
 * dan setiap fitur opsional dijaga `typeof` + `try/catch` supaya tidak pernah
 * menggagalkan start: kapabilitas dilaporkan apa adanya, webview menyembunyikan
 * tombol yang tidak didukung.
 */
type WindowApi = {
  setTitle?: (value: string) => void;
  getSize?: () => [number, number];
  setSize?: (width: number, height: number) => void;
  getPosition?: () => [number, number];
  setPosition?: (x: number, y: number) => void;
  minimize?: () => void;
  maximize?: () => void;
  setOpacity?: (value: number) => void;
  navigate?: (url: string) => void;
  hide?: () => void;
  show?: () => void;
  close?: () => void;
  focus?: () => void;
};

/**
 * Bagian API tray (`Deno.Tray`) yang dipakai di sini, juga longgar.
 * Tray tidak tersedia di semua backend/OS (Linux butuh AppIndicator), jadi
 * setiap akses dijaga `typeof` + `try/catch` dan kegagalan = `null`
 * (pemanggil jatuh ke perilaku parkir REL-3).
 */
type TrayApi = {
  trayId?: number;
  /** BG-9: popover panel di bawah ikon tray (docs tray_and_dock § Popover panels). */
  attachPanel?: (options: { url: string; width: number; height: number }) => unknown;
  /** BG-9: posisi ikon tray; di Linux tidak bisa di-query. */
  getBounds?: () => { x: number; y: number; width: number; height: number } | null;
  setIcon?: (bytes: Uint8Array) => void;
  setIconDark?: (bytes: Uint8Array | null) => void;
  setTooltip?: (text: string | null) => void;
  setMenu?: (items: unknown[]) => void;
  addEventListener?: (
    type: string,
    listener: (event: { detail?: { id?: string } }) => void,
  ) => void;
  destroy?: () => void;
};

/** Payload `windowControl` dari webview (string lama atau objek dengan hint layar). */
type WindowControlRequest =
  | WindowAction
  | {
    action: WindowAction;
    width?: unknown;
    height?: unknown;
    x?: unknown;
    y?: unknown;
  };

/** Geometri sebelum maximize, untuk toggle double-click. */
let maximizeRestore: WindowGeometry | null = null;

/** Jendela yang belum ada project-nya tetap butuh judul yang masuk akal. */
const APP_NAME = "Lullaby";

function windowApi(win: Deno.BrowserWindow): WindowApi {
  return win as unknown as WindowApi;
}

/** Baca flag env dengan aman (tanpa izin env, anggap tidak aktif). */
function envFlag(name: string): boolean {
  try {
    return envFlagEnabled(Deno.env.get(name));
  } catch {
    return false;
  }
}

/**
 * Kebijakan title bar untuk proses ini.
 *
 * `frameless`/`transparentTitlebar` hanya bisa diset saat window dibuat, jadi
 * keputusan diambil sekali di sini: Windows/Linux `frameless` (frame OS + bar
 * HTML = dua baris judul), macOS `transparentTitlebar` (satu baris, traffic
 * light tetap native). Detail + escape hatch ada di
 * `src/desktop/window-chrome.ts`.
 */
function resolveChrome(): WindowChrome {
  return resolveWindowChrome({
    os: Deno.build.os,
    forceFramed: envFlag(FRAMED_WINDOW_ENV),
    forceFrameless: envFlag(FRAMELESS_WINDOW_ENV),
  });
}

/**
 * Hide the adopted startup window (never `close()` it — that can SIGSEGV).
 *
 * `Deno.serve` may re-show/navigate that window when the listener comes up, so
 * we also blank + park it off-screen and re-hide briefly after startup.
 */
function hideBootstrapWindow(win: Deno.BrowserWindow): void {
  const api = windowApi(win);
  try {
    if (typeof api.navigate === "function") api.navigate("about:blank");
  } catch {
    // ignore
  }
  try {
    if (typeof api.setSize === "function") api.setSize(1, 1);
  } catch {
    // ignore
  }
  try {
    if (typeof api.setPosition === "function") api.setPosition(-10000, -10000);
  } catch {
    // ignore
  }
  try {
    if (typeof api.hide === "function") api.hide();
  } catch {
    // ignore
  }
}

/**
 * Adopt the framed startup window and hide it, then the caller opens the real
 * frameless/overlay window (denoland/deno#35635 / #35911 / #36119).
 */
function adoptStartupWindow(): Deno.BrowserWindow | null {
  try {
    const bootstrap = new Deno.BrowserWindow();
    hideBootstrapWindow(bootstrap);
    return bootstrap;
  } catch {
    return null;
  }
}

/**
 * Keep the hidden bootstrap suppressed while serve settles. Never `close()` it.
 */
/**
 * Daemon: adopsi window startup implisit lalu sembunyikan (docs tray-only).
 *
 * Jangan `navigate("about:blank")` / resize / park di sini: di runtime desktop
 * itu bisa menutup window terakhir, dan proses daemon ikut keluar (`exit 0`)
 * meskipun `startDaemonKeepAlive()` sudah jalan. `close` di-preventDefault
 * supaya runtime tidak menganggap app selesai.
 */
let daemonStartupWindow: Deno.BrowserWindow | null = null;

export function hideDaemonStartupWindow(): void {
  if (!daemonMode || !isDesktopRuntime()) return;
  let bootstrap: Deno.BrowserWindow;
  try {
    bootstrap = new Deno.BrowserWindow();
  } catch {
    return;
  }
  daemonStartupWindow = bootstrap;
  const api = windowApi(bootstrap);
  const hide = () => {
    try {
      api.hide?.();
    } catch {
      // hide opsional
    }
  };
  try {
    bootstrap.addEventListener("close", (event) => {
      event.preventDefault();
      hide();
      reapplyTrayIcon();
      setTimeout(reapplyTrayIcon, 300);
    });
  } catch {
    // runtime tanpa event close: hide saja
  }
  /**
   * Runtime menampilkan kembali window startup implisit begitu `Deno.serve()`
   * siap, tetapi memanggil `hide()` setelah itu membuat proses keluar dengan
   * SIGTRAP. Jadi buat window tak terlihat sebelum serve: opacity 0 + 1x1.
   * `hide()` tetap dipanggil sebelum serve supaya tidak ada kilatan awal.
   */
  try {
    api.setOpacity?.(0);
  } catch {
    // opacity opsional: ukuran 1x1 tetap dipakai sebagai fallback
  }
  try {
    api.setSize?.(1, 1);
  } catch {
    // resize opsional
  }
  hide();
}

/**
 * Setelah `Deno.serve()` hidup, runtime menavigasi window startup daemon yang
 * tak terlihat ke URL aplikasi. Webview itu ikut memuat shell + koneksi SSE
 * `GET /api/events`, sehingga membuat `delivered` workflow dialog selalu > 0
 * walau tidak ada window sungguhan (fallback dialog tidak pernah jalan).
 * Arahkan kembali ke `about:blank` beberapa kali sampai navigasi otomatis
 * runtime selesai; `hide()` tidak dipanggil di sini (SIGTRAP setelah serve).
 */
export function suppressDaemonStartupWindowWebview(): void {
  if (!daemonMode || !isDesktopRuntime()) return;
  const bootstrap = daemonStartupWindow;
  if (!bootstrap) return;
  const api = windowApi(bootstrap);
  const blank = () => {
    try {
      api.navigate?.("about:blank");
    } catch {
      // navigate opsional
    }
  };
  blank();
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
    blank();
    if (ticks >= 40) clearInterval(timer);
  }, 250);
}

function keepBootstrapHidden(
  bootstrap: Deno.BrowserWindow,
  main: Deno.BrowserWindow,
): void {
  hideBootstrapWindow(bootstrap);

  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
    hideBootstrapWindow(bootstrap);
    if (ticks >= 40) clearInterval(timer);
  }, 100);

  try {
    const api = windowApi(main);
    if (typeof api.focus === "function") api.focus();
  } catch {
    // ignore
  }
}

/** Loopback URL for the desktop-served app (`DENO_SERVE_ADDRESS=tcp:127.0.0.1:port`). */
function serveAppUrl(): string | null {
  try {
    const raw = Deno.env.get("DENO_SERVE_ADDRESS")?.trim();
    if (!raw) return null;
    const port = raw.split(":").pop();
    if (!port || !/^\d+$/.test(port)) return null;
    return `http://127.0.0.1:${port}/`;
  } catch {
    return null;
  }
}

/**
 * Arahkan window ke URL aplikasi, dengan retry singkat.
 *
 * Second windows are not auto-navigated when `Deno.serve` comes up — only the
 * adopted startup window is. Address bisa juga milik proses lain (thin client
 * BG-5: daemon), jadi `resolveUrl` dipanggil ulang sampai berhasil.
 */
function navigateWhenReady(
  win: Deno.BrowserWindow,
  resolveUrl: () => string | null,
  maxAttempts = 50,
): void {
  const api = windowApi(win);
  if (typeof api.navigate !== "function") return;

  const go = (): boolean => {
    const url = resolveUrl();
    if (!url) return false;
    try {
      api.navigate!(url);
      return true;
    } catch {
      return false;
    }
  };

  if (go()) return;

  let attempts = 0;
  const timer = setInterval(() => {
    attempts += 1;
    if (go() || attempts >= maxAttempts) clearInterval(timer);
  }, 100);
}

/** Window kedua milik proses ini butuh navigasi manual ke server sendiri. */
function scheduleAppNavigation(win: Deno.BrowserWindow): void {
  navigateWhenReady(win, serveAppUrl);
}

/**
 * Tutup window dari OS (traffic light macOS, Alt+F4, dsb).
 *
 * REL-3: kalau ada run chat yang masih berjalan, window **diparkir**
 * (minimize/hide) dan proses tetap hidup supaya run selesai;
 * `event.preventDefault()` didukung runtime desktop. Tanpa run aktif,
 * perilakunya tetap seperti dulu: proses langsung keluar.
 *
 * BG-5: di mode thin client, run hidup di proses daemon — menutup window hanya
 * mengakhiri proses thin client ini (daemon tidak ikut mati).
 */
function exitWhenWindowCloses(win: Deno.BrowserWindow): void {
  win.addEventListener("close", (event) => {
    if (requestAppClose()) event.preventDefault();
  });
}

function isWindowAction(value: string): value is WindowAction {
  return (WINDOW_ACTIONS as readonly string[]).includes(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clampDelta(value: number): number {
  return Math.max(-MAX_DRAG_DELTA, Math.min(MAX_DRAG_DELTA, value));
}

/**
 * Baca geometri terakhir dari disk.
 *
 * Sengaja sinkron: konstruktor window butuh ukuran awal, dan berkasnya kecil
 * (di bawah 100 byte). Semua kegagalan (berkas belum ada, JSON rusak, izin
 * ditolak) jatuh ke default di tengah layar.
 */
function readSavedGeometry(path: string): WindowGeometry {
  try {
    return parseGeometry(JSON.parse(Deno.readTextFileSync(path)));
  } catch {
    return parseGeometry(null);
  }
}

/** Persistensi bersifat best-effort: gagal menulis tidak boleh mengganggu window. */
function saveGeometry(path: string, geometry: WindowGeometry): void {
  try {
    Deno.writeTextFileSync(path, serializeGeometry(geometry));
  } catch {
    // Abaikan: disk penuh / direktori hilang bukan alasan menutup aplikasi.
  }
}

/** Ambil ukuran/posisi hidup dari runtime; nilai lama dipakai bila API tidak ada. */
function liveGeometry(win: Deno.BrowserWindow, fallback: WindowGeometry): WindowGeometry {
  const api = windowApi(win);
  if (typeof api.getSize !== "function") return fallback;
  try {
    const size = api.getSize();
    const position = typeof api.getPosition === "function" ? api.getPosition() : null;
    return parseGeometry({
      width: size[0],
      height: size[1],
      x: position ? position[0] : undefined,
      y: position ? position[1] : undefined,
    });
  } catch {
    return fallback;
  }
}

/**
 * Simpan ukuran/posisi window setiap kali berubah.
 *
 * Dokumentasi menyarankan pola ini karena Deno tidak mengingat geometri antar
 * run, dan sebagian window manager (mis. KDE) juga tidak memulihkannya. Event
 * `resize`/`move` di-debounce: keduanya `CustomEvent` dengan payload `detail`,
 * tapi kita membaca ulang lewat `getSize()`/`getPosition()` supaya tidak
 * bergantung pada bentuk payload. `close` melakukan flush terakhir agar ukuran
 * terakhir tidak hilang karena debounce yang belum sempat jalan.
 */
function trackGeometry(win: Deno.BrowserWindow, path: string, saved: WindowGeometry): void {
  let last = saved;
  let timer: TimerHandle | undefined;

  const flush = () => {
    const next = liveGeometry(win, last);
    if (sameGeometry(last, next)) return;
    last = next;
    saveGeometry(path, next);
  };

  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
  };

  win.addEventListener("resize", schedule);
  win.addEventListener("move", schedule);
  win.addEventListener("close", () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    flush();
  });
}

/**
 * Ganti judul window native.
 *
 * `document.title` di webview sudah jadi sumber utama (lihat
 * `web/src/lib/window-title.ts`); binding ini menutup kasus webview yang tidak
 * meneruskan judul dokumen ke window. Mengembalikan `false` bila runtime tidak
 * menyediakan `setTitle()`, supaya pemanggil tahu judul native tidak berubah
 * (tidak ada fallback "tulis properti lalu baca lagi" yang selalu `true`).
 */
function applyNativeTitle(win: Deno.BrowserWindow, title: string): boolean {
  const api = windowApi(win);
  if (typeof api.setTitle !== "function") return false;
  try {
    api.setTitle(title);
    return true;
  } catch {
    return false;
  }
}

/**
 * Kapabilitas nyata window ini.
 *
 * `minimize`/`maximize`/`close` di sini berarti **webview yang menggambar
 * tombolnya**, jadi hanya masuk akal pada gaya `frameless`. Pada `overlay`
 * (macOS) dan `native`, tombol window digambar OS - merender tombol kedua di
 * dalam aplikasi akan menghasilkan kontrol ganda.
 *
 * Maximize dilaporkan true bila `setSize` ada (Deno tidak mendokumentasikan
 * `maximize()`; double-click memakai setSize ke `screen.avail*`).
 */
function readCapabilities(win: Deno.BrowserWindow, chrome: WindowChrome): WindowCapabilities {
  const api = windowApi(win);
  const custom = chrome.style === "frameless";
  const canResize = typeof api.setSize === "function" && typeof api.getSize === "function";
  return {
    titlebar: chrome.style,
    frameless: chrome.frameless,
    overlay: chrome.style === "overlay",
    minimize: custom && typeof api.minimize === "function",
    maximize: custom && (canResize || typeof api.maximize === "function"),
    close: custom,
  };
}

/** Guard: only exit once (title-bar X, /quit, and native close can all fire). */
let processExiting = false;

/**
 * Terminate via `Deno.exit(0)` — never `win.close()` (denoland/deno#36119).
 * Defer a tick so the current HTTP/binding response can finish.
 * BG-3: penanda instance dihapus di sini supaya proses berikutnya tidak
 * mencoba memakai instance yang sudah mati.
 * BG-5: thin client tidak memiliki `instance.json` (milik daemon), jadi berkas
 * itu tidak boleh dihapus saat prosesnya keluar.
 * BG-8: ikon tray dilepas dulu — menurut docs ikon bertahan sampai
 * `tray.destroy()` (atau proses keluar), jadi jangan mengandalkan exit saja.
 */
export function forceProcessExit(delayMs = 20): void {
  if (processExiting) return;
  processExiting = true;
  try {
    beforeProcessExit?.();
  } catch {
    // hook thin client tidak boleh menahan exit
  }
  if (ownsInstanceFile) clearInstanceFile();
  destroyTray();
  setTimeout(() => {
    try {
      Deno.exit(0);
    } catch {
      // ignore
    }
  }, delayMs);
}

/** Lepas ikon tray sebelum proses keluar (best-effort). */
function destroyTray(): void {
  sessionsPanel?.destroy();
  sessionsPanel = null;
  try {
    tray?.destroy?.();
  } catch {
    // tray sudah hilang / backend menolak: proses tetap harus keluar
  }
  tray = null;
  if (trayChatTimer !== undefined) clearInterval(trayChatTimer);
  trayChatTimer = undefined;
  trayChatUnsubscribe?.();
  trayChatUnsubscribe = null;
}

/** Title-bar / IPC close: same as `/quit` — exit the process, do not close the window. */
/** Window utama proses ini (dipakai `/quit` dan event `close`). */
let mainWindow: Deno.BrowserWindow | null = null;

/**
 * Parkir window: minimize lebih dulu (masih bisa dipulihkan dari taskbar/Dock),
 * lalu `hide()` bila backend tidak punya `minimize()`.
 * `false` = tidak ada cara memarkir, jadi pemanggil memilih keluar.
 */
function parkWindow(win: Deno.BrowserWindow): boolean {
  const api = windowApi(win);
  if (typeof api.minimize === "function") {
    try {
      api.minimize();
      setWindowHidden(true);
      return true;
    } catch {
      // backend tanpa minimize; coba hide
    }
  }
  if (typeof api.hide === "function") {
    try {
      api.hide();
      setWindowHidden(true);
      return true;
    } catch {
      // menyerah: lebih baik keluar daripada meninggalkan proses tanpa window
    }
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Tray icon (BG-2) + tray daemon (BG-7) + dock/tray docs (BG-8)               */
/* -------------------------------------------------------------------------- */

/** Handler menu tray; dipisah dari window supaya daemon bisa memakai tray yang sama. */
type TrayAction = (id?: string) => void;

/**
 * Launcher thin client (BG-7), disuntik `main.ts` lewat `setThinClientLauncher()`.
 *
 * Sengaja **tidak** di-import langsung dari `../core/daemon.ts`: modul itu
 * menarik `node:url`, dan begitu masuk graf berkas ini `deno check --desktop`
 * kehilangan tipe `Deno.BrowserWindow` (31 error `TS2694`/`TS2339`). Entrypoint
 * sudah memuat keduanya, jadi launcher cukup disuntik dari sana.
 */
export type ThinClientLauncher = () => { pid: number | null; error?: string };

let thinClientLauncher: ThinClientLauncher | null = null;

export function setThinClientLauncher(launcher: ThinClientLauncher): void {
  thinClientLauncher = launcher;
}

let tray: TrayApi | null = null;
let trayCreating: Promise<TrayApi | null> | null = null;
let keepAliveTimer: TimerHandle | undefined;
/** Dipegang selama proses hidup: decode `setIcon` di macOS bersifat async. */
let retainedTrayIcon: Uint8Array | null = null;
let retainedTrayDarkIcon: Uint8Array | null = null;

function trayConstructor(): (new () => TrayApi) | null {
  const ctor = (Deno as unknown as { Tray?: unknown }).Tray;
  return typeof ctor === "function" ? (ctor as new () => TrayApi) : null;
}

function filePathFromUrl(url: URL): string {
  const pathname = decodeURIComponent(url.pathname);
  return Deno.build.os === "windows" && pathname.startsWith("/") ? pathname.slice(1) : pathname;
}

/**
 * Path ikon di binary `deno desktop --include ./icons`.
 *
 * Compile menaruh berkas di VFS memakai path absolut saat build. `import.meta.url`
 * di runtime packaged bisa berada di bawah `deno-compile-*`, jadi kandidat harus
 * mencakup path modul, path asli tanpa prefix compile, dan path absolut project.
 */
function packagedIconCandidates(file: string): string[] {
  const candidates: string[] = [];
  try {
    const modulePath = filePathFromUrl(new URL(import.meta.url)).replaceAll("\\", "/");
    const marker = "/src/desktop/";
    const at = modulePath.lastIndexOf(marker);
    if (at < 0) return candidates;
    const root = modulePath.slice(0, at);
    candidates.push(`${root}/${file}`);
    const compileAt = root.indexOf("deno-compile-");
    if (compileAt >= 0) {
      const slash = root.indexOf("/", compileAt);
      if (slash >= 0) {
        const originalRoot = root.slice(slash);
        candidates.push(
          originalRoot.startsWith("/") ? `${originalRoot}/${file}` : `/${originalRoot}/${file}`,
        );
      }
    }
  } catch {
    // import.meta.url tidak bisa di-resolve: pemanggil tetap punya kandidat lain
  }
  return candidates;
}

/** Kandidat path ikon: override env, cwd, relatif modul, lalu VFS binary. */
function iconCandidates(envName: string, files: readonly string[]): string[] {
  const candidates: string[] = [];
  try {
    const override = Deno.env.get(envName)?.trim();
    if (override) candidates.push(override);
  } catch {
    // tanpa izin env: pakai kandidat bawaan
  }
  for (const file of files) {
    candidates.push(file);
    try {
      candidates.push(filePathFromUrl(new URL(`../../${file}`, import.meta.url)));
    } catch {
      // import.meta.url tidak bisa di-resolve (mis. binary): lewati
    }
    candidates.push(...packagedIconCandidates(file));
  }
  return [...new Set(candidates)];
}

/**
 * Baca berkas pertama yang ada dan aman untuk `setIcon`.
 * PNG indexed dilewati: decode native-nya bisa SIGBUS di macOS.
 */
async function readFirstIcon(candidates: readonly string[]): Promise<Uint8Array | null> {
  for (const path of candidates) {
    try {
      const bytes = await Deno.readFile(path);
      if (isSafeTrayPng(bytes)) return bytes;
    } catch {
      // coba kandidat berikutnya
    }
  }
  return null;
}

/**
 * Ikon tray (PNG). Urutan kandidat mengikuti docs `tray_and_dock` (template
 * 22×22 siluet lebih dulu), dengan `LULLABY_TRAY_ICON` sebagai override. Gagal
 * baca semua kandidat = `null` → tray dianggap tidak tersedia (window tidak
 * akan di-hide).
 */
async function readTrayIcon(): Promise<Uint8Array | null> {
  return await readFirstIcon(iconCandidates(TRAY_ICON_ENV, TRAY_ICON_FILES));
}

/** Varian gelap (opsional, `setIconDark`); `null` = pakai ikon yang sama. */
async function readTrayDarkIcon(): Promise<Uint8Array | null> {
  return await readFirstIcon(iconCandidates(TRAY_ICON_DARK_ENV, TRAY_ICON_DARK_FILES));
}

function clipTrayLabel(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim() || "(untitled)";
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Label item chat: hanya chat dengan run aktif yang diberi penanda ●. */
export function trayChatLabel(chat: { title: string; active: boolean }): string {
  const title = clipTrayLabel(chat.title, 48);
  return chat.active ? `● ${title}` : title;
}

function trayProjectMenuItems(): unknown[] {
  return trayChatSnapshot().map((project) => ({
    submenu: {
      label: clipTrayLabel(project.name, 32),
      items: project.chats.length > 0
        ? project.chats.map((chat) => ({
          item: {
            label: trayChatLabel(chat),
            id: `chat:${project.projectId}:${chat.sessionId}`,
            enabled: true,
          },
        }))
        : [{ item: { label: "No chats", id: "no-chats", enabled: false } }],
    },
  }));
}

/** Menu tray: Show window / chats per project / Running sessions (n) / Cancel all runs / Quit. */
function trayMenuItems(): unknown[] {
  const count = activeChatRunCount();
  const projects = trayProjectMenuItems();
  return [
    { item: { label: "Show window", id: "show", enabled: true } },
    ...(projects.length > 0 ? ["separator", ...projects] : []),
    "separator",
    // BG-11: submenu Workflows — kontrak data sama dengan panel BG-10
    // (`GET /api/tray/workflows`, item id `workflow::<projectId>::<slug>`).
    trayWorkflowSubmenu(trayWorkflowSnapshot()),
    "separator",
    { item: { label: `Running sessions (${count})`, id: "sessions", enabled: count > 0 } },
    { item: { label: "Cancel all runs", id: "cancel", enabled: count > 0 } },
    "separator",
    { item: { label: "Quit", id: "quit", enabled: true } },
  ];
}

function trayTooltip(): string {
  const count = activeChatRunCount();
  return count > 0 ? `${APP_NAME} · ${count}` : APP_NAME;
}

function refreshTrayMenu(): void {
  // BG-11: `instance.json` baru ditulis setelah `Deno.serve` siap, jadi panel
  // dipasang ulang di sini begitu base URL server diketahui.
  scheduleSessionsPanel();
  try {
    // BG-11 (fix): menu tray tidak pernah gagal total (lihat tray-menu-safe.ts).
    applyTrayMenu(tray, trayMenuItems());
    tray?.setTooltip?.(trayTooltip());
  } catch {
    // menu tray gagal diperbarui: jangan pernah melempar dari timer
  }
}

/**
 * BG-8: segarkan seluruh indikator background — menu tray + badge/menu Dock.
 *
 * Dipanggil timer 30 detik dan setiap kali window disembunyikan/ditampilkan,
 * jadi jumlah run di menu tray dan badge Dock tidak pernah basi. Proses daemon
 * tidak punya ikon Dock (`setDockVisible(false)` di `main.ts`), jadi di sana
 * hanya menu tray yang disegarkan.
 */
function refreshTrayChrome(): void {
  refreshTrayMenu();
  if (usesNativeMacTrayIcon() && tray) void applyDarwinTrayIcon();
  if (daemonMode) return;
  const count = activeChatRunCount();
  setDockBadge(count > 0 ? String(count) : null);
  setDockMenu(trayMenuItems());
}

async function createTray(action: TrayAction): Promise<TrayApi | null> {
  const Ctor = trayConstructor();
  if (!Ctor) return null;
  try {
    const created = new Ctor();
    // `trayId === 0` = backend tidak punya status area (lihat referensi tray).
    if (typeof created.trayId === "number" && created.trayId === 0) {
      created.destroy?.();
      return null;
    }
    const icon = await readTrayIcon();
    if (!icon) {
      // Tray tanpa ikon tidak terlihat dan tidak bisa diklik.
      created.destroy?.();
      return null;
    }
    retainedTrayIcon = copyTrayPng(icon);
    const dark = await readTrayDarkIcon();
    if (dark) retainedTrayDarkIcon = copyTrayPng(dark);
    if (usesNativeMacTrayIcon()) {
      // PNG `setIcon` SIGBUS di Deno 2.9.8 / macOS 26. Ikon BMP dipasang ke
      // NSStatusBarButton supaya tray tetap terlihat setelah window ditutup.
      void applyDarwinTrayIcon();
    } else {
      created.setIcon?.(retainedTrayIcon);
      if (retainedTrayDarkIcon) created.setIconDark?.(retainedTrayDarkIcon);
    }
    created.setTooltip?.(trayTooltip());
    // BG-11 (fix): bentuk menu yang ditolak backend tidak boleh membatalkan tray.
    applyTrayMenu(created, trayMenuItems());
    created.addEventListener?.("menuclick", (event) => {
      action(event?.detail?.id);
    });
    // BG-8: klik kiri ikon tray = aksi yang sama dengan "Show window"
    // (pola docs: `tray.addEventListener("click", () => win.show())`), klik
    // ganda = daftar sesi. Klik kanan tetap membuka menu di atas.
    // Setelah `attachPanel()`, runtime Deno sendiri toggle popover pada klik;
    // handler ini dilewati supaya klik tidak sekaligus men-spawn thin client.
    created.addEventListener?.("click", () => {
      if (sessionsPanel) return;
      action("show");
    });
    created.addEventListener?.("dblclick", () => {
      action("sessions");
    });
    tray = created;
    // BG-11 (fix): panel dipasang setelah tray + menunya siap, di luar jalur
    // kritis pembuatan tray (lihat `scheduleSessionsPanel()`).
    scheduleSessionsPanel();
    return created;
  } catch {
    return null;
  }
}

let trayChatUnsubscribe: (() => void) | null = null;
let trayChatTimer: TimerHandle | undefined;

/** Segarkan menu tray saat snapshot chat berubah + poll berkala. */
function ensureTrayChatRefresh(): void {
  if (!trayChatUnsubscribe) {
    trayChatUnsubscribe = onTrayChatSnapshotChange(() => refreshTrayChrome());
  }
  if (trayChatTimer === undefined) {
    trayChatTimer = setInterval(() => {
      void refreshTrayChatSnapshot();
    }, TRAY_CHAT_REFRESH_MS);
  }
  // BG-11: snapshot daftar workflow untuk submenu "Workflows".
  startTrayWorkflowRefresh(() => refreshTrayChrome());
  void refreshTrayChatSnapshot();
}

/** Satu tray per proses: pemanggil pertama menentukan handler menunya. */
function ensureTrayFor(action: TrayAction): Promise<TrayApi | null> {
  if (tray) return Promise.resolve(tray);
  if (!trayCreating) {
    trayCreating = createTray(action).catch(() => null).finally(() => {
      trayCreating = null;
    });
  }
  return trayCreating.then((created) => {
    if (created) ensureTrayChatRefresh();
    return created;
  });
}

/** Tray dibuat malas: hanya saat mode `background` benar-benar dipakai. */
function ensureTray(win: Deno.BrowserWindow): Promise<TrayApi | null> {
  return ensureTrayFor((id) => handleTrayMenuAction(win, id));
}

function handleTrayMenuAction(win: Deno.BrowserWindow, id?: string): void {
  switch (id) {
    case "show":
      showWindow(win);
      break;
    case "sessions":
      // BG-9: klik ganda ikon tray / menu "Running sessions" membuka popover
      // panel daftar sesi bila runtime mendukung; kalau tidak, tetap tampilkan
      // window seperti sebelumnya (BG-2).
      if (toggleSessionsPanel()) break;
      showWindow(win);
      break;
    case "cancel":
      cancelAllChatRuns();
      refreshTrayChrome();
      break;
    case "quit":
      quitFromTray();
      break;
    default:
      if (id?.startsWith("chat:")) showWindow(win);
      // BG-11: item submenu Workflows (tanpa params → langsung jalan).
      else if (isTrayWorkflowMenuId(id)) {
        void handleTrayWorkflowAction(id, { allowWindow: true });
      }
      break;
  }
}

function quitFromTray(): void {
  if (isThinClientProcess()) {
    const info = readInstanceFile();
    if (info) void requestShutdown(info);
  }
  forceProcessExit();
}

let darwinTrayIconLogged = false;

function applyDarwinTrayIcon(): Promise<boolean> {
  if (!retainedTrayIcon) return Promise.resolve(false);
  return applyMacTrayIcon(retainedTrayIcon, appDataDir()).then((ok) => {
    if (!darwinTrayIconLogged) {
      darwinTrayIconLogged = true;
      console.log(ok ? "ikon tray macOS terpasang" : "ikon tray macOS gagal dipasang");
    }
    return ok;
  });
}

function reapplyTrayIcon(): void {
  if (!tray) return;
  if (usesNativeMacTrayIcon()) {
    void applyDarwinTrayIcon();
    return;
  }
  if (daemonMode) return;
  try {
    if (retainedTrayIcon) tray.setIcon?.(retainedTrayIcon);
    if (retainedTrayDarkIcon) tray.setIconDark?.(retainedTrayDarkIcon);
  } catch {
    // ikon tray opsional: window tetap tersembunyi
  }
}

/* -------------------------------------------------------------------------- */
/* Dock (BG-8)                                                                 */
/* -------------------------------------------------------------------------- */

/** `true` = listener `reopen` sudah dipasang (satu kali per proses). */
let dockReopenInstalled = false;

/**
 * BG-8: macOS membuang perilaku bawaan "tampilkan window tersembunyi terakhir"
 * saat ikon Dock diklik, jadi `reopen` wajib ditangani sendiri — tanpa ini
 * window yang di-hide ke tray tidak bisa dipulihkan lewat Dock.
 */
function installDockReopen(): void {
  if (dockReopenInstalled) return;
  dockReopenInstalled = true;
  onDockReopen((detail) => {
    if (detail.hasVisibleWindows) return;
    if (daemonMode) {
      handleDaemonTrayAction("show");
      return;
    }
    showMainWindow();
  });
}

/**
 * Pasang chrome Dock untuk proses yang punya server: menu klik-kanan (aksi sama
 * dengan menu tray), listener `reopen`, lalu segarkan badge + menu. Thin client
 * dilewati karena tidak punya daftar run sendiri.
 */
function installDockChrome(win: Deno.BrowserWindow): void {
  installDockMenu((id) => handleTrayMenuAction(win, id));
  installDockReopen();
  refreshTrayChrome();
}

/* -------------------------------------------------------------------------- */
/* Popover panel sesi di bawah ikon tray (BG-9)                                */
/* -------------------------------------------------------------------------- */

/** Handle `tray.attachPanel` yang terpasang (satu per proses). */
let sessionsPanel: TrayPanelHandle | null = null;
/**
 * `true` = `attachPanel` sudah dicoba dan tidak tersedia, jadi klik berikutnya
 * tidak perlu mencoba lagi dan langsung jatuh ke fallback.
 */
let sessionsPanelUnavailable = false;
/** Fallback `getBounds()`: window frameless tanpa activate di bawah ikon tray. */
let sessionsWindow: Deno.BrowserWindow | null = null;
let sessionsWindowVisible = false;

/** Base URL server proses ini: `instance.json` (port sebenarnya) lalu env. */
function panelBaseUrl(): string | null {
  const info = readInstanceFile();
  if (info && info.port > 0) return `http://127.0.0.1:${info.port}/`;
  return serveAppUrl();
}

/** Aksi dari dalam panel (`panelAction`): Cancel / Quit / Close. */
function handlePanelAction(action: TrayPanelAction): void {
  switch (action) {
    case "cancel":
      cancelAllChatRuns();
      refreshTrayChrome();
      break;
    case "quit":
      forceProcessExit();
      break;
    case "close":
      sessionsPanel?.hide();
      hideSessionsWindow();
      break;
  }
}

let sessionsPanelScheduled = false;

/**
 * BG-11 (fix): pasang panel popover **di luar** jalur kritis pembuatan tray.
 *
 * Ditunda satu tick + dibungkus `try/catch` supaya kegagalan `attachPanel()`
 * (atau error apa pun saat menyiapkan panel) tidak pernah membatalkan tray
 * yang baru jadi — sebelumnya `createTray()` memanggil `ensureSessionsPanel()`
 * di dalam `try/catch`-nya, sehingga kegagalan panel = `createTray()`
 * mengembalikan `null` = ikon tray tidak muncul sama sekali.
 *
 * Mode daemon dilewati: daemon headless tidak boleh membuat window (BG-5) dan
 * window startup implisitnya sengaja disembunyikan supaya tidak diadopsi
 * `attachPanel()`. Di sana panel tetap dipasang malas pada klik tray (BG-9).
 */
function scheduleSessionsPanel(): void {
  if (daemonMode) return;
  if (sessionsPanelScheduled || sessionsPanel || sessionsPanelUnavailable) return;
  sessionsPanelScheduled = true;
  setTimeout(() => {
    sessionsPanelScheduled = false;
    try {
      ensureSessionsPanel();
    } catch {
      // panel opsional: klik tray tetap memakai menu native
    }
  }, 0);
}

/**
 * Pasang popover panel (BG-9). `null` = tidak didukung: `attachPanel` tidak ada,
 * `trayId === 0` (backend tanpa status area), atau URL server belum diketahui —
 * pemanggil tetap memakai menu tray BG-2/BG-7.
 */
function ensureSessionsPanel(): TrayPanelHandle | null {
  if (sessionsPanel) return sessionsPanel;
  if (sessionsPanelUnavailable || !tray) return null;
  const base = panelBaseUrl();
  if (!base) return null;
  const handle = attachTrayPanel(tray, {
    url: base,
    width: TRAY_PANEL_WIDTH,
    height: TRAY_PANEL_HEIGHT,
    onAction: handlePanelAction,
  });
  if (!handle) {
    sessionsPanelUnavailable = true;
    console.warn(
      "tray.attachPanel tidak tersedia: daftar sesi pakai menu tray",
    );
    return null;
  }
  sessionsPanel = handle;
  return handle;
}

/** Sembunyikan window fallback panel (popover); `false` = tidak ada window. */
function hideSessionsWindow(): boolean {
  const win = sessionsWindow;
  if (!win) return false;
  const api = windowApi(win);
  if (typeof api.hide !== "function") return false;
  try {
    api.hide();
  } catch {
    return false;
  }
  sessionsWindowVisible = false;
  return true;
}

/** Tampilkan lagi window fallback panel. */
function showSessionsWindow(): boolean {
  const win = sessionsWindow;
  if (!win) return false;
  const api = windowApi(win);
  if (typeof api.show !== "function") return false;
  try {
    api.show();
  } catch {
    return false;
  }
  sessionsWindowVisible = true;
  return true;
}

/**
 * Fallback docs ("alternatif manual"): window frameless tanpa `activate` di
 * bawah ikon tray, posisinya dari `tray.getBounds()`.
 *
 * `null` = tidak bisa dipakai: daemon tidak boleh punya window (BG-5), runtime
 * bukan desktop, atau posisi ikon tidak bisa di-query (Linux).
 */
function createSessionsWindow(): Deno.BrowserWindow | null {
  if (daemonMode) return null;
  if (!isDesktopRuntime()) return null;
  const url = trayPanelUrl(panelBaseUrl());
  if (!url) return null;
  const position = panelPositionUnderTray(trayBounds(tray), {
    width: TRAY_PANEL_WIDTH,
    height: TRAY_PANEL_HEIGHT,
  });
  if (!position) return null;
  // `noActivate` belum tentu ada di type lib terpasang → konstruktor longgar.
  const Ctor = Deno.BrowserWindow as unknown as new (
    options: Record<string, unknown>,
  ) => Deno.BrowserWindow;
  try {
    const win = new Ctor({
      title: "Lullaby sessions",
      width: TRAY_PANEL_WIDTH,
      height: TRAY_PANEL_HEIGHT,
      x: position.x,
      y: position.y,
      frameless: true,
      noActivate: true,
    });
    // `win.bind()` per-window: binding panel didaftarkan ulang di sini.
    win.bind("panelAction", (raw: unknown) => {
      const action = parsePanelAction(raw);
      if (action) handlePanelAction(action);
      return Promise.resolve(action !== null);
    });
    win.addEventListener("close", (event) => {
      event.preventDefault();
      hideSessionsWindow();
    });
    navigateWhenReady(win, () => url, 100);
    sessionsWindow = win;
    sessionsWindowVisible = true;
    return win;
  } catch {
    return null;
  }
}

/**
 * Toggle popover daftar sesi. `false` = tidak ada panel yang bisa ditampilkan
 * (runtime tanpa `attachPanel` dan tanpa `tray.getBounds()`, mis. Linux) →
 * pemanggil menjalankan perilaku lama (Show window / thin client).
 */
function toggleSessionsPanel(): boolean {
  const panel = ensureSessionsPanel();
  if (panel) return panel.toggle();
  if (sessionsWindow) {
    return sessionsWindowVisible ? hideSessionsWindow() : showSessionsWindow();
  }
  return createSessionsWindow() !== null;
}

/* -------------------------------------------------------------------------- */
/* Tray daemon headless (BG-7)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Buka window thin client untuk daemon ini.
 *
 * Daemon tidak boleh membuat window sendiri (`createMainWindow()` /
 * `createSecondaryWindow()` menolak di mode daemon), jadi window dibuka sebagai
 * proses terpisah (launcher dari `core/daemon.ts`, disuntik lewat
 * `setThinClientLauncher()`) yang menemukan daemon hidup di
 * `instance.json` lalu menempel ke `http://127.0.0.1:<port>` miliknya.
 *
 * BG-8: klik tray/`reopen` beruntun tidak boleh men-spawn banyak window, jadi
 * spawn dibatasi satu per `THIN_CLIENT_SPAWN_COOLDOWN_MS`; spawn yang gagal
 * langsung mengizinkan percobaan berikutnya.
 */
function thinClientStillAlive(pid: number): boolean {
  try {
    // SIGCONT tidak mematikan proses; dipakai sebagai probe hidup di macOS/Linux.
    Deno.kill(pid, "SIGCONT");
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not found|ESRCH|no such process|tidak/i.test(message)) return false;
    // Windows / sinyal tidak didukung: anggap masih hidup supaya tidak spawn ganda.
    return true;
  }
}

function openThinClientWindow(): boolean {
  const launch = thinClientLauncher;
  if (!launch) {
    console.error("launcher thin client belum disuntik (setThinClientLauncher)");
    return false;
  }
  // BG-12: tray sudah tampil sebelum daemon selesai `Deno.serve()`; klik pada
  // jeda itu tidak boleh men-spawn thin client — proses itu tidak menemukan
  // `instance.json` dan akan men-spawn daemon kedua.
  if (!readInstanceFile()) {
    console.warn("instance.json belum ada: window dibuka setelah daemon siap");
    return false;
  }
  if (focusRegisteredThinClients(thinClientStillAlive)) {
    console.warn("thin client masih hidup: window difokuskan, spawn dilewati");
    return false;
  }
  if (lastThinClientPid !== null && thinClientStillAlive(lastThinClientPid)) {
    requestThinClientShow();
    console.warn("thin client masih hidup: klik diabaikan", { pid: lastThinClientPid });
    return false;
  }
  const now = Date.now();
  const sinceLast = now - lastThinClientSpawn;
  if (lastThinClientSpawn > 0 && sinceLast < THIN_CLIENT_SPAWN_COOLDOWN_MS) {
    console.warn("thin client baru saja dibuka: klik diabaikan", { sinceMs: sinceLast });
    return false;
  }
  lastThinClientSpawn = now;
  const spawned = launch();
  if (spawned.pid === null) {
    lastThinClientSpawn = 0;
    lastThinClientPid = null;
    console.error("gagal membuka window thin client", { error: spawned.error });
    return false;
  }
  lastThinClientPid = spawned.pid;
  console.log("thin client di-spawn dari tray daemon", { pid: spawned.pid });
  return true;
}

/** Cap waktu spawn thin client terakhir (0 = belum pernah / gagal). */
let lastThinClientSpawn = 0;
/** PID thin client terakhir; spawn dilewati selama proses itu masih hidup. */
let lastThinClientPid: number | null = null;

/**
 * Menu tray daemon: **Show window** men-spawn thin client (bukan `showWindow`;
 * daemon tidak punya window), **Quit** mematikan proses daemon lewat
 * `forceProcessExit()` (sekaligus menghapus `instance.json`).
 */
function handleDaemonTrayAction(id?: string): void {
  switch (id) {
    case "show":
      openThinClientWindow();
      break;
    case "sessions":
      // BG-9: daftar sesi lewat popover panel; tanpa `attachPanel` tetap
      // membuka thin client (perilaku BG-7).
      if (toggleSessionsPanel()) break;
      openThinClientWindow();
      break;
    case "cancel":
      cancelAllChatRuns();
      refreshTrayChrome();
      break;
    case "quit":
      quitFromTray();
      break;
    default:
      if (id?.startsWith("chat:")) openThinClientWindow();
      // BG-11: daemon tidak punya window → dialog params dibuka thin client.
      else if (isTrayWorkflowMenuId(id)) {
        void handleTrayWorkflowAction(id, { allowWindow: false });
      }
      break;
  }
}

/**
 * BG-12: pasang ikon tray daemon **sedini mungkin** (sebelum `bootstrap()`).
 *
 * Ikon tray adalah satu-satunya indikator visual daemon — dan satu-satunya
 * jalan memulihkan window setelah ditutup — jadi ia tidak boleh menunggu
 * `bootstrap()` (SQLite + migrasi) dan `Deno.serve()` selesai: sebelumnya ikon
 * baru muncul setelah semuanya siap, sehingga saat aplikasi dibuka tray terlihat
 * "tidak pernah start". `main.ts` memanggil ini di awal proses daemon;
 * `ensureDaemonTray()` setelah listen memakai tray yang sama karena
 * `ensureTrayFor()` menyimpan `tray`/`trayCreating` (tidak ada tray ganda).
 */
export function warmDaemonTray(): void {
  if (!daemonMode) return;
  void ensureTrayFor(handleDaemonTrayAction);
}

/**
 * BG-7: tray untuk daemon headless — tanpa window, tray adalah satu-satunya
 * indikator visual daemon.
 *
 * Best-effort seperti tray mode `background`: `Deno.Tray` tidak ada, `trayId`
 * 0 (backend tanpa status area), atau ikon gagal dibaca → `false`, dan daemon
 * tetap hidup tanpa tray (matikan lewat `POST /api/instance/shutdown`).
 */
export function ensureDaemonTray(): Promise<boolean> {
  if (!daemonMode) return Promise.resolve(false);
  // BG-8: daemon tidak punya ikon Dock (`setDockVisible(false)` di `main.ts`),
  // tetapi listener `reopen` tetap dipasang supaya tidak pernah jatuh ke default
  // runtime ("tampilkan window tersembunyi terakhir") bila ikon Dock muncul.
  installDockReopen();
  return ensureTrayFor(handleDaemonTrayAction).then((created) => {
    if (!created) {
      console.warn("tray daemon tidak tersedia: Deno.Tray tidak ada atau ikon gagal dibaca");
      startBackgroundKeepAlive();
      return false;
    }
    startBackgroundKeepAlive();
    return true;
  });
}

/** Tampilkan window yang disembunyikan/di-minimize (menu tray, dock reopen). */
function showWindow(win: Deno.BrowserWindow): boolean {
  const api = windowApi(win);
  try {
    if (typeof api.show === "function") {
      api.show();
      try {
        api.focus?.();
      } catch {
        // fokus opsional: window sudah tampil
      }
    } else if (typeof api.focus === "function") {
      api.focus();
    } else {
      return false;
    }
  } catch {
    return false;
  }
  // BG-4: window terlihat lagi → akhir run tidak perlu dinotifikasi.
  setWindowHidden(false);
  stopBackgroundKeepAlive();
  refreshTrayChrome();
  return true;
}

/** Dipakai `POST /api/instance/open-window` (instance kedua meminta window tampil). */
export function showMainWindow(): boolean {
  return mainWindow ? showWindow(mainWindow) : false;
}

/**
 * BG-12: `true` bila window ini adalah window utama proses ini.
 *
 * Dipakai fallback start in-process (`main.ts`): splash yang terlanjur dibuat
 * hanya boleh disembunyikan bila `createMainWindow()` membuka window **lain**.
 * Kalau window splash dipakai ulang sebagai window utama, ia harus dibiarkan
 * terlihat.
 */
export function isCurrentMainWindow(win: Deno.BrowserWindow | null): boolean {
  return win !== null && win === mainWindow;
}

/**
 * BG-12: arahkan window thin client yang sudah tampil (splash) ke UI daemon.
 *
 * `main.ts` membuat window thin client lebih dulu supaya aplikasi terasa
 * langsung terbuka, padahal `Deno.serve` daemon baru hidup beberapa detik
 * kemudian. `createSecondaryWindow({ url })` sudah menavigasi window ke splash,
 * jadi URL aplikasi dipasang di sini setelah `instance.json` + `/api/health`
 * menjawab. `false` = runtime tidak punya `navigate()` (window dibiarkan apa
 * adanya; pemanggil tidak boleh melempar).
 */
export function navigateAppWindow(win: Deno.BrowserWindow, url: string): boolean {
  const api = windowApi(win);
  if (typeof api.navigate !== "function") return false;
  try {
    api.navigate(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * BG-12: sembunyikan window tanpa menutup proses. Dipakai saat splash yang
 * sudah terlanjur dibuat tidak jadi dipakai (mis. daemon gagal siap dan
 * aplikasi jatuh ke mode in-process yang membuka window sendiri).
 * Tidak pernah memanggil `close()` (denoland/deno#36119).
 */
export function hideAppWindow(win: Deno.BrowserWindow | null): boolean {
  if (!win) return false;
  const api = windowApi(win);
  if (typeof api.hide !== "function") return false;
  try {
    api.hide();
    return true;
  } catch {
    return false;
  }
}

/**
 * Timer selama window disembunyikan: menjaga runtime tetap hidup (window
 * terakhir tersembunyi + tidak ada async work = proses keluar) sekaligus
 * menyegarkan jumlah run di menu tray + badge Dock.
 */
function startBackgroundKeepAlive(): void {
  if (keepAliveTimer !== undefined) return;
  keepAliveTimer = setInterval(() => {
    refreshTrayChrome();
  }, BACKGROUND_KEEPALIVE_MS);
}

function stopBackgroundKeepAlive(): void {
  if (keepAliveTimer !== undefined) clearInterval(keepAliveTimer);
  keepAliveTimer = undefined;
}

/**
 * Sembunyikan window ke background (mode `background`).
 * `false` = tray belum/tidak tersedia → pemanggil jatuh ke `parkWindow`,
 * supaya tidak pernah ada proses tanpa window yang bisa dipulihkan.
 */
function canHideToTray(): boolean {
  if (tray) return true;
  // Thin client macOS: tray visual milik daemon, window tetap boleh di-hide.
  return isThinClientProcess() && usesNativeMacTrayIcon();
}

function backgroundWindow(win: Deno.BrowserWindow): boolean {
  if (!canHideToTray()) return false;
  const api = windowApi(win);
  if (typeof api.hide !== "function") return false;
  try {
    api.hide();
  } catch {
    return false;
  }
  setWindowHidden(true);
  startBackgroundKeepAlive();
  refreshTrayChrome();
  reapplyTrayIcon();
  setTimeout(reapplyTrayIcon, 300);
  return true;
}

/**
 * Satu keputusan untuk semua jalan "tutup aplikasi": X title bar
 * (`windowControl: close`), event `close` dari OS, dan `POST /quit`.
 *
 * Mengembalikan `true` bila proses **tetap hidup** (window diparkir atau
 * disembunyikan ke tray karena ada run chat yang berjalan), `false` bila proses
 * keluar.
 */
export function requestAppClose(options: { force?: boolean } = {}): boolean {
  // Thin client: menutup window menyembunyikan ke tray dan menjaga proses
  // (beserta ikon tray). Daemon tetap hidup. Quit sungguhan lewat tray / force.
  if (!options.force && isThinClientProcess() && mainWindow) {
    if (!tray && !usesNativeMacTrayIcon()) void ensureTray(mainWindow);
    if (backgroundWindow(mainWindow)) return true;
    if (parkWindow(mainWindow)) return true;
  }
  if (!options.force && mainWindow && shouldKeepProcessAlive()) {
    if (shouldBackgroundWindow()) {
      // Mode `background`: window disembunyikan (bukan minimize) dan tray yang
      // memulihkannya. Tray disiapkan malas di sini agar mode yang diubah live
      // dari Global Settings ikut berlaku tanpa restart.
      if (!tray) void ensureTray(mainWindow);
      if (backgroundWindow(mainWindow)) return true;
    }
    if (parkWindow(mainWindow)) return true;
  }
  forceProcessExit();
  return false;
}

/** Title-bar / IPC close: parkir bila ada run berjalan, kalau tidak keluar. */
function quitApplication(_win: Deno.BrowserWindow): boolean {
  requestAppClose();
  return true;
}

/**
 * `maximize()` native dipakai lebih dulu bila benar-benar mengubah ukuran;
 * fallback `setSize`/`setPosition` memakai hint `window.screen.avail*` dari
 * webview tetapi tidak pernah mengecilkan window.
 */
function toggleMaximize(
  win: Deno.BrowserWindow,
  hint: { width?: number; height?: number; x?: number; y?: number },
): boolean {
  const api = windowApi(win);
  if (typeof api.getSize !== "function") return false;

  try {
    const size = api.getSize();
    const pos = typeof api.getPosition === "function" ? api.getPosition() : [0, 0];
    const current: WindowGeometry = {
      width: size[0],
      height: size[1],
      x: pos[0],
      y: pos[1],
    };

    const hintW = finiteNumber(hint.width);
    const hintH = finiteNumber(hint.height);
    // Hint `screen.avail*` bisa lebih kecil dari window (mis. webview yang
    // melaporkan viewport, bukan layar). Maximize tidak boleh mengecilkan window.
    const targetW = Math.round(Math.max(current.width, hintW ?? DEFAULT_MAXIMIZED_WIDTH));
    const targetH = Math.round(Math.max(current.height, hintH ?? DEFAULT_MAXIMIZED_HEIGHT));
    const targetX = Math.round(finiteNumber(hint.x) ?? 0);
    const targetY = Math.round(finiteNumber(hint.y) ?? 0);

    const nearMax = Math.abs(current.width - targetW) < 48 &&
      Math.abs(current.height - targetH) < 48;

    if (maximizeRestore && nearMax) {
      if (typeof api.setSize !== "function") return false;
      api.setSize(maximizeRestore.width, maximizeRestore.height);
      if (
        typeof api.setPosition === "function" &&
        maximizeRestore.x !== undefined &&
        maximizeRestore.y !== undefined
      ) {
        api.setPosition(maximizeRestore.x, maximizeRestore.y);
      }
      maximizeRestore = null;
      return true;
    }

    // Utamakan `maximize()` native bila runtime menyediakannya: window manager
    // tahu batas kerja layar (taskbar/dock). Bila API ada tetapi tidak mengubah
    // ukuran (tidak didukung backend tertentu), jatuh ke jalur setSize.
    if (typeof api.maximize === "function") {
      try {
        api.maximize();
        const after = api.getSize();
        if (after[0] > current.width + 8 || after[1] > current.height + 8) {
          maximizeRestore = current;
          return true;
        }
      } catch {
        // fall through to setSize path
      }
    }

    if (typeof api.setSize !== "function") return false;
    maximizeRestore = current;
    if (typeof api.setPosition === "function") api.setPosition(targetX, targetY);
    api.setSize(targetW, targetH);
    return true;
  } catch {
    return false;
  }
}

function parseControlRequest(
  raw: unknown,
): { action: WindowAction; width?: number; height?: number; x?: number; y?: number } | null {
  if (typeof raw === "string") {
    if (!isWindowAction(raw)) return null;
    return { action: raw };
  }
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.action !== "string" || !isWindowAction(record.action)) return null;
  const out: {
    action: WindowAction;
    width?: number;
    height?: number;
    x?: number;
    y?: number;
  } = { action: record.action };
  const width = finiteNumber(record.width);
  const height = finiteNumber(record.height);
  const x = finiteNumber(record.x);
  const y = finiteNumber(record.y);
  if (width !== null) out.width = width;
  if (height !== null) out.height = height;
  if (x !== null) out.x = x;
  if (y !== null) out.y = y;
  return out;
}

/**
 * Jalankan aksi kontrol jendela dari webview.
 *
 * `close` memakai `Deno.exit` saja (hindari segfault programmatic close).
 * `maximize` memakai setSize ke hint layar dari webview. Tidak pernah melempar.
 */
function runWindowAction(
  win: Deno.BrowserWindow,
  request: WindowControlRequest,
): boolean {
  try {
    const parsed = parseControlRequest(request);
    if (!parsed) return false;
    const api = windowApi(win);
    if (parsed.action === "close") return quitApplication(win);
    if (parsed.action === "minimize") {
      if (typeof api.minimize !== "function") return false;
      api.minimize();
      return true;
    }
    return toggleMaximize(win, parsed);
  } catch {
    return false;
  }
}

/** Fallback bila webview tidak mengirim screen.avail*. */
const DEFAULT_MAXIMIZED_WIDTH = 1440;
const DEFAULT_MAXIMIZED_HEIGHT = 900;

/**
 * Pindahkan window saat user men-drag area kosong tab bar.
 *
 * Window tanpa title bar OS tidak punya pegangan drag, dan
 * `-webkit-app-region: drag` tidak terdokumentasi untuk webview Deno. Jadi
 * webview mengirim tiga fase (start/move/end) berisi koordinat kursor layar, dan
 * Deno memindahkan window dengan `setPosition()`: posisi akhir = posisi awal +
 * delta kursor.
 *
 * Delta dibatasi `MAX_DRAG_DELTA` per event supaya payload aneh (NaN, angka
 * raksasa dari webview yang dibajak) tidak melempar window keluar layar.
 */
function dragWindow(
  win: Deno.BrowserWindow,
  state: DragState,
  payload: { phase?: unknown; screenX?: unknown; screenY?: unknown },
): boolean {
  const phase = typeof payload.phase === "string" ? payload.phase : "";
  if (phase === "end") {
    state.active = false;
    return true;
  }

  const screenX = finiteNumber(payload.screenX);
  const screenY = finiteNumber(payload.screenY);
  if (screenX === null || screenY === null) return false;

  const api = windowApi(win);
  if (typeof api.setPosition !== "function") return false;

  try {
    if (phase === "start") {
      const origin = typeof api.getPosition === "function" ? api.getPosition() : [0, 0];
      state.active = true;
      state.startX = screenX;
      state.startY = screenY;
      state.windowX = origin[0];
      state.windowY = origin[1];
      return true;
    }
    if (phase !== "move" || !state.active) return false;
    const nextX = state.windowX + clampDelta(screenX - state.startX);
    const nextY = state.windowY + clampDelta(screenY - state.startY);
    api.setPosition(Math.round(nextX), Math.round(nextY));
    return true;
  } catch {
    return false;
  }
}

/**
 * Bungkus nilai primitif jadi `Promise` untuk handler `bind()`.
 *
 * Signature runtime `win.bind()` adalah
 * `(...args: any[]) => Promise<unknown>`, jadi handler **wajib** mengembalikan
 * Promise. Menulis `async` saja (tanpa `await`) juga lolos type-check tetapi
 * memicu `deno lint` rule `require-await`, jadi pembungkusan eksplisit lebih
 * disukai di sini.
 */
function resolved(value: boolean): Promise<boolean> {
  return Promise.resolve(value);
}

/**
 * Daftarkan seluruh binding webview → proses ini untuk satu window.
 *
 * Binding di Deno desktop bersifat **per-window**: `createSecondaryWindow()`
 * wajib mendaftarkan ulang semuanya, kalau tidak `chooseDirectory`,
 * `windowControl`, `windowDrag`, dsb. tidak ada di window itu.
 */
function attachWindowBindings(win: Deno.BrowserWindow, chrome: WindowChrome): void {
  const drag: DragState = { active: false, startX: 0, startY: 0, windowX: 0, windowY: 0 };

  win.bind("appInfo", () =>
    Promise.resolve({
      name: APP_NAME,
      version: "0.1.0",
      dataDir: appDataDir(),
      platform: Deno.build.os,
    }));

  /**
   * Pemilih folder native. Webview boleh mengirim judul + folder awal; keduanya
   * divalidasi/normalisasi di `dialogs.ts` (judul dipotong, folder awal hanya
   * dipakai bila ada).
   */
  win.bind(
    "chooseDirectory",
    (title: unknown, defaultPath: unknown) => pickDirectory(title, defaultPath),
  );

  win.bind(
    "checkDirectory",
    (path: unknown) => typeof path === "string" ? directoryExists(path) : resolved(false),
  );

  win.bind("setWindowTitle", (title: unknown) => {
    if (typeof title !== "string") return resolved(false);
    const next = title.trim().slice(0, MAX_TITLE);
    if (next.length === 0) return resolved(false);
    return resolved(applyNativeTitle(win, next));
  });

  /** Webview menanyakan chrome mana yang dirender + tombol window mana yang ada. */
  win.bind("windowCapabilities", () => Promise.resolve(readCapabilities(win, chrome)));

  /** Tombol minimize/close / double-click maximize di title bar (`frameless`). */
  win.bind("windowControl", (request: unknown) => {
    return resolved(runWindowAction(win, request as WindowControlRequest));
  });

  /** Drag window dari area kosong tab bar (semua gaya chrome). */
  win.bind("windowDrag", (payload: unknown) => {
    if (!payload || typeof payload !== "object") return resolved(false);
    return resolved(
      dragWindow(win, drag, payload as { phase?: unknown; screenX?: unknown; screenY?: unknown }),
    );
  });
}

/**
 * Konstruktor window dengan opsi creation-only (chrome + geometri tersimpan).
 *
 * Dipakai window utama dan window thin client (`createSecondaryWindow`) supaya
 * `frameless`/`transparentTitlebar` hanya ditulis di satu tempat: keduanya
 * opsi yang tidak bisa diubah setelah window dibuat.
 */
function constructWindow(
  title: string,
  chrome: WindowChrome,
  saved: WindowGeometry,
): Deno.BrowserWindow {
  return new Deno.BrowserWindow({
    title,
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    frameless: chrome.frameless,
    /**
     * Creation-only. Hanya dikirim saat memang dipakai (`overlay`): pada
     * `frameless` tidak ada title bar OS untuk dibuat transparan.
     */
    ...(chrome.transparentTitlebar ? { transparentTitlebar: true } : {}),
  });
}

/**
 * Pasang window ke proses ini: geometri, close handler, dan binding webview.
 * Navigasi ke URL aplikasi dilakukan pemanggil (`scheduleAppNavigation` untuk
 * server proses ini, `navigateWhenReady` untuk daemon pada mode thin client).
 */
function attachWindow(
  win: Deno.BrowserWindow,
  chrome: WindowChrome,
  saved: WindowGeometry,
  statePath: string,
): void {
  mainWindow = win;
  trackGeometry(win, statePath, saved);
  // REL-3: close dari OS juga harus menghormati run chat yang masih berjalan,
  // bukan hanya chrome frameless.
  exitWhenWindowCloses(win);
  attachWindowBindings(win, chrome);
  // BG-2: pada mode `background`, tray disiapkan sejak awal supaya penutupan
  // window yang pertama sudah bisa menyembunyikan window (bukan minimize).
  const thinClientOwnsTray = isThinClientProcess() && !usesNativeMacTrayIcon();
  if (chatBackgroundMode() === "background" || thinClientOwnsTray) void ensureTray(win);
  if (isThinClientProcess()) startBackgroundKeepAlive();
  // BG-8: badge + menu Dock + listener `reopen` hanya untuk proses yang punya
  // server sendiri; thin client menempel ke daemon sehingga tidak punya daftar
  // run sendiri. Thin client tetap butuh `reopen` setelah window disembunyikan.
  if (ownsInstanceFile) installDockChrome(win);
  else if (isThinClientProcess()) installDockReopen();
}

export function createMainWindow(options: { title: string }): Deno.BrowserWindow | null {
  // BG-5: daemon headless tidak punya window — jangan buat/daftarkan apa pun.
  if (daemonMode) return null;
  if (!isDesktopRuntime()) return null;

  const statePath = windowStatePath();
  const saved = readSavedGeometry(statePath);

  /**
   * Dedicated title bar (`TitleBar`) + tab strip. Supaya tidak ada bar judul
   * kedua dari OS:
   *
   * - Windows/Linux: `frameless: true` -> kontrol window dirender webview,
   * - macOS: `transparentTitlebar: true` -> traffic light native di atas title
   *   bar kustom (lihat `src/desktop/window-chrome.ts`).
   *
   * Creation-only options are ignored on the adopted startup window, so when
   * chrome needs `frameless` / `transparentTitlebar` we hide that window first
   * and open a second one (see `discardAdoptedStartupWindow`).
   *
   * Escape hatch: `LULLABY_FRAMED_WINDOW=1` (frame OS penuh) dan
   * `LULLABY_FRAMELESS_WINDOW=1` (paksa frameless di semua platform).
   */
  const chrome = resolveChrome();
  const needsCreationOnlyChrome = chrome.frameless || chrome.transparentTitlebar;
  const bootstrap = needsCreationOnlyChrome ? adoptStartupWindow() : null;

  const win = constructWindow(options.title, chrome, saved);

  if (needsCreationOnlyChrome) {
    if (bootstrap) keepBootstrapHidden(bootstrap, win);
    scheduleAppNavigation(win);
  }

  attachWindow(win, chrome, saved, statePath);
  return win;
}

/**
 * Window tambahan yang menempel ke server **proses lain** (BG-5 thin client).
 *
 * Proses thin client tidak pernah `Deno.serve`: window memuat
 * `http://127.0.0.1:<port>/` milik daemon (alamat dari `instance.json`), dan
 * cookie sesi ikut didapat dari respons HTML daemon — tidak ada server, SQLite,
 * atau penulis kedua di proses ini. Binding webview didaftarkan ulang di sini
 * karena `win.bind()` bersifat per-window.
 *
 * Mengembalikan `null` bila mode daemon (daemon tidak boleh punya window) atau
 * runtime bukan desktop.
 */
export function createSecondaryWindow(
  options: { url: string; title?: string },
): Deno.BrowserWindow | null {
  // BG-5: daemon tidak punya window sama sekali.
  if (daemonMode) return null;
  if (!isDesktopRuntime()) return null;
  const url = options.url.trim();
  if (!url) return null;

  const statePath = windowStatePath();
  const saved = readSavedGeometry(statePath);
  const chrome = resolveChrome();
  const needsCreationOnlyChrome = chrome.frameless || chrome.transparentTitlebar;
  const bootstrap = needsCreationOnlyChrome ? adoptStartupWindow() : null;

  const win = constructWindow(options.title ?? APP_NAME, chrome, saved);
  if (needsCreationOnlyChrome && bootstrap) keepBootstrapHidden(bootstrap, win);

  attachWindow(win, chrome, saved, statePath);
  // Thin client: URL milik proses lain (daemon), jadi tidak lewat serveAppUrl().
  navigateWhenReady(win, () => url, 100);
  return win;
}
