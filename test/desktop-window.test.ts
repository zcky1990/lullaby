import { equal, ok } from "node:assert/strict";

/**
 * Penjaga sumber `src/desktop/window.ts`.
 *
 * Berkas ini tidak bisa diuji secara fungsional: `Deno.BrowserWindow` hanya ada
 * di runtime desktop (`deno task dev` / `deno task build`), sehingga `deno test`
 * biasa tidak bisa membuat window. Dua kesalahan type-check yang pernah terjadi
 * di sini hanya muncul pada `deno check --desktop`, jadi invariant-nya dikunci
 * lewat pembacaan sumber supaya `deno task test` memberi umpan balik lebih awal:
 *
 * 1. `TS2322` - handle `setTimeout` ditulis `number`, padahal pada type lib yang
 *    ikut memuat `@types/node` hasilnya `Timeout`.
 * 2. `TS2345` - handler `win.bind()` mengembalikan `boolean`, padahal signature
 *    runtime menuntut `Promise<unknown>`.
 *
 * Tambahan (title bar kustom): gaya title bar dipilih `resolveWindowChrome`
 * (`src/desktop/window-chrome.ts`), bukan boolean `frameless` yang ditulis di
 * berkas ini, dan kontrol window yang dirender webview hanya untuk gaya
 * `frameless` - lihat `docs/features/desktop-window.md`.
 */

function readWindowSource(): string {
  return Deno.readTextFileSync(new URL("../src/desktop/window.ts", import.meta.url));
}

function readChromeSource(): string {
  return Deno.readTextFileSync(new URL("../src/desktop/window-chrome.ts", import.meta.url));
}

/** Potongan sumber setelah `win.bind(`, satu entri per binding. */
function bindBlocks(source: string): string[] {
  return source.split("win.bind(").slice(1).map((part) => part.slice(0, 500));
}

Deno.test("window.ts: handle timer diturunkan dari setTimeout, bukan number", () => {
  const source = readWindowSource();
  ok(
    source.includes("ReturnType<typeof setTimeout>"),
    "handle timer harus memakai ReturnType<typeof setTimeout> agar cocok dengan type lib apa pun",
  );
  equal(
    /let\s+timer\s*:\s*number/.test(source),
    false,
    "timer bertipe number memicu TS2322 pada type lib yang mengembalikan Timeout",
  );
});

Deno.test("window.ts: tidak ada handler bind yang mengembalikan boolean literal", () => {
  const source = readWindowSource();
  const blocks = bindBlocks(source);
  ok(blocks.length >= 5, `harus ada minimal 5 binding, ditemukan ${blocks.length}`);
  for (const block of blocks) {
    const name = block.match(/^\s*"([a-zA-Z]+)"/)?.[1] ?? "?";
    ok(
      /=>\s*(true|false)\s*[,;)]/.test(block) === false,
      `handler ${name} mengembalikan boolean: bind() menuntut Promise (TS2345)`,
    );
  }
});

Deno.test("window.ts: binding setWindowTitle mengembalikan Promise dan memvalidasi input", () => {
  const block = bindBlocks(readWindowSource()).find((part) => part.startsWith('"setWindowTitle"'));
  ok(block, "binding setWindowTitle harus ada");
  // Handler dibungkus `resolved()` (Promise.resolve) - bukan `async` tanpa await,
  // karena `deno lint` rule `require-await` menolak bentuk itu.
  ok(
    block.includes("resolved(") || block.includes("Promise.resolve"),
    "handler harus mengembalikan Promise (bind menuntut Promise<unknown>)",
  );
  ok(block.includes('typeof title !== "string"'), "input non-string harus ditolak");
  ok(block.includes("applyNativeTitle"), "penulisan judul lewat helper yang dijaga try/catch");
});

Deno.test("window.ts: creation-only chrome memakai bootstrap bury + window kedua", () => {
  const source = readWindowSource();
  const constructions = source.match(/new Deno\.BrowserWindow\(/g) ?? [];
  equal(
    constructions.length,
    3,
    "chrome: adopsi + window baru; daemon: adopsi startup untuk hide tanpa navigate about:blank",
  );
  ok(source.includes("adoptStartupWindow"), "harus mengadopsi window startup ber-frame");
  ok(source.includes("hideBootstrapWindow"), "bootstrap di-hide (bukan close)");
  ok(source.includes("keepBootstrapHidden"), "bootstrap ditekan saat serve start");
  ok(source.includes("needsCreationOnlyChrome"), "hanya saat frameless/overlay");
  ok(source.includes("scheduleAppNavigation"), "window kedua wajib di-navigate manual");
  ok(source.includes("exitWhenWindowCloses"), "OS close → Deno.exit");
  ok(source.includes("about:blank"), "bootstrap dinavigasi menjauh dari app UI");
  ok(source.includes("export function forceProcessExit"), "quit diekspos untuk /quit");
});

Deno.test("window.ts: fitur opsional dijaga typeof sebelum dipanggil", () => {
  const source = readWindowSource();
  // setTitle/getSize/getPosition/setPosition bisa tidak ada pada type lib lebih tua.
  ok(source.includes('typeof api.setTitle !== "function"'));
  ok(source.includes('typeof api.getSize !== "function"'));
  ok(source.includes('typeof api.getPosition === "function"'));
  ok(source.includes('typeof api.setPosition !== "function"'));
});

Deno.test("window.ts: judul dan geometri tidak boleh menggagalkan start aplikasi", () => {
  const source = readWindowSource();
  // Setiap akses ke berkas state / API native dibungkus try/catch (best-effort).
  const guards = source.match(/try\s*\{/g) ?? [];
  ok(guards.length >= 3, "baca/tulis state dan panggilan API native harus dijaga try/catch");
  ok(source.includes("readSavedGeometry"), "geometri dibaca saat start");
  ok(source.includes("trackGeometry"), "geometri dilacak lewat event resize/move/close");
});

Deno.test("window.ts: gaya title bar dari kebijakan platform (title bar kustom)", () => {
  const source = readWindowSource();
  const chrome = readChromeSource();
  ok(source.includes("resolveWindowChrome("), "keputusan chrome lewat modul kebijakan murni");
  ok(source.includes("frameless: chrome.frameless"), "frameless dikirim ke konstruktor");
  ok(
    source.includes("chrome.transparentTitlebar ? { transparentTitlebar: true } : {}"),
    "transparentTitlebar (creation-only) hanya dikirim saat gaya overlay",
  );
  ok(source.includes("LULLABY_FRAMED_WINDOW"), "harus ada env untuk kembali ke frame OS");
  ok(source.includes("LULLABY_FRAMELESS_WINDOW"), "harus ada env untuk memaksa frameless");
  // Creation-only: opsi ini tidak boleh diubah setelah window dibuat.
  equal(
    /win\.(setFrameless|frameless)\s*\(/.test(source),
    false,
    "frameless hanya bisa diset saat konstruksi",
  );
  equal(
    /win\.(setTransparentTitlebar|transparentTitlebar)\s*\(/.test(source),
    false,
    "transparentTitlebar hanya bisa diset saat konstruksi",
  );
  // Default platform: Windows/Linux frameless, macOS title bar transparan.
  ok(chrome.includes('options.os === "darwin"'), "macOS punya perlakuan sendiri");
  ok(chrome.includes('style: "overlay"'), "macOS memakai title bar transparan");
  ok(chrome.includes('style: "frameless"'), "Windows/Linux memakai frameless");
});

Deno.test("window.ts: kontrol jendela & drag dijaga kapabilitas", () => {
  const source = readWindowSource();
  ok(source.includes('win.bind("windowCapabilities"'), "webview harus bisa menanyakan kapabilitas");
  ok(source.includes('win.bind("windowControl"'), "binding windowControl harus ada");
  ok(
    source.includes('win.bind("windowDrag"'),
    "binding windowDrag harus ada (drag butuh setPosition)",
  );
  ok(source.includes("parseControlRequest"), "payload string/objek harus divalidasi");
  ok(source.includes("isWindowAction"), "aksi harus ada di daftar putih");
  ok(source.includes("runWindowAction"), "eksekusi aksi lewat helper yang dijaga try/catch");
  ok(
    source.includes('typeof api.minimize !== "function"'),
    "minimize() tidak terdokumentasi: guard",
  );
  ok(source.includes("toggleMaximize"), "maximize lewat setSize + hint layar");
  ok(source.includes("quitApplication"), "tombol X memakai quitApplication");
  ok(source.includes("forceProcessExit"), "close = Deno.exit, tanpa win.close/hide");
  ok(
    !/^[^/\n]*\bwin\.close\s*\(/m.test(
      source.split("\n").filter((l) => !l.trim().startsWith("*") && !l.trim().startsWith("//"))
        .join("\n"),
    ),
    "jangan panggil win.close() di kode aktif (segfault macOS webview)",
  );
  // Tombol window milik webview hanya pada gaya frameless (lainnya digambar OS).
  ok(
    source.includes('const custom = chrome.style === "frameless";'),
    "kontrol window kustom hanya untuk gaya frameless",
  );
  ok(source.includes("titlebar: chrome.style"), "gaya title bar dilaporkan ke webview");
});

Deno.test("window.ts: drag window memakai setPosition dan membatasi delta", () => {
  const source = readWindowSource();
  ok(source.includes("api.setPosition("), "drag harus memindahkan window lewat setPosition");
  ok(source.includes("MAX_DRAG_DELTA"), "delta per event harus dibatasi");
  ok(source.includes('phase === "end"'), "fase end harus mereset state drag");
  ok(source.includes("Number.isFinite"), "koordinat non-finite harus ditolak");
});

/**
 * Regresi double-click title bar (LOCAL-C7E1A4 rev. 3).
 *
 * `toggleMaximize` dulu memakai hint layar apa adanya dan hanya memakai
 * `maximize()` native bila webview tidak mengirim hint (padahal webview selalu
 * mengirim), sehingga:
 * - hint yang lebih kecil dari window bisa **mengecilkan** window saat maximize,
 * - API native yang tersedia tidak pernah dipakai.
 */
Deno.test("window.ts: maximize memakai API native bila ada dan tidak mengecilkan window", () => {
  const source = readWindowSource();
  ok(source.includes("finiteNumber(hint.width)"), "hint lebar wajib divalidasi");
  ok(source.includes("finiteNumber(hint.height)"), "hint tinggi wajib divalidasi");
  ok(source.includes("Math.round(finiteNumber(hint.x) ?? 0)"), "posisi hint divalidasi");
  ok(
    source.includes("Math.max(current.width, hintW ?? DEFAULT_MAXIMIZED_WIDTH)"),
    "hint yang lebih kecil tidak boleh mengecilkan lebar window",
  );
  ok(
    source.includes("Math.max(current.height, hintH ?? DEFAULT_MAXIMIZED_HEIGHT)"),
    "hint yang lebih kecil tidak boleh mengecilkan tinggi window",
  );
  ok(
    source.includes('typeof api.maximize === "function"'),
    "API native maximize diprobe lebih dulu (tidak terdokumentasi, bisa ada)",
  );
  ok(
    source.includes("maximizeRestore = current;"),
    "geometri sebelum maximize disimpan untuk restore klik ganda berikutnya",
  );
});

/**
 * REL-3: menutup window saat masih ada run chat berjalan hanya **memarkir**
 * window (minimize/hide) supaya run bisa selesai; proses hanya keluar kalau
 * tidak ada run aktif atau pengguna memaksa (`/quit?force=1`).
 */
Deno.test("window.ts: close memarkir window saat masih ada run chat berjalan (REL-3)", () => {
  const source = readWindowSource();
  ok(source.includes("requestAppClose"), "satu titik keputusan untuk semua jalan quit");
  ok(
    source.includes("shouldKeepProcessAlive"),
    "kebijakan keep-alive dibaca dari lapisan server (src/server/chat/background.ts)",
  );
  ok(
    source.includes("event.preventDefault()"),
    "event close harus dibatalkan supaya window tidak benar-benar ditutup",
  );

  const start = source.indexOf("function exitWhenWindowCloses");
  ok(start > 0, "exitWhenWindowCloses harus ada");
  const block = source.slice(start, start + 400);
  ok(block.includes("requestAppClose"), "close OS lewat requestAppClose");
  ok(
    !block.includes("forceProcessExit"),
    "close OS tidak boleh langsung forceProcessExit (run akan terbunuh)",
  );
  ok(
    source.includes("mainWindow = win"),
    "window utama harus didaftarkan agar /quit bisa memarkirnya",
  );
  ok(
    source.includes("function parkWindow"),
    "parkir window: minimize dulu, hide sebagai fallback",
  );
  ok(
    source.includes("let force") || source.includes("options.force"),
    "harus ada jalan keluar paksa (quit anyway)",
  );
});

/**
 * BG-2: mode `background` = window disembunyikan ke tray, bukan minimize.
 *
 * Tray tidak ada di semua backend/OS, jadi tray yang gagal dibuat (`null`) harus
 * jatuh ke `parkWindow` — jangan pernah `hide()` tanpa tray, karena window yang
 * tidak terlihat tidak bisa dipulihkan.
 */
Deno.test("window.ts: mode background menyembunyikan window ke tray (BG-2)", () => {
  const source = readWindowSource();
  ok(source.includes("shouldBackgroundWindow"), "keputusan background dari background.ts");
  ok(source.includes("chatBackgroundMode()"), "mode dibaca untuk menyiapkan tray saat start");
  ok(source.includes(".Tray"), "tray dibuat lewat Deno.Tray (dijaga typeof)");
  ok(source.includes('typeof ctor === "function"'), "Deno.Tray bisa tidak ada di type lib");
  ok(
    source.includes("trayId === 0"),
    "trayId 0 = backend tanpa status area → tray dianggap tidak ada",
  );
  ok(source.includes("function createTray"), "pembuatan tray lewat helper yang dijaga try/catch");
  ok(source.includes("function ensureTray"), "tray dibuat malas (hanya saat mode background)");
  ok(source.includes("function backgroundWindow"), "penyembunyian window ke background");
  ok(source.includes("function canHideToTray"), "hide ke tray dijaga helper");
  ok(
    source.includes("if (!canHideToTray()) return false;"),
    "tanpa tray: jangan hide window (tidak ada cara memulihkannya)",
  );
  ok(source.includes("function showWindow"), "tray harus bisa menampilkan window kembali");
  ok(source.includes("export function showMainWindow"), "dipakai POST /api/instance/open-window");
  ok(source.includes("Show window"), "menu tray: Show window");
  ok(source.includes("Running sessions ("), "menu tray: jumlah run berjalan");
  ok(source.includes("Cancel all runs"), "menu tray: batalkan semua run");
  ok(source.includes("cancelAllChatRuns"), "cancel all memakai kebijakan server");
  ok(source.includes("startBackgroundKeepAlive"), "timer keepalive menjaga runtime tetap hidup");
  ok(source.includes("stopBackgroundKeepAlive"), "timer dihentikan saat window tampil lagi");

  const requestStart = source.indexOf("export function requestAppClose");
  ok(requestStart > 0, "requestAppClose harus ada");
  const requestBlock = source.slice(requestStart, requestStart + 1100);
  ok(requestBlock.includes("shouldBackgroundWindow()"), "mode background dicek lebih dulu");
  ok(requestBlock.includes("backgroundWindow(mainWindow)"), "coba sembunyikan ke tray");
  ok(requestBlock.includes("parkWindow(mainWindow)"), "fallback REL-3 kalau tray tidak ada");
});

/** BG-3: penanda instance dihapus saat proses keluar supaya tidak jadi berkas basi. */
Deno.test("window.ts: exit menghapus instance.json", () => {
  const source = readWindowSource();
  const start = source.indexOf("export function forceProcessExit");
  ok(start > 0, "forceProcessExit harus ada");
  const block = source.slice(start, start + 500);
  ok(block.includes("clearInstanceFile()"), "instance.json dihapus sebelum Deno.exit");
});
