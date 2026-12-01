import { appDataDir, windowStatePath } from "../core/paths.ts";
import { directoryExists, pickDirectory } from "./dialogs.ts";
import {
  parseGeometry,
  sameGeometry,
  serializeGeometry,
  type WindowGeometry,
} from "./window-state.ts";

export function isDesktopRuntime(): boolean {
  return typeof Deno.BrowserWindow === "function";
}

/** Batas panjang judul window (window manager memotong jauh di bawah ini). */
const MAX_TITLE = 200;

/** Jeda penulisan geometri: `resize`/`move` memicu puluhan event per detik. */
const SAVE_DEBOUNCE_MS = 400;

/** Lingkungan untuk kembali ke frame OS (mis. saat butuh tombol window bawaan). */
const FRAMED_WINDOW_ENV = "LULLABY_FRAMED_WINDOW";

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
  frameless: boolean;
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
 * tetapi **tidak** memuat `minimize()`/`maximize()`. Cast ini membuat berkas ini
 * tetap lolos `deno check --desktop` pada type lib mana pun, dan setiap fitur
 * opsional dijaga `typeof` + `try/catch` supaya tidak pernah menggagalkan start:
 * kapabilitas dilaporkan apa adanya, webview menyembunyikan tombol yang tidak
 * didukung.
 */
type WindowApi = {
  setTitle?: (value: string) => void;
  getSize?: () => [number, number];
  getPosition?: () => [number, number];
  setPosition?: (x: number, y: number) => void;
  minimize?: () => void;
  maximize?: () => void;
};

/** Jendela yang belum ada project-nya tetap butuh judul yang masuk akal. */
const APP_NAME = "Lullaby";

function windowApi(win: Deno.BrowserWindow): WindowApi {
  return win as unknown as WindowApi;
}

/**
 * Apakah user minta frame OS kembali (`LULLABY_FRAMED_WINDOW=1`).
 *
 * `frameless` hanya bisa diset saat window dibuat, jadi keputusan ini harus
 * diambil sebelum konstruksi. Default: frameless (title bar kustom di tab bar).
 */
function framedWindowRequested(): boolean {
  try {
    const value = Deno.env.get(FRAMED_WINDOW_ENV);
    if (!value) return false;
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes";
  } catch {
    // Tidak ada izin env: anggap default (frameless).
    return false;
  }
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

/** Kapabilitas nyata window ini (frameless + API yang tersedia). */
function readCapabilities(win: Deno.BrowserWindow, frameless: boolean): WindowCapabilities {
  const api = windowApi(win);
  return {
    frameless,
    minimize: typeof api.minimize === "function",
    maximize: typeof api.maximize === "function",
    close: typeof win.close === "function",
  };
}

/**
 * Jalankan aksi kontrol jendela dari webview.
 *
 * `close` selalu tersedia (terdokumentasi). `minimize`/`maximize` **tidak** ada
 * di dokumentasi, jadi hanya dijalankan bila runtime memang menyediakannya;
 * kalau tidak, kembalikan `false` dan tombolnya tidak pernah dirender
 * (`windowCapabilities`). Tidak pernah melempar: window yang sudah ditutup bukan
 * error yang perlu sampai ke UI.
 */
function runWindowAction(win: Deno.BrowserWindow, action: WindowAction): boolean {
  try {
    const api = windowApi(win);
    if (action === "close") {
      win.close();
      return true;
    }
    if (action === "minimize") {
      if (typeof api.minimize !== "function") return false;
      api.minimize();
      return true;
    }
    if (typeof api.maximize !== "function") return false;
    api.maximize();
    return true;
  } catch {
    return false;
  }
}

/**
 * Pindahkan window saat user men-drag area kosong tab bar.
 *
 * Window `frameless` tidak punya title bar OS, dan `-webkit-app-region: drag`
 * tidak terdokumentasi untuk webview Deno. Jadi webview mengirim tiga fase
 * (start/move/end) berisi koordinat kursor layar, dan Deno memindahkan window
 * dengan `setPosition()`: posisi akhir = posisi awal + delta kursor.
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

export function createMainWindow(options: { title: string }): Deno.BrowserWindow | null {
  if (!isDesktopRuntime()) return null;

  const statePath = windowStatePath();
  const saved = readSavedGeometry(statePath);

  /**
   * `frameless: true` (default) = title bar OS dihapus dan digantikan chrome di
   * tab bar: `web/src/components/TabBarChrome.tsx` (chat, focus, minimize,
   * close) + area drag di `TabStrip` yang memanggil binding `windowDrag`.
   *
   * Konsekuensinya jujur dicatat di `docs/features/desktop-window.md`:
   * `minimize()`/`maximize()` tidak ada di API terdokumentasi, jadi tombolnya
   * hanya muncul bila runtime menyediakannya. Untuk kembali ke frame OS:
   * `LULLABY_FRAMED_WINDOW=1 deno task dev`.
   */
  const frameless = !framedWindowRequested();

  const win = new Deno.BrowserWindow({
    title: options.title,
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    frameless,
    /**
     * `transparentTitlebar` hanya relevan untuk window ber-frame macOS
     * (creation-only). Pada mode frameless tidak ada title bar untuk dibuat
     * transparan, jadi opsi ini tidak dikirim.
     */
    ...(frameless ? {} : { transparentTitlebar: Deno.build.os === "darwin" }),
  });

  trackGeometry(win, statePath, saved);

  const drag: DragState = { active: false, startX: 0, startY: 0, windowX: 0, windowY: 0 };

  win.bind("appInfo", () =>
    Promise.resolve({
      name: APP_NAME,
      version: "0.1.0",
      dataDir: appDataDir(),
      platform: Deno.build.os,
    }));

  win.bind("chooseDirectory", () => pickDirectory());

  win.bind(
    "checkDirectory",
    async (path: unknown) => typeof path === "string" ? await directoryExists(path) : false,
  );

  /**
   * Handler `bind()` **wajib** mengembalikan `Promise`, karena signature runtime
   * adalah `(...args: any[]) => Promise<unknown>`. Mengembalikan `boolean` gagal
   * type-check dengan `TS2345: Type 'boolean' is not assignable to type
   * 'Promise<unknown>'`, jadi fungsinya `async` dan `false` otomatis dibungkus.
   */
  win.bind("setWindowTitle", async (title: unknown) => {
    if (typeof title !== "string") return false;
    const next = title.trim().slice(0, MAX_TITLE);
    if (next.length === 0) return false;
    return applyNativeTitle(win, next);
  });

  /** Webview menanyakan tombol window mana yang boleh dirender. */
  win.bind("windowCapabilities", async () => readCapabilities(win, frameless));

  /** Tombol minimize/close di chrome tab bar. */
  win.bind("windowControl", async (action: unknown) => {
    if (typeof action !== "string" || !isWindowAction(action)) return false;
    return runWindowAction(win, action);
  });

  /** Drag window frameless dari area kosong tab bar. */
  win.bind("windowDrag", async (payload: unknown) => {
    if (!payload || typeof payload !== "object") return false;
    return dragWindow(win, drag, payload as { phase?: unknown; screenX?: unknown; screenY?: unknown });
  });

  return win;
}
