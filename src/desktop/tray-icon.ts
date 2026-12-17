/**
 * Validasi PNG ikon tray sebelum `Deno.Tray.setIcon`.
 *
 * `setIcon` di macOS men-decode lewat `NSImage` di main thread secara async.
 * PNG indexed (`color type` 3) bisa membuat ImageIO `SIGBUS` dan mematikan
 * proses daemon — `try/catch` di JS tidak menangkap crash native itu.
 * Hanya RGB (2) dan RGBA (6) yang diteruskan ke runtime.
 */

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_TRAY_ICON_EDGE = 1024;

export function isSafeTrayPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  const length = (bytes[8] << 24) | (bytes[9] << 16) | (bytes[10] << 8) | bytes[11];
  if (length !== 13) return false;
  if (bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) {
    return false;
  }
  const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
  const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
  if (width < 1 || height < 1 || width > MAX_TRAY_ICON_EDGE || height > MAX_TRAY_ICON_EDGE) {
    return false;
  }
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  if (bitDepth !== 8) return false;
  return colorType === 2 || colorType === 6;
}

/**
 * Salinan mandiri untuk `setIcon`. `SetTrayIconMac` men-decode PNG di main
 * queue secara async; buffer JS yang tidak dipegang bisa sudah dilepas saat
 * `ImageFromPng` membaca bytes-nya.
 */
export function copyTrayPng(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}
