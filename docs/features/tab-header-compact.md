# Header tab file & dokumen (padat)

Baris judul di dalam tab — path/judul file, tombol **Simpan**, **Generate ticket**, **Edit**,
**Sync**, **Preview** — tampil lebih ringkas agar editor/preview dapat lebih banyak tinggi layar.

| Sebelum | Sesudah |
| --- | --- |
| baris ± 45 px (`py-2`) | baris ± 29 px (`padding-block: 3px`) |
| tombol `size="sm"` (28–32 px) | tombol **22 px**, padding horizontal 6 px |
| ikon 16 px (`size-4`) | ikon **13 px** |
| teks `text-xs` 12 px | teks **11 px** |

Berlaku hanya untuk tab **file** dan **document**; tab lain (workspace, ticket, review, API, git,
settings, …) tidak berubah, termasuk panel samping dan chat.

## Cara kerja

1. `TabWorkspace` menambahkan dua atribut pada pembungkus konten tab (tanpa elemen pembungkus
   baru, supaya rantai `flex` + `overflow-hidden` di `tabContentClass()` tidak berubah):

   ```tsx
   data-tab-kind={tab?.kind}
   data-tab-chrome={tab ? "compact" : undefined}
   ```

2. `web/src/tab-header.css` memadatkan **baris pertama** tab itu:

   ```css
   [data-tab-chrome="compact"]:is([data-tab-kind="file"], [data-tab-kind="document"])
     > :first-child > :first-child:has(button):not([class*="h-full"]):not([class*="overflow"]) { … }
   ```

3. Berkas CSS diimpor **paling akhir** oleh `main.tsx` (setelah `icons.css`), jadi aturannya menang
   atas utilitas Tailwind (`h-7`, `size-4`, `text-xs`) tanpa `!important` — komponen masih bisa
   menimpanya secara lokal kalau perlu.

## Guard (salah tebak struktur = tanpa efek)

Semua penjaga wajib lolos; kalau salah satu gagal, tidak ada yang berubah:

| Penjaga | Mencegah |
| --- | --- |
| `:has(button)` | tab yang langsung berisi editor/preview dianggap header |
| `:not([class*="h-full"])` | pembungkus setinggi tab ikut dirapatkan |
| `:not([class*="flex-1"])` | area isi (`flex-1`) dianggap baris aksi |
| `:not([class*="overflow"])` | scroller dokumen dianggap header → teks isi ikut 11 px |

Selain itu semua selektor dibatasi `data-tab-kind`, jadi tab lain aman meskipun strukturnya mirip.

## Kenapa CSS, bukan mengubah `App.tsx`

`FileTab` dan `DocumentTab` tinggal di ekor `web/src/App.tsx` (77 KB). Berkas itu melebihi batas
baca tool agent (± 50.000 karakter), jadi menulis ulang berkas berisiko menghapus komponen lain
(masalah sama yang dicatat untuk PERF-9/ARCH-2). Hook presentasional di `TabWorkspace` + satu
berkas CSS memberi hasil yang sama tanpa menyentuh shell.

Kalau nanti butuh penyesuaian per-tombol (mis. hanya tombol **Generate ticket** yang menampilkan
label teks, atau ukuran berbeda antara tab file dan tab dokumen), itu harus lewat patch ber-anchor
(`scripts/apply-*.ts`) atau edit manual `App.tsx`.

## Verifikasi

- `web/src/lib/tab-header-compact.test.ts` menjaga hook atribut, cakupan dua jenis tab, penjaga
  `:has()`/`:not()`, angka 22/13/11 px, urutan impor, dan larangan `!important`.
- Manual: buka satu file di Explorer dan satu dokumen lokal → header memendek, ikon mengecil, isi
  dokumen (Markdown/preview) **tidak** berubah ukuran. Buka tab Ticket/Review → tidak ada perubahan.
