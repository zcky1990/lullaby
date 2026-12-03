/**
 * Aturan murni untuk route preview HTML (PREVIEW-01).
 *
 * Route `GET /preview/:projectId/<path>` menyajikan file workspace apa adanya
 * supaya `<iframe>` bisa memuat HTML **beserta aset relatifnya** (`./style.css`,
 * `../img/a.png`, `<script src="app.js">`). Route
 * `GET /api/projects/:id/files/content?path=` tidak bisa dipakai untuk itu
 * karena membalas JSON teks, bukan aset.
 *
 * Modul ini sengaja tidak menyentuh Deno/DOM supaya gampang diuji: semua aturan
 * keamanan path ada di sini, `preview-resolve.ts` hanya menjalankannya.
 */

/** Ekstensi → MIME type untuk preview. */
export const PREVIEW_MIME: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  xhtml: "application/xhtml+xml",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  json: "application/json",
  map: "application/json",
  webmanifest: "application/manifest+json",
  xml: "application/xml",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  wasm: "application/wasm",
  pdf: "application/pdf",
};

const FALLBACK_MIME = "application/octet-stream";

/** Tipe non-`text/*` yang tetap butuh `charset`. */
const CHARSET_TYPES = new Set([
  "application/json",
  "application/manifest+json",
  "application/xml",
  "application/xhtml+xml",
  "application/wasm",
]);

/** Maksimum panjang path relatif yang diterima route preview. */
export const MAX_PREVIEW_PATH_LENGTH = 900;

/** Segmen yang tidak boleh diakses lewat preview (selain dotfile). */
const DENIED_SEGMENTS = new Set(["node_modules"]);

/** Dot-segmen yang tetap diizinkan (dipakai aset situs statis). */
const ALLOWED_DOT_SEGMENTS = new Set([".well-known"]);

function extensionOf(path: string): string {
  const name = (path.split("/").pop() ?? path).trim();
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

function needsCharset(type: string): boolean {
  return type.startsWith("text/") || type.endsWith("+xml") || CHARSET_TYPES.has(type);
}

/** MIME type berdasarkan ekstensi; tambahkan `charset` untuk tipe teks. */
export function contentTypeFor(path: string): string {
  const type = PREVIEW_MIME[extensionOf(path)] ?? FALLBACK_MIME;
  return needsCharset(type) ? `${type}; charset=utf-8` : type;
}

export type PreviewPathResult =
  | { ok: true; path: string }
  | { ok: false; status: 400 | 403; reason: string };

/**
 * Decode path URL preview menjadi path relatif yang aman.
 *
 * Encoding dilakukan **per segmen** (bukan `decodeURIComponent` seluruh path)
 * supaya `%2F` tidak bisa dipakai menyusupkan pemisah path baru. Setelah decode
 * segmen tetap divalidasi: `..`/`.` ditolak (traversal), backslash dan karakter
 * kontrol ditolak, dotfile ditolak kecuali `.well-known`.
 */
export function parsePreviewPath(rawPath: string): PreviewPathResult {
  if (rawPath.length > MAX_PREVIEW_PATH_LENGTH * 3) {
    return { ok: false, status: 400, reason: "path_too_long" };
  }

  const rawSegments = rawPath.split("/").filter((segment) => segment.length > 0);
  const segments: string[] = [];

  for (const raw of rawSegments) {
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return { ok: false, status: 400, reason: "invalid_percent_encoding" };
    }
    if (segment === "." || segment === "..") {
      return { ok: false, status: 400, reason: "path_traversal" };
    }
    if (segment.includes("/") || segment.includes("\\")) {
      return { ok: false, status: 400, reason: "invalid_segment" };
    }
    for (const char of segment) {
      const code = char.codePointAt(0) ?? 0;
      if (code < 32 || code === 127) {
        return { ok: false, status: 400, reason: "control_character" };
      }
    }
    if (segment.startsWith(".") && !ALLOWED_DOT_SEGMENTS.has(segment)) {
      return { ok: false, status: 403, reason: "hidden_path" };
    }
    if (DENIED_SEGMENTS.has(segment)) {
      return { ok: false, status: 403, reason: "denied_path" };
    }
    segments.push(segment);
  }

  const path = segments.join("/");
  if (path.length > MAX_PREVIEW_PATH_LENGTH) {
    return { ok: false, status: 400, reason: "path_too_long" };
  }
  return { ok: true, path };
}

/** Header keamanan yang wajib ikut di setiap respons preview. */
export function previewHeaders(contentType: string): Headers {
  return new Headers({
    "content-type": contentType,
    // Preview selalu dibaca ulang: tidak boleh ada HTML basi di cache.
    "cache-control": "no-store",
    // Jangan biarkan browser menebak tipe: HTML tak dikenal tetap teks biasa.
    "x-content-type-options": "nosniff",
    // URL preview tidak memuat token, tapi referrer tetap jangan bocor.
    "referrer-policy": "no-referrer",
    // Hanya aplikasi (origin sama / localhost untuk isolasi PREVIEW-07) yang
    // boleh membingkai preview.
    "content-security-policy":
      "frame-ancestors 'self' http://127.0.0.1:* http://localhost:* http://[::1]:*",
  });
}
