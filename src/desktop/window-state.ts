/**
 * Geometri window desktop (LOCAL-C7E1A4).
 *
 * Kenapa ada modul ini: dokumentasi resmi `Deno.BrowserWindow` menyatakan
 * window **tidak** diingat ukuran/posisinya antar-run ("Deno does not remember
 * a window's size or position between runs") dan menyarankan aplikasi menyimpan
 * sendiri lalu memakainya sebagai nilai awal konstruktor. Modul ini fungsi
 * murni (tanpa `Deno.*`, tanpa IO) supaya:
 * - bisa dites tanpa runtime desktop,
 * - nilai rusak di disk (JSON diedit tangan, monitor dicabut, sisa versi lama)
 *   tidak bisa membuat window mustahil dipakai (lebar 0, posisi 9e9).
 *
 * Semua komentar dan string di berkas ini ASCII murni (lihat catatan di
 * `web/src/lib/monaco-features.test.ts` soal karakter pengganti backtick yang
 * pernah merusak lexer TypeScript).
 */

/** Geometri window dalam logical pixel (sama dengan `getSize()` / `getPosition()`). */
export interface WindowGeometry {
  width: number;
  height: number;
  x?: number;
  y?: number;
}

/** Ukuran awal, sama dengan default `BrowserWindow` di dokumentasi. */
export const DEFAULT_WIDTH = 1200;
export const DEFAULT_HEIGHT = 800;

/** Batas bawah: di bawah ini editor + activity bar + panel tidak lagi terpakai. */
export const MIN_WIDTH = 640;
export const MIN_HEIGHT = 480;

/** Batas atas kewarasan (bukan batas OS), untuk menolak nilai rusak seperti 1e9. */
export const MAX_WIDTH = 20_000;
export const MAX_HEIGHT = 20_000;

/** Batas kewarasan posisi; monitor mana pun jauh di bawah angka ini. */
export const MAX_POSITION = 100_000;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function dimension(value: unknown, fallback: number, min: number, max: number): number {
  if (!isFiniteNumber(value)) return fallback;
  return clamp(Math.round(value), min, max);
}

/**
 * Posisi boleh negatif (monitor di kiri/atas monitor utama), jadi rentangnya
 * simetris. Nilai tidak valid **dibuang** (bukan diganti 0) supaya window
 * dikembalikan ke perilaku default: di tengah layar.
 */
function position(value: unknown): number | undefined {
  if (!isFiniteNumber(value)) return undefined;
  return clamp(Math.round(value), -MAX_POSITION, MAX_POSITION);
}

/**
 * Normalisasi JSON tersimpan atau hasil `getSize()`/`getPosition()` menjadi
 * geometri yang aman dipakai konstruktor.
 *
 * Input apa pun diterima (`unknown`) karena sumbernya dua: berkas di disk dan
 * nilai balik API native. Nilai yang tidak masuk akal jatuh ke default, bukan
 * melempar error: window dengan ukuran aneh lebih buruk daripada window default.
 */
export function parseGeometry(raw: unknown): WindowGeometry {
  const source = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const geometry: WindowGeometry = {
    width: dimension(source.width, DEFAULT_WIDTH, MIN_WIDTH, MAX_WIDTH),
    height: dimension(source.height, DEFAULT_HEIGHT, MIN_HEIGHT, MAX_HEIGHT),
  };
  const x = position(source.x);
  const y = position(source.y);
  if (x !== undefined) geometry.x = x;
  if (y !== undefined) geometry.y = y;
  return geometry;
}

/** Bentuk yang ditulis ke disk: selalu dinormalisasi dulu, plus newline akhir. */
export function serializeGeometry(geometry: WindowGeometry): string {
  return `${JSON.stringify(parseGeometry(geometry))}\n`;
}

/**
 * Bandingkan dua geometri untuk melewati penulisan disk yang tidak perlu.
 *
 * `undefined` pada `x`/`y` sengaja dibedakan dari `0`: "tidak diketahui" bukan
 * "pojok kiri atas".
 */
export function sameGeometry(a: WindowGeometry, b: WindowGeometry): boolean {
  return a.width === b.width && a.height === b.height && a.x === b.x && a.y === b.y;
}
