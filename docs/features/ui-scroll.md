# Scroll: scrollbar, chaining, dan gutter

Satu sumber kebenaran untuk perilaku scroll ada di **`web/src/scroll.css`**, diimpor
**terakhir** oleh `web/src/main.tsx` (setelah `index.css` dan `focus-layout.css`).

## Kenapa dulu "kadang-kadang tidak terapply"

| Penyebab | Akibat yang terlihat |
| -------- | -------------------- |
| Dua mekanisme dicampur: `scrollbar-width`/`scrollbar-color` (standar) **dan** `::-webkit-scrollbar` | Di Chromium ≥ 121 & Firefox, `scrollbar-color` membuat Chromium **mengabaikan** `::-webkit-scrollbar`; hasilnya beda antar mesin |
| Aturan ditulis per komponen (kelas tertentu saja) | Panel/pane baru (dokumen, split pane, dialog, Doc Studio) tampil dengan scrollbar native |
| Spesifisitas tinggi / urutan file menentukan | Menimpa satu panel malah merusak panel lain |
| Tanpa `overscroll-behavior: contain` | Scroll "menular" ke induk: panel di dalam panel ikut bergulir |
| Tanpa gutter | Konten bergeser 8–10 px saat scrollbar muncul/hilang |
| `body` ikut bisa menggulir | Scrollbar ganda; elemen `sticky/fixed` meleset saat konten panjang |
| Scrollbar native di samping slider xterm | Terminal punya dua scrollbar berdampingan |

## Kontrak `scroll.css`

1. **Satu mekanisme**: `scrollbar-width: thin` + `scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track)`.
2. **Fallback WebKit hanya di dalam** `@supports not (scrollbar-color: auto)` — untuk Safari < 18.2 /
   WebKit lama. Tidak pernah aktif di mesin yang sudah mendukung properti standar, jadi hasilnya
   konsisten.
3. **Spesifisitas 0**: selektor dasar memakai `:where(*)`, sehingga komponen boleh menimpa tanpa
   `!important` dan tanpa bergantung urutan file. Tidak ada `!important` di file ini (dijaga test).
4. **Warna dari tema**: `--scrollbar-thumb` / `--scrollbar-thumb-hover` / `--scrollbar-track`
   diturunkan dari `var(--foreground)` lewat `color-mix`, jadi semua tema (light, dark, vscode,
   claude, supabase, lullaby) otomatis ikut.
5. **Scroll chaining**: `overscroll-behavior: contain` dipasang untuk utility Tailwind
   `overflow-y-auto` / `overflow-auto` / `overflow-x-auto` / `overflow-scroll`.
6. **`body { overflow: hidden }`**: shell `h-full` mengelola scroll sendiri; halaman tidak ikut
   menggulir.
7. **Terminal**: `.terminal-host .xterm-viewport` menyembunyikan scrollbar native karena xterm
   menggambar slider sendiri (`.xterm-scrollable-element > .scrollbar > .slider` di `index.css`).

## Utility untuk kode baru

| Kelas | Isi |
| ----- | --- |
| `.scroll-y` | `overflow-y: auto` + `min-height: 0` + `overscroll-behavior: contain` + `scrollbar-gutter: stable` |
| `.scroll-x` | `overflow-x: auto` + `min-width: 0` + `overscroll-behavior-x: contain` |
| `.scroll-pane` | `overflow: auto` + `min-height/min-width: 0` + `overscroll-behavior: contain` |

`scrollbar-gutter: stable` disengaja untuk panel daftar: lebar konten tidak berubah saat scrollbar
muncul — sumber layout shift yang paling sering terlihat.

## Aturan untuk komponen

- Di dalam rantai flex, elemen yang menggulir **wajib** punya `min-h-0` (dan `min-w-0` untuk baris).
  Tanpa itu, `overflow-y-auto` tidak pernah aktif karena anak flex tidak boleh menyusut lebih kecil
  dari kontennya — gejalanya "scroll tidak jalan, konten malah mendorong layout".
- Jangan menulis `::-webkit-scrollbar` baru. Kalau butuh variasi (mis. scrollbar tipis di panel
  tertentu), timpa `scrollbar-width`/`scrollbar-color` pada elemennya — kedua properti itu yang
  dipakai semua mesin modern.
- Jangan set `scrollbar-width`/`scrollbar-color` **dan** `::-webkit-scrollbar` pada elemen yang sama:
  itulah kombinasi yang membuat hasilnya tidak konsisten antar mesin.

## Test

`web/src/lib/scroll-css.test.ts` menjaga:

- satu mekanisme (`:where(*)` + properti standar),
- `::-webkit-scrollbar` hanya di dalam `@supports`,
- tidak ada `!important`,
- `overscroll-behavior` + utility `.scroll-*`,
- `body { overflow: hidden }` dan penyembunyian scrollbar native xterm,
- urutan import di `main.tsx` (`index.css` → `focus-layout.css` → `scroll.css`).
