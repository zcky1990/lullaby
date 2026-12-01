import { deepEqual, equal } from "node:assert/strict";
import {
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  MAX_HEIGHT,
  MAX_POSITION,
  MAX_WIDTH,
  MIN_HEIGHT,
  MIN_WIDTH,
  parseGeometry,
  sameGeometry,
  serializeGeometry,
  type WindowGeometry,
} from "../src/desktop/window-state.ts";

/**
 * Geometri window desktop (LOCAL-C7E1A4).
 *
 * Dokumentasi `Deno.BrowserWindow` menyatakan ukuran/posisi tidak diingat antar
 * run, jadi aplikasi menyimpannya sendiri di `window.json`
 * (`src/core/paths.ts` -> `windowStatePath()`). Fungsi di sini satu-satunya
 * gerbang antara nilai di disk (bisa rusak/diedit tangan) dan konstruktor
 * window, jadi semua batas diuji.
 */

Deno.test("parseGeometry: input tak berbentuk objek jatuh ke default", () => {
  const fallback = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  deepEqual(parseGeometry(null), fallback);
  deepEqual(parseGeometry(undefined), fallback);
  deepEqual(parseGeometry(""), fallback);
  deepEqual(parseGeometry(42), fallback);
  deepEqual(parseGeometry([]), fallback);
  deepEqual(parseGeometry({}), fallback);
});

Deno.test("parseGeometry: nilai valid dipakai apa adanya", () => {
  deepEqual(parseGeometry({ width: 1440, height: 900, x: 120, y: 40 }), {
    width: 1440,
    height: 900,
    x: 120,
    y: 40,
  });
});

Deno.test("parseGeometry: pecahan dibulatkan, karena API native memakai integer", () => {
  deepEqual(parseGeometry({ width: 1280.7, height: 720.2, x: 10.6, y: -3.4 }), {
    width: 1281,
    height: 720,
    x: 11,
    y: -3,
  });
});

Deno.test("parseGeometry: ukuran di luar batas di-clamp, bukan ditolak", () => {
  const tiny = parseGeometry({ width: 10, height: 10 });
  equal(tiny.width, MIN_WIDTH);
  equal(tiny.height, MIN_HEIGHT);

  const huge = parseGeometry({ width: 1e9, height: 1e9 });
  equal(huge.width, MAX_WIDTH);
  equal(huge.height, MAX_HEIGHT);
});

Deno.test("parseGeometry: ukuran tidak valid jatuh ke default, bukan 0", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "1440", null, {}]) {
    const geometry = parseGeometry({ width: bad, height: bad });
    equal(geometry.width, DEFAULT_WIDTH);
    equal(geometry.height, DEFAULT_HEIGHT);
  }
});

Deno.test("parseGeometry: posisi dipertahankan (boleh negatif) dan nilai rusak dibuang", () => {
  // Monitor di kiri monitor utama: x negatif itu sah.
  deepEqual(parseGeometry({ width: 900, height: 700, x: -1920, y: 0 }), {
    width: 900,
    height: 700,
    x: -1920,
    y: 0,
  });

  // Posisi rusak dibuang supaya window kembali ke tengah layar (bukan pojok 0,0).
  const noPosition = parseGeometry({ width: 900, height: 700, x: "left", y: Number.NaN });
  equal(noPosition.width, 900);
  equal("x" in noPosition, false);
  equal("y" in noPosition, false);

  // Hanya salah satu yang rusak: yang valid tetap dipakai.
  const halfPosition = parseGeometry({ width: 900, height: 700, x: 30, y: null });
  equal(halfPosition.x, 30);
  equal("y" in halfPosition, false);
});

Deno.test("parseGeometry: posisi ekstrem di-clamp ke batas kewarasan", () => {
  const geometry = parseGeometry({ width: 900, height: 700, x: 9e12, y: -9e12 });
  equal(geometry.x, MAX_POSITION);
  equal(geometry.y, -MAX_POSITION);
});

Deno.test("serializeGeometry: hasil selalu dinormalisasi dan diakhiri newline", () => {
  const text = serializeGeometry({ width: 1, height: 1 });
  equal(text.endsWith("\n"), true);
  deepEqual(JSON.parse(text) as WindowGeometry, {
    width: MIN_WIDTH,
    height: MIN_HEIGHT,
  });
});

Deno.test("serializeGeometry: round-trip lewat JSON menghasilkan geometri yang sama", () => {
  const original: WindowGeometry = { width: 1512, height: 982, x: -80, y: 24 };
  const parsed = parseGeometry(JSON.parse(serializeGeometry(original)));
  deepEqual(parsed, original);
});

Deno.test("sameGeometry: membedakan 'posisi tidak diketahui' dari koordinat 0", () => {
  const a: WindowGeometry = { width: 1200, height: 800 };
  const b: WindowGeometry = { width: 1200, height: 800, x: 0, y: 0 };
  equal(sameGeometry(a, b), false);
  equal(sameGeometry(a, { width: 1200, height: 800 }), true);
  equal(sameGeometry(b, { width: 1200, height: 800, x: 0, y: 0 }), true);
});

Deno.test("sameGeometry: ukuran yang berbeda selalu dianggap berubah", () => {
  const base: WindowGeometry = { width: 1200, height: 800, x: 10, y: 10 };
  equal(sameGeometry(base, { ...base, width: 1201 }), false);
  equal(sameGeometry(base, { ...base, height: 801 }), false);
  equal(sameGeometry(base, { ...base, x: 11 }), false);
  equal(sameGeometry(base, { ...base, y: 11 }), false);
});
