# Preview HTML di tab (browser)

Membuka file `.html` / `.htm` dari Explorer tidak lagi berhenti di editor teks:
tab bisa menampilkan halaman itu sebagai **browser** di dalam iframe, lengkap
dengan CSS, gambar, dan aset relatif lain.

## Pakai

Tiga jalur masuk (ketiganya mengaktifkan `tab.preview` yang sama):

| Jalur | Aksi |
| --- | --- |
| Context menu Explorer | klik kanan file `.html` → **Buka sebagai preview (browser)** |
| Tombol header tab | ikon **Preview** di header tab file HTML |
| Keyboard | `Cmd/Ctrl+Shift+V` (shortcut yang sama dengan preview Markdown) |

Di dalam preview: **Muat ulang** me-remount iframe (tanpa reload aplikasi) dan
**Kode** kembali ke `MonacoViewer`.

Default-nya preview **manual** — file HTML tetap dibuka sebagai teks sampai
Anda memilih preview.

> Sejak PREVIEW-09 tab preview punya `TabKind: "preview"` sendiri dan bisa
> dipakai berdampingan dengan source lewat split view — lihat
> [`preview-tab.md`](./preview-tab.md).

## Kenapa butuh route baru

`GET /api/projects/:id/files/content?path=` membalas **JSON berisi teks**, jadi
`./style.css`, `../img/a.png`, dan `<script src="app.js">` tidak akan resolve.
Preview memakai route statis:

```
GET /preview/<projectId>/<path-relative>
```

- path berbentuk **segmen** (bukan query) supaya URL relatif dihitung benar,
- `GET`/`HEAD` saja, selain itu `405`,
- direktori (termasuk root) dilayani sebagai `index.html`,
- header: `nosniff`, `cache-control: no-store`, `referrer-policy: no-referrer`,
  dan CSP `frame-ancestors` yang hanya mengizinkan aplikasi,
- batas ukuran file 25 MB (`MAX_PREVIEW_BYTES`).

Route ini sengaja **di luar prefix `/api`** (tidak terkena gate `app_token`)
karena iframe preview tidak memegang cookie aplikasi.

## Batasan keamanan (penting)

- **Root-scoped**: `resolveWithinRoot()` menolak `..` dan symlink yang menunjuk
  keluar workspace.
- **Path ditolak**: dotfile (`.env`, `.git/**`, `.gitignore`), `node_modules`,
  segmen dengan backslash/karakter kontrol, dan percent-encoding rusak.
- **Tanpa `allow-same-origin`**: dokumen preview berjalan di origin opaque,
  sehingga tidak bisa membaca cookie `app_token`, tidak bisa menyentuh DOM
  aplikasi, dan `fetch("/api/...")` menjadi cross-origin.
- **`<script>` mati secara default.** Preferensi `html_preview_scripts`
  (localStorage `lullaby.htmlPreview.scripts:v1`) menambahkan `allow-scripts`
  — tetap **tanpa** `allow-same-origin`.

Konsekuensi yang perlu diketahui: halaman yang butuh `localStorage`,
`sessionStorage`, atau cookie tidak akan mendapatkannya di dalam preview, dan
halaman yang bergantung pada JavaScript tampil statis sampai script diizinkan.

## Komponen & modul

| Berkas | Peran |
| --- | --- |
| `src/server/preview-mime.ts` | aturan murni: MIME per ekstensi, validasi/decode path, header |
| `src/server/preview-resolve.ts` | `matchPreviewRoute`, `resolvePreviewPath` (tanpa DB) |
| `src/server/routes/preview.ts` | `handlePreviewRequest` (project → guard → bytes) |
| `main.ts` | registrasi handler **sebelum** router inti (agar tidak tertelan SPA fallback) |
| `web/src/lib/preview-url.ts` | `isPreviewableHtml`, `previewKindForPath`, `previewUrl`, `previewSandbox` (murni) |
| `web/src/components/HtmlPreviewTab.tsx` | header + iframe + Refresh + toggle Source (lazy) |
| `web/src/components/FilePreviewTab.tsx` | dispatcher preview generik (HTML/gambar/SVG/PDF, lazy) |
| `scripts/apply-html-preview.ts` | patch ber-anchor `App.tsx` + `FileTreePanel.tsx` |

`isPreviewableHtml()` memakai `LANGUAGE_BY_EXTENSION` dari `lib/languages.ts`,
jadi tidak ada daftar ekstensi duplikat.

## Test

```bash
deno test -A test/preview-route.test.ts
cd web && npx vitest run src/lib/preview-url.test.ts
```

Cakupan: traversal (`..`, `%2e%2e`, backslash), symlink keluar root, dotfile,
`node_modules`, mime type, `index.html` untuk direktori, 404, dan `405`.

## Patch App.tsx

`web/src/App.tsx` lebih besar dari batas baca tool, jadi integrasinya lewat
patcher ber-anchor:

```bash
deno task ui:html-preview          # dry-run, laporkan anchor
deno task ui:html-preview --write  # terapkan
```

Patcher berhenti tanpa menulis bila ada anchor yang tidak cocok tepat 1x.

## Sisa (setelah PREVIEW-09)

- auto-reload saat file berubah dari luar editor (sekarang manual/muat ulang),
- PDF belum di-embed di dalam panel preview (dibuka di tab baru — viewer PDF
  browser menolak iframe ber-sandbox).
