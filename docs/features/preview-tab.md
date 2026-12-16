# Tab preview + split view kode ⇄ browser (PREVIEW-09)

Preview tidak lagi menumpang tab `file` (flag `tab.preview`). Sejak PREVIEW-09
preview adalah **jenis tab sendiri** (`TabKind: "preview"`) dengan ikon, kunci,
dan pane sendiri. Karena tab adalah unit yang dipindah antar pane oleh split
view, "kode kiri, browser kanan" cukup dengan menaruh tab preview di pane kanan.

## Yang berubah

| Bagian | Isi |
| --- | --- |
| `web/src/lib/tab-types.ts` | `TabKind` + `"preview"`, field `EditorTab.previewPath` |
| `web/src/lib/tab-shell.ts` | ikon `Eye` untuk `preview`, masuk `FRAMED_KINDS` |
| `web/src/lib/preview-tab.ts` | `previewTabKey()`, `parsePreviewTabKey()`, `previewTabFor()`, `previewSourcePath()`, `previewTabTitle()` |
| `web/src/lib/preview-url.ts` | `previewKindForPath()`, `isPreviewablePath()`, `isPreviewableImage/Svg/Pdf` |
| `web/src/components/FilePreviewTab.tsx` | dispatcher: HTML → iframe, gambar/SVG → `<img>`, PDF → kartu + buka tab baru |
| `web/src/hooks/useEditorTabs.ts` | `PANEL_FOR_KIND.preview = "files"` |
| `scripts/apply-preview-tab.ts` | patch ber-anchor `App.tsx` + `FileTreePanel.tsx` |

## Kunci tab

```
preview:${projectId}:${path}
```

Path ikut ke dalam kunci supaya satu file = satu tab preview: membuka ulang
file yang sama memfokuskan tab yang sudah ada, bukan menumpuk tab baru.
`parsePreviewTabKey()` membaca kembali kunci itu (path boleh mengandung `:`).

## Split view kode ⇄ browser

`Cmd/Ctrl+\` adalah mekanisme split view yang sudah ada (`TabWorkspace`:
tab aktif pindah ke pane kanan, tekan lagi = gabung kembali). Alur preview:

1. Explorer → klik kanan file → **Buka sebagai preview (browser)**.
2. `App.tsx#openPreviewTab(path)` memanggil `previewTabFor(projectId, path)`
   lalu `focusTab(tab, true)`.
3. Bila pane kanan belum terbuka, `tabWorkspace.split()` dipanggil: tab preview
   pindah ke pane kanan, tab source tetap di kiri.

Hasilnya kode (Monaco, kiri) dan browser (iframe, kanan) berdampingan, dan
keduanya bisa dipindah/di-resize seperti tab lain (`Cmd/Ctrl+1|2`, drag grip,
drag tab antar strip).

`EditorTab.previewPath` menyimpan path yang dibingkai. Pada tab `preview` ia
wajib (sumber kebenaran untuk renderer, lihat `previewSourcePath()`), sehingga
`ref` bebas dipakai untuk hal lain.

## Preview non-HTML

Route `/preview/<projectId>/<path>` sudah mengirim MIME yang benar untuk semua
jenis (`src/server/preview-mime.ts`), jadi generalisasinya hanya di UI:

| Jenis | Ekstensi | Tampilan |
| --- | --- | --- |
| `html` | `html`, `htm`, `xhtml` | `HtmlPreviewTab` (iframe ber-sandbox) |
| `image` | `png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`, `bmp`, `ico` | `<img>` |
| `svg` | `svg` | `<img>` (tanpa eksekusi script) |
| `pdf` | `pdf` | kartu + tombol **Buka di tab baru** |

Catatan PDF: viewer PDF browser menolak berjalan di dalam iframe ber-sandbox,
dan melepas sandbox berarti melanggar aturan "tanpa `allow-same-origin`"
(`docs/features/html-preview.md`). Karena itu PDF dibuka sebagai tab browser
biasa ke URL `/preview/...` (route ini tidak memerlukan token).

Gambar/SVG tidak butuh sandbox karena `<img>` tidak pernah mengeksekusi script
maupun memberi akses DOM ke dokumen di dalamnya.

## Shortcut

`Cmd/Ctrl+Shift+V` pada tab `file` tetap men-toggle preview **di dalam tab itu**
(flag `tab.preview`, dipakai untuk Markdown dan sekarang juga gambar/SVG/PDF).
Tab `preview` sendiri adalah jalur kedua: satu file bisa tampil sebagai source
(tab `file`) dan browser (tab `preview`) sekaligus.

## Menerapkan patch shell

`web/src/App.tsx` lebih besar dari batas baca tool, jadi wiringnya lewat patcher
ber-anchor (idempoten, menolak anchor ganda):

```bash
deno task ui:preview-tab            # dry-run + laporan anchor
deno task ui:preview-tab --write    # terapkan
```

Yang dipatch: import `preview-tab`/`isPreviewablePath`, lazy `FilePreviewTab`,
callback `openPreviewTab`, cabang `case "preview"`, generalisasi `case "file"`,
shortcut, dan `onPreviewFile` Explorer (`FileTreePanel` ikut dilebarkan ke
gambar/SVG/PDF).

## Test

```bash
cd web && npx vitest run src/lib/preview-tab.test.ts \
  src/lib/preview-url.test.ts src/lib/tab-shell.test.ts
```

`tab-shell.test.ts` sengaja menduplikasi daftar `TabKind`: menambah jenis tab
baru **harus** disertai ikon di `tab-shell.ts` dan entri di test itu. Guard ini
tidak boleh dilonggarkan.

## Belum termasuk

- auto-reload preview saat file berubah dari luar editor,
- preview video/audio (route sudah mengirim MIME-nya, UI belum),
- restore tab preview setelah restart aplikasi.
