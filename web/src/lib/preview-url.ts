/**
 * Helper murni untuk preview HTML di tab (PREVIEW-03).
 *
 * Modul ini sengaja bebas React/DOM (kecuali dua pembaca `localStorage` di
 * bawah) supaya aturan URL + sandbox bisa diuji dengan vitest. Komponen
 * `HtmlPreviewTab` hanya merangkai hasil fungsi di sini.
 *
 * Keamanan (lihat PREVIEW-07):
 * iframe preview **tidak pernah** diberi `allow-same-origin`. Tanpa token itu
 * dokumen berjalan di origin opaque: tidak bisa membaca cookie `app_token`,
 * tidak bisa menyentuh DOM aplikasi, dan `fetch("/api/...")` menjadi
 * cross-origin. `allow-scripts` hanya ditambahkan bila pengguna mengaktifkan
 * setting — dan tetap tanpa `allow-same-origin`.
 *
 * PREVIEW-09: aturan di sini digeneralisasi ke gambar/SVG/PDF
 * (`previewKindForPath`), karena route `/preview/...` sudah mengirim MIME yang
 * benar untuk semuanya (`src/server/preview-mime.ts`).
 */
import { LANGUAGE_BY_EXTENSION } from "./languages";

/** Prefix route server yang menyajikan aset workspace apa adanya. */
export const PREVIEW_ROUTE_PREFIX = "/preview";

/** Preferensi: izinkan `<script>` di dalam preview (default mati). */
export const HTML_PREVIEW_SCRIPTS_KEY = "lullaby.htmlPreview.scripts:v1";

/** Ekstensi (huruf kecil) dari path; `""` bila tidak ada. */
export function fileExtension(path: string): string {
  const name = (path.split("/").pop() ?? path).trim();
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

/**
 * `true` bila path bisa dipreview sebagai halaman web.
 *
 * Memakai `LANGUAGE_BY_EXTENSION` (satu sumber kebenaran pemetaan ekstensi)
 * sehingga `.html` dan `.htm` ikut terdeteksi tanpa duplikasi daftar.
 */
export function isPreviewableHtml(path: string): boolean {
  const ext = fileExtension(path);
  if (!ext) return false;
  return LANGUAGE_BY_EXTENSION[ext] === "html";
}

/** Ekstensi gambar raster yang ditampilkan sebagai `<img>`. */
const IMAGE_EXTENSIONS: readonly string[] = [
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
];

/** `true` bila path adalah gambar raster (bukan SVG — SVG punya jalur sendiri). */
export function isPreviewableImage(path: string): boolean {
  return IMAGE_EXTENSIONS.includes(fileExtension(path));
}

/** `true` bila path adalah SVG (ditampilkan sebagai `<img>`, jadi tanpa script). */
export function isPreviewableSvg(path: string): boolean {
  return fileExtension(path) === "svg";
}

/** `true` bila path adalah PDF (tidak dibingkai sandbox — lihat docs). */
export function isPreviewablePdf(path: string): boolean {
  return fileExtension(path) === "pdf";
}

/**
 * Cara UI menampilkan sebuah file (PREVIEW-09).
 *
 * - `html` → `<iframe>` ber-sandbox (dokumen bisa punya script/CSS sendiri),
 * - `image`/`svg` → `<img>` (tidak ada eksekusi script; aman tanpa sandbox),
 * - `pdf` → tidak di-embed (viewer PDF browser menolak iframe ber-sandbox);
 *   UI menampilkan kartu + tombol "buka di tab baru".
 */
export type PreviewKind = "html" | "image" | "svg" | "pdf";

/** Jenis preview untuk `path`, atau `null` bila file tidak bisa dipreview. */
export function previewKindForPath(path: string): PreviewKind | null {
  if (isPreviewableHtml(path)) return "html";
  if (isPreviewableSvg(path)) return "svg";
  if (isPreviewableImage(path)) return "image";
  if (isPreviewablePdf(path)) return "pdf";
  return null;
}

/** `true` bila path bisa ditampilkan di tab preview (HTML/gambar/SVG/PDF). */
export function isPreviewablePath(path: string): boolean {
  return previewKindForPath(path) !== null;
}

/** Encode path per segmen supaya spasi/`#`/`?` tidak merusak URL. */
export function encodePreviewPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** URL iframe preview untuk `path` di project `projectId`. */
export function previewUrl(projectId: string, path: string): string {
  const project = encodeURIComponent(projectId.trim());
  const encoded = encodePreviewPath(path);
  return `${PREVIEW_ROUTE_PREFIX}/${project}/${encoded}`;
}

export interface PreviewSandboxOptions {
  /** `true` = halaman boleh menjalankan `<script>`. */
  scripts?: boolean;
}

/**
 * Nilai atribut `sandbox` untuk iframe preview.
 *
 * `allow-same-origin` sengaja **tidak pernah** disertakan: kombinasi
 * `allow-scripts` + `allow-same-origin` pada dokumen se-origin aplikasi membuat
 * sandbox praktis bisa dilepas (dokumen bisa mengakses `parent`).
 */
export function previewSandbox(options: PreviewSandboxOptions = {}): string {
  const tokens = [
    "allow-forms",
    "allow-modals",
    "allow-popups",
    "allow-popups-to-escape-sandbox",
  ];
  if (options.scripts) tokens.push("allow-scripts");
  return tokens.join(" ");
}

/** Baca preferensi `html_preview_scripts` (default mati = aman). */
export function readHtmlPreviewScripts(): boolean {
  try {
    return localStorage.getItem(HTML_PREVIEW_SCRIPTS_KEY) === "1";
  } catch {
    return false;
  }
}

/** Simpan preferensi `html_preview_scripts`. */
export function writeHtmlPreviewScripts(enabled: boolean): void {
  try {
    localStorage.setItem(HTML_PREVIEW_SCRIPTS_KEY, enabled ? "1" : "0");
  } catch {
    // localStorage bisa diblokir; default aman (script mati) tetap dipakai
  }
}
