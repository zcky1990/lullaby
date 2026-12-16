import { clearInstanceFile } from "../core/instance.ts";
import { appDataDir, windowStatePath } from "../core/paths.ts";
import {
  activeChatRunCount,
  cancelAllChatRuns,
  chatBackgroundMode,
  setWindowHidden,
  shouldBackgroundWindow,
  shouldKeepProcessAlive,
} from "../server/chat/background.ts";
import { directoryExists, pickDirectory } from "./dialogs.ts";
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

/** Batas panjang judul window (window manager memotong jauh di bawah ini). */
const MAX_TITLE = 200;

/** Jeda penulisan geometri: `resize`/`move` memicu puluhan event per detik. */
const SAVE_DEBOUNCE_MS = 400;

/** Lingkungan untuk kembali ke frame OS penuh (mis. saat butuh tombol window bawaan). */
const FRAMED_WINDOW_ENV = "LULLABY_FRAMED_WINDOW";

/** Lingkungan untuk memaksa `frameless` di semua platform (lihat window-chrome.ts). */
const FRAMELESS_WINDOW_ENV = "LULLABY_FRAMELESS_WINDOW";

/** Lingkungan untuk menunjuk berkas PNG ikon tray (default: icons/lullaby-512.png). */
const TRAY_ICON_ENV = "LULLABY_TRAY_ICON";

/** Jeda penyegaran menu tray selama window disembunyikan (sekaligus keepalive). */
const BACKGROUND_KEEPALIVE_MS = 30_000;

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
  setIcon?: (bytes: Uint8Array) => void;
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
 */
export function forceProcessExit(delayMs = 20): void {
  if (processExiting) return;
  processExiting = true;
  if (ownsInstanceFile) clearInstanceFile();
  setTimeout(() => {
    try {
      Deno.exit(0);
    } catch {
      // ignore
    }
  }, delayMs);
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
/* Tray icon (BG-2) + tray daemon (BG-7)                                       */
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

function trayConstructor(): (new () => TrayApi) | null {
  const ctor = (Deno as unknown as { Tray?: unknown }).Tray;
  return typeof ctor === "function" ? (ctor as new () => TrayApi) : null;
}

/**
 * Ikon tray (PNG). Kandidat pertama bisa di-override lewat `LULLABY_TRAY_ICON`;
 * sisanya path relatif cwd dan relatif modul ini (dev). Gagal baca = `null`
 * → tray dianggap tidak tersedia (window tidak akan di-hide).
 */
async function readTrayIcon(): Promise<Uint8Array | null> {
  const candidates: string[] = [];
  try {
    const override = Deno.env.get(TRAY_ICON_ENV)?.trim();
    if (override) candidates.push(override);
  } catch {
    // tanpa izin env: pakai kandidat bawaan
  }
  candidates.push("icons/lullaby-512.png");
  try {
    const { pathname } = new URL("../../icons/lullaby-512.png", import.meta.url);
    candidates.push(decodeURIComponent(Deno.build.os === "windows" ? pathname.slice(1) : pathname));
  } catch {
    // import.meta.url tidak bisa di-resolve (mis. binary): lewati
  }
  for (const path of candidates) {
    try {
      return await Deno.readFile(path);
    } catch {
      // coba kandidat berikutnya
    }
  }
  return null;
}

/** Menu tray: Show window / Running sessions (n) / Cancel all runs / Quit. */
function trayMenuItems(): unknown[] {
  const count = activeChatRunCount();
  return [
    { item: { label: "Show window", id: "show", enabled: true } },
    { item: { label: `Running sessions (${count})`, id: "sessions", enabled: count > 0 } },
    "separator",
    { item: { label: "Cancel all runs", id: "cancel", enabled: count > 0 } },
    "separator",
    { item: { label: "Quit", id: "quit", enabled: true } },
  ];
}

function refreshTrayMenu(): void {
  try {
    tray?.setMenu?.(trayMenuItems());
  } catch {
    // menu tray gagal diperbarui: jangan pernah melempar dari timer
  }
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
    created.setIcon?.(icon);
    created.setTooltip?.(APP_NAME);
    created.setMenu?.(trayMenuItems());
    created.addEventListener?.("menuclick", (event) => {
      action(event?.detail?.id);
    });
    tray = created;
    return created;
  } catch {
    return null;
  }
}

/** Satu tray per proses: pemanggil pertama menentukan handler menunya. */
function ensureTrayFor(action: TrayAction): Promise<TrayApi | null> {
  if (tray) return Promise.resolve(tray);
  if (!trayCreating) {
    trayCreating = createTray(action).catch(() => null).finally(() => {
      trayCreating = null;
    });
  }
  return trayCreating;
}

/** Tray dibuat malas: hanya saat mode `background` benar-benar dipakai. */
function ensureTray(win: Deno.BrowserWindow): Promise<TrayApi | null> {
  return ensureTrayFor((id) => handleTrayMenuAction(win, id));
}

function handleTrayMenuAction(win: Deno.BrowserWindow, id?: string): void {
  switch (id) {
    case "show":
    case "sessions":
      showWindow(win);
      break;
    case "cancel":
      cancelAllChatRuns();
      refreshTrayMenu();
      break;
    case "quit":
      forceProcessExit();
      break;
    default:
      break;
  }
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
 */
function openThinClientWindow(): boolean {
  const launch = thinClientLauncher;
  if (!launch) {
    console.error("launcher thin client belum disuntik (setThinClientLauncher)");
    return false;
  }
  const spawned = launch();
  if (spawned.pid === null) {
    console.error("gagal membuka window thin client", { error: spawned.error });
    return false;
  }
  console.log("thin client di-spawn dari tray daemon", { pid: spawned.pid });
  return true;
}

/**
 * Menu tray daemon: **Show window** men-spawn thin client (bukan `showWindow`;
 * daemon tidak punya window), **Quit** mematikan proses daemon lewat
 * `forceProcessExit()` (sekaligus menghapus `instance.json`).
 */
function handleDaemonTrayAction(id?: string): void {
  switch (id) {
    case "show":
    case "sessions":
      openThinClientWindow();
      break;
    case "cancel":
      cancelAllChatRuns();
      refreshTrayMenu();
      break;
    case "quit":
      forceProcessExit();
      break;
    default:
      break;
  }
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
  return ensureTrayFor(handleDaemonTrayAction).then((created) => {
    if (!created) {
      console.warn("tray daemon tidak tersedia: daemon jalan tanpa indikator visual");
      return false;
    }
    // Jumlah run di menu tray harus ikut segar; timer ini juga menahan event
    // loop tetap hidup (sama seperti mode `background`).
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
  refreshTrayMenu();
  return true;
}

/** Dipakai `POST /api/instance/open-window` (instance kedua meminta window tampil). */
export function showMainWindow(): boolean {
  return mainWindow ? showWindow(mainWindow) : false;
}

/**
 * Timer selama window disembunyikan: menjaga runtime tetap hidup (window
 * terakhir tersembunyi + tidak ada async work = proses keluar) sekaligus
 * menyegarkan jumlah run di menu tray.
 */
function startBackgroundKeepAlive(): void {
  if (keepAliveTimer !== undefined) return;
  keepAliveTimer = setInterval(() => {
    refreshTrayMenu();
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
function backgroundWindow(win: Deno.BrowserWindow): boolean {
  if (!tray) return false;
  const api = windowApi(win);
  if (typeof api.hide !== "function") return false;
  try {
    api.hide();
  } catch {
    return false;
  }
  setWindowHidden(true);
  startBackgroundKeepAlive();
  refreshTrayMenu();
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
  if (chatBackgroundMode() === "background") void ensureTray(win);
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
