/**
 * Kamus preview HTML (PREVIEW-06).
 *
 * Dipakai `HtmlPreviewTab` dan item context menu Explorer
 * "Buka sebagai preview (browser)". PREVIEW-09 menambah tab preview generik
 * (gambar/SVG/PDF) — `FilePreviewTab`.
 */
export const preview = {
  "preview.title": "Preview",
  "preview.frameTitle": "Preview {path}",
  "preview.refresh": "Muat ulang",
  "preview.source": "Kode",
  "preview.scriptsOff": "Script dinonaktifkan: halaman tampil tanpa JavaScript.",
  "preview.scriptsOffBadge": "script off",
  "preview.needProject": "Pilih project dulu untuk membuka preview.",
  "preview.openInBrowser": "Buka sebagai preview (browser)",
  "preview.openInNewTab": "Buka di tab baru",
  "preview.pdfHint":
    "Viewer PDF browser menolak berjalan di dalam frame ber-sandbox, jadi file dibuka di luar preview.",
  "preview.loadFailed": "Gagal memuat {path} sebagai preview.",
  "preview.unsupported": "Jenis file ini belum bisa dipratinjau di tab.",
} as const;
