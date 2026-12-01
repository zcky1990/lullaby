# Scroll: scrollbar, chaining, dan gutter

Satu sumber kebenaran untuk perilaku scroll ada di **`web/src/scroll.css`**, diimpor
**terakhir** oleh `web/src/main.tsx` (setelah `index.css`, `focus-layout.css`, dan
`chrome.css`).

## Kenapa dulu "kadang-kadang tidak terapply"

| Penyebab | Akibat yang terlihat |
| -------- | -------------------- |
| Default ditulis pada `:where(*)` | `scrollbar-width`/`scrollbar-color` **diwariskan**, tetapi aturan `*` menjadikannya deklarasi langsung di setiap elemen — deklarasi langsung selalu menang atas warisan, jadi komponen tidak bisa lagi menyembunyikan/menyesuaikan scrollbar-nya |
| Dua mekanisme dicampur: `scrollbar-width`/`scrollbar-color` (standar) **dan** `::-webkit-scrollbar` | Di Chromium ≥ 121 & Firefox, `scrollbar-color` membuat Chromium **mengabaikan** `::-webkit-scrollbar`; hasilnya beda antar mesin |
| Aturan ditulis per komponen (kelas tertentu saja) | Panel/pane baru (dokumen, split pane, dialog, Doc Studio) tampil dengan scrollbar native |
| **Dua sumbu sekaligus** | `overflow-x: auto` sendirian membuat `overflow-y` terhitung `auto`. Di strip tab 35 px, scrollbar horizontal (±10 px) memakan tinggi konten → tab terpotong + scrollbar vertikal "hantu"; di board tiket muncul scrollbar vertikal 4 px. **Hilang di macOS, muncul di Windows/Linux** — inilah gejala "kadang terapply" |
| Tab tidak `shrink-0` | Tab menyusut (judul terpotong) sehingga strip tidak pernah menggulir → aturan scroll tidak berefek sama sekali |
| Scrollbar dipakai sebagai penanda di area sempit | macOS `WKWebView` memakai scrollbar overlay (warna kustom diabaikan), Windows/Linux memakai scrollbar klasik yang memakan 10 px dari 35 px |
| Tanpa `overscroll-behavior: contain` | Scroll "menular" ke induk: panel di dalam panel ikut bergulir |
| Tanpa gutter | Konten bergeser 8–10 px saat scrollbar muncul/hilang |
| `body` ikut bisa menggulir | Scrollbar ganda; elemen `sticky/fixed` meleset saat konten panjang |
| Scrollbar native di samping slider xterm | Terminal punya dua scrollbar berdampingan |

## Kontrak `scroll.css`

1. **Satu mekanisme, diwariskan**: `scrollbar-width: thin` + `scrollbar-color:
   var(--scrollbar-thumb) var(--scrollbar-track)` dipasang pada `html` **saja**. Karena
   keduanya properti warisan, seluruh scroller ikut — dan komponen tetap bisa menimpanya.
2. **Fallback WebKit hanya di dalam** `@supports not (scrollbar-color: auto)` (Safari < 18.2).
   **Semua** aturan `::-webkit-scrollbar` berada di blok itu, sehingga hanya ada satu mekanisme
   aktif per mesin.
3. **Tanpa `!important`**, tanpa selektor berspesifisitas tinggi: komponen boleh menimpa tanpa
   bergantung urutan file.
4. **Warna dari tema**: `--scrollbar-thumb` / `--scrollbar-thumb-hover` / `--scrollbar-track`
   diturunkan dari `var(--foreground)` lewat `color-mix`, jadi semua tema (light, dark, vscode,
   claude, supabase, lullaby) otomatis ikut.
5. **Satu sumbu per scroller**: lihat tabel di bawah.
6. **Scroll chaining**: `overscroll-behavior: contain` untuk utility Tailwind `overflow-y-auto` /
   `overflow-auto` / `overflow-x-auto` / `overflow-scroll`.
7. **`body { overflow: hidden }`**: shell `h-full` mengelola scroll sendiri.
8. **Terminal**: `.terminal-host .xterm-viewport` menyembunyikan scrollbar native karena xterm
   menggambar slider sendiri (`.xterm-scrollable-element > .scrollbar > .slider` di `index.css`).

## Permukaan scroll yang penting

| Permukaan | Sumbu | Kelas | Catatan |
| --------- | ----- | ----- | ------- |
| Strip tab (`TabStrip`, dua strip saat split) | horizontal saja | `.tabbar-scroll` | Scrollbar **disembunyikan**; penanda = fade tepi `data-scroll-fade` + wheel vertikal diterjemahkan ke horizontal (`horizontalWheelDelta`) |
| Deret kolom board tiket (`KanbanBoard`) | horizontal saja | `.scroll-x` + `overflow-y-hidden` | Tinggi dikunci `h-full min-h-0` |
| Isi kolom board tiket (`KanbanColumnContent`) | vertikal saja | `.scroll-y` | Gutter stabil supaya lebar kartu tidak bergeser |
| Panel/sidebar/dialog | vertikal | `.scroll-y` atau `overflow-y-auto` + `min-h-0` | Boleh pakai scrollbar tipis standar (area cukup lebar) |

### Kenapa strip tab menyembunyikan scrollbar

Tidak ada nilai yang konsisten di tiga backend: `WKWebView` (macOS) memakai scrollbar overlay yang
hanya muncul saat menggulir dan mengabaikan `scrollbar-color` di WebKit lama, `WebView2`
(Windows) memakai scrollbar klasik 10 px, `WebKitGTK` (Linux) mengikuti tema GTK. Karena strip
hanya 35 px, scrollbar apa pun akan memakan tinggi tab. Jadi scrollbar tidak dipakai sebagai
penanda; sebagai gantinya:

- `data-scroll-fade="start|end|both|none"` diukur `useScrollFade` (menulis atribut DOM langsung,
  **tanpa** `setState`, sehingga scroll 60 fps tidak memicu render ulang),
- CSS memilih mask tepi sesuai atribut,
- `onWheel` menerjemahkan `deltaY` menjadi `scrollLeft` (Shift+wheel dan trackpad horizontal
  dibiarkan ke mesin agar tidak menggulir dua kali),
- tab memakai `shrink-0`, jadi kelebihan tab selalu diselesaikan dengan scroll — bukan judul
  yang terpotong tanpa bisa dijangkau.

## Utility untuk kode baru

| Kelas | Isi |
| ----- | --- |
| `.scroll-y` | `overflow-y: auto` + `min-height: 0` + `overscroll-behavior: contain` + `scrollbar-gutter: stable` |
| `.scroll-x` | `overflow-x: auto` + `min-width: 0` + `overscroll-behavior-x: contain` |
| `.scroll-pane` | `overflow: auto` + `min-height/min-width: 0` + `overscroll-behavior: contain` |
| `.scrollbar-none` | `scrollbar-width: none` (+ `::-webkit-scrollbar` 0×0 di fallback) — tetap bisa digulir |
| `.tabbar-scroll` | `.scrollbar-none` + `overflow-x: auto` + `overflow-y: hidden` + fade tepi |

`scrollbar-gutter: stable` disengaja untuk panel daftar: lebar konten tidak berubah saat scrollbar
muncul — sumber layout shift yang paling sering terlihat.

## Aturan untuk komponen

- Di dalam rantai flex, elemen yang menggulir **wajib** punya `min-h-0` (dan `min-w-0` untuk baris).
  Tanpa itu, `overflow-y-auto` tidak pernah aktif karena anak flex tidak boleh menyusut lebih kecil
  dari kontennya — gejalanya "scroll tidak jalan, konten malah mendorong layout".
- **Jangan** menulis `overflow-x-auto` tanpa mengunci sumbu kedua (`overflow-y-hidden`) pada
  kontainer yang tingginya tetap: browser akan menyalakan sumbu vertikal dan memunculkan scrollbar
  hantu yang hanya tampak di sebagian mesin.
- Jangan menulis `::-webkit-scrollbar` baru. Kalau butuh variasi, timpa
  `scrollbar-width`/`scrollbar-color` pada elemennya.
- Jangan set `scrollbar-width`/`scrollbar-color` **dan** `::-webkit-scrollbar` pada elemen yang sama.
- Jangan pasang default scrollbar pada `*` (atau `:where(*)`): itu mematikan pewarisan dan membuat
  komponen tidak bisa menyembunyikan scrollbar tanpa `!important`.

## Test

`web/src/lib/scroll-css.test.ts` menjaga berkas CSS-nya:

- default pada `html` (bukan `*`/`:where(*)`),
- `::-webkit-scrollbar` hanya di dalam satu `@supports`,
- `.tabbar-scroll` satu sumbu + scrollbar disembunyikan + fade tepi,
- tidak ada `!important`, utilitas `.scroll-*`, `body { overflow: hidden }`, xterm,
- urutan import di `main.tsx` (`index.css` → `focus-layout.css` → `chrome.css` → `scroll.css`).

`web/src/lib/scroll-surfaces.test.ts` menjaga sisi komponen: kelas `.tabbar-scroll` pada tablist,
`shrink-0` pada tab, `overflow-y-hidden` pada board, `.scroll-y` pada isi kolom, dan tidak ada
`overflow-x-auto`/`[scrollbar-width:thin]` yang kembali.

`web/src/lib/scroll-fade.test.ts` menjaga logika `scrollFadeState` + `horizontalWheelDelta`.

## Catatan runtime desktop

`deno.json` memakai `desktop.backend: "webview"`, jadi mesin render berbeda per OS:
`WKWebView` (macOS), `WebView2` (Windows), `WebKitGTK` (Linux). Perbedaan scrollbar di atas adalah
konsekuensi langsung dari itu. Kalau butuh rendering & scrollbar identik di semua platform, ganti
backend ke `cef` (Chromium bawaan, ±150 MB) — `deno desktop --backend cef` atau
`"desktop": { "backend": "cef" }`. Lihat `docs/features/desktop-window.md`.
