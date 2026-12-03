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
