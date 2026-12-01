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

/**
 * Bagian API window yang dipakai di sini, sengaja longgar.
 *
 * Dokumentasi resmi (`docs.deno.com/runtime/desktop/windows/`) memuat
 * `setTitle()`, `getSize()`, dan `getPosition()`. Cast ini tetap dipakai supaya
 * berkas ini **juga** lolos `deno check --desktop` pada type lib yang lebih tua
 * dari dokumentasi, dan supaya fitur opsional (judul, geometri) tidak pernah
 * membuat aplikasi gagal start: setiap panggilan dijaga `typeof` + `try/catch`.
 */
type WindowApi = {
  setTitle?: (value: string) => void;
  getSize?: () => [number, number];
  getPosition?: () => [number, number];
};

/** Jendela yang belum ada project-nya tetap butuh judul yang masuk akal. */
const APP_NAME = "Lullaby";

function windowApi(win: Deno.BrowserWindow): WindowApi {
  return win as unknown as WindowApi;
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

export function createMainWindow(options: { title: string }): Deno.BrowserWindow | null {
  if (!isDesktopRuntime()) return null;

  const statePath = windowStatePath();
  const saved = readSavedGeometry(statePath);

  const win = new Deno.BrowserWindow({
    title: options.title,
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    /**
     * macOS: titlebar transparan supaya bar HTML 36 px (`web/src/titlebar.css`,
     * inset 78 px untuk traffic light) menyatu dengan window.
     *
     * Opsi ini creation-only dan tidak dipakai di Windows/Linux: di sana jendela
     * tetap memakai frame native, sehingga bar HTML tampil **di bawah** title bar
     * OS. Lihat `docs/features/desktop-window.md` (matriks platform + alasan
     * `frameless` belum dipakai: belum ada API minimize/maximize yang
     * terdokumentasi untuk menggantikan tombol window native).
     */
    transparentTitlebar: Deno.build.os === "darwin",
  });

  trackGeometry(win, statePath, saved);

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

  return win;
}
