/**
 * Generator ikon tray (BG-8).
 *
 * Docs `tray_and_dock` menyarankan **template image**: siluet opaque,
 * transparan di luar, 22×22 px untuk macOS (16×16 untuk Windows) — bukan ikon
 * aplikasi 512 px. Skrip ini menggambar siluet "L" sederhana lalu menulis
 * PNG-nya:
 *
 *   deno run -A scripts/make-tray-icons.ts
 *
 * Hasil: `icons/tray-template.png` (menu bar terang, siluet hitam) dan
 * `icons/tray-dark.png` (menu bar gelap, siluet putih untuk `setIconDark`).
 * Kandidat ikon dibaca `readTrayIcon()` / `readTrayDarkIcon()` di
 * `src/desktop/window.ts`; kalau berkasnya tidak ada, tray jatuh ke
 * `icons/lullaby-512.png`.
 */

const SIZE = 22;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const TARGETS: readonly { path: URL; dark: boolean }[] = [
  { path: new URL("../icons/tray-template.png", import.meta.url), dark: false },
  { path: new URL("../icons/tray-dark.png", import.meta.url), dark: true },
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** zlib stream tanpa kompresi (deflate "stored block") — cukup untuk ikon 22×22. */
function zlibStored(raw: Uint8Array): Uint8Array {
  if (raw.length > 0xffff) throw new Error("data ikon terlalu besar untuk satu stored block");
  const out = new Uint8Array(7 + raw.length + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  out[2] = 0x01; // BFINAL=1, BTYPE=00 (stored)
  out[3] = raw.length & 0xff;
  out[4] = (raw.length >>> 8) & 0xff;
  const inverse = ~raw.length & 0xffff;
  out[5] = inverse & 0xff;
  out[6] = (inverse >>> 8) & 0xff;
  out.set(raw, 7);
  const checksum = adler32(raw);
  const tail = 7 + raw.length;
  out[tail] = (checksum >>> 24) & 0xff;
  out[tail + 1] = (checksum >>> 16) & 0xff;
  out[tail + 2] = (checksum >>> 8) & 0xff;
  out[tail + 3] = checksum & 0xff;
  return out;
}

/** Satu chunk PNG: panjang, tipe, data, CRC32(tipe + data). */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 6; // color type RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: none
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const parts = [
    new Uint8Array(PNG_SIGNATURE),
    chunk("IHDR", header),
    chunk("IDAT", zlibStored(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Siluet "L" simpel: batang vertikal + kaki horizontal. */
function covered(x: number, y: number): boolean {
  const stem = x >= 6 && x <= 9 && y >= 4 && y <= 17;
  const foot = x >= 6 && x <= 15 && y >= 14 && y <= 17;
  return stem || foot;
}

/** Piksel RGBA: siluet hitam (menu bar terang) atau putih (menu bar gelap). */
function pixels(dark: boolean): Uint8Array {
  const color = dark ? 255 : 0;
  const out = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (!covered(x, y)) continue;
      const index = (y * SIZE + x) * 4;
      out[index] = color;
      out[index + 1] = color;
      out[index + 2] = color;
      out[index + 3] = 255;
    }
  }
  return out;
}

for (const target of TARGETS) {
  const png = encodePng(SIZE, SIZE, pixels(target.dark));
  await Deno.writeFile(target.path, png);
  console.log(`tulis ${target.path.pathname} (${png.length} B)`);
}
