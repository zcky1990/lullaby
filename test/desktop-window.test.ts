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
 * Tambahan (kontrol jendela `frameless`): `close`/`minimize`/`maximize` dan drag
 * window harus dijaga kapabilitas, karena `minimize()`/`maximize()` tidak ada di
 * API terdokumentasi - lihat `docs/features/desktop-window.md`.
 */

function readWindowSource(): string {
  return Deno.readTextFileSync(new URL("../src/desktop/window.ts", import.meta.url));
}

/** Potongan sumber setelah `win.bind(`, satu entri per binding. */
function bindBlocks(source: string): string[] {
  return source.split("win.bind(").slice(1).map((part) => part.slice(0, 400));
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

Deno.test("window.ts: binding setWindowTitle async dan memvalidasi input", () => {
  const block = bindBlocks(readWindowSource()).find((part) => part.startsWith('"setWindowTitle"'));
  ok(block, "binding setWindowTitle harus ada");
  ok(block.includes("async"), "handler harus async agar mengembalikan Promise");
  ok(block.includes('typeof title !== "string"'), "input non-string harus ditolak");
  ok(block.includes("applyNativeTitle"), "penulisan judul lewat helper yang dijaga try/catch");
});

Deno.test("window.ts: window dibuat tepat sekali (adopsi window startup)", () => {
  const source = readWindowSource();
  const constructions = source.match(/new Deno\.BrowserWindow\(/g) ?? [];
  equal(
    constructions.length,
    1,
    "window kedua membuat jendela baru, bukan mengadopsi window startup (docs: windows/create)",
  );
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

Deno.test("window.ts: window frameless dengan jalan keluar ke frame OS", () => {
  const source = readWindowSource();
  ok(
    source.includes("const frameless = !framedWindowRequested();"),
    "frameless harus jadi default, dihitung dari env escape hatch",
  );
  ok(source.includes("LULLABY_FRAMED_WINDOW"), "harus ada env untuk kembali ke frame OS");
  ok(source.includes("frameless,"), "opsi frameless harus dikirim ke konstruktor");
  // Creation-only: opsi ini tidak boleh diubah setelah window dibuat.
  equal(
    /win\.(setFrameless|frameless)\s*\(/.test(source),
    false,
    "frameless hanya bisa diset saat konstruksi",
  );
});

Deno.test("window.ts: kontrol jendela & drag dijaga kapabilitas", () => {
  const source = readWindowSource();
  ok(source.includes('win.bind("windowCapabilities"'), "webview harus bisa menanyakan kapabilitas");
  ok(source.includes('win.bind("windowControl"'), "binding windowControl harus ada");
  ok(source.includes('win.bind("windowDrag"'), "binding windowDrag harus ada (frameless butuh drag)");
  ok(source.includes('typeof action !== "string"'), "aksi non-string harus ditolak");
  ok(source.includes("isWindowAction(action)"), "aksi harus ada di daftar putih");
  ok(source.includes("runWindowAction"), "eksekusi aksi lewat helper yang dijaga try/catch");
  ok(source.includes("typeof api.minimize !== \"function\""), "minimize() tidak terdokumentasi: guard");
  ok(source.includes("typeof api.maximize !== \"function\""), "maximize() tidak terdokumentasi: guard");
});

Deno.test("window.ts: drag window memakai setPosition dan membatasi delta", () => {
  const source = readWindowSource();
  ok(source.includes("api.setPosition("), "drag harus memindahkan window lewat setPosition");
  ok(source.includes("MAX_DRAG_DELTA"), "delta per event harus dibatasi");
  ok(source.includes("phase === \"end\""), "fase end harus mereset state drag");
  ok(source.includes("Number.isFinite"), "koordinat non-finite harus ditolak");
});
