# Menu API — dialog Commit full screen

Dialog commit collection Menu API: dari modal kecil di panel menjadi **layar penuh**
(`ApiCommitDialog`), kini dirakit dari komponen shadcn. Bagian dari epic Menu API
(`LOCAL-A4010B`).

## Masalah yang diperbaiki

Sebelumnya tombol **Commit** di panel kiri membuka `div` `fixed inset-0 max-w-sm` yang dirender
**di dalam** `components/api/ApiPanel.tsx`. Karena elemen `position: fixed` tetap terkurung
*containing block* terdekat bila ada ancestor dengan `transform`/`zoom`/`contain` — dan panel hidup
di dalam rail/sidebar — hasilnya dialog terlihat menempel/menyempit di area sidebar, bukan menutupi
window.

Versi berikutnya sudah memakai `DialogContent` (portal Radix) tetapi **masih belum menutupi seluruh
window**: dialog hanya terlihat di area sidebar kiri + konten, sementara **title bar, status bar,
chat sidebar, dan rail menu** tetap tampil di atasnya. Lihat §[Kenapa dialog bisa "cuma menutupi
sidebar + konten"](#kenapa-dialog-bisa-cuma-menutupi-sidebar--konten).

Versi sekarang: seluruh isi dialog memakai komponen registry shadcn — lihat
[`ui-shadcn.md`](ui-shadcn.md).

## Perilaku sekarang

| Aspek       | Sebelum                               | Sesudah                                                        |
| ----------- | ------------------------------------- | -------------------------------------------------------------- |
| Container   | `div fixed inset-0` di dalam panel    | `DialogContent` Radix → **portal** ke `document.body`           |
| Ukuran      | `max-w-sm`, konten cuma input pesan   | prop `fullscreen` → `inset: 0` (menutupi **seluruh** window)    |
| Data        | pesan default dari panel              | `git-status` dimuat dialog: branch, ahead/behind, file berubah   |
| Sukses      | dialog ditutup lalu panel reload      | dialog tetap terbuka, status di-refresh, hash commit tampil      |
| Keyboard    | Enter                                 | `Cmd/Ctrl+Enter` commit, `Esc` tutup                             |
| Saat commit | tombol bisa dobel-klik                | dialog terkunci (tombol + Esc + overlay di-disable)              |
| Markup      | `div`/`<textarea>`/kelas warna manual | `Card`, `Badge`, `Textarea`, `Alert`, `Empty`, `Separator`, …    |

Isi dialog:

- **Header** — `DialogHeader` berisi judul, nama collection, badge branch / `clean` /
  `{n} uncommitted` / ahead / behind, tombol refresh status (`Spinner` saat memuat) dan tutup.
- **Kiri** — `Card` daftar file yang berubah (`api.commit.files`): satu baris per file berupa `Badge`
  berisi kode status (`A` success, `M`/`R` secondary, `D` destructive, `??` outline) + path monospace
  (`truncate`, tooltip penuh). Area `CardContent` memakai `overflow-y-auto` + `min-h-0` supaya daftar
  panjang tidak mendorong footer keluar layar; saat memuat tampil `Skeleton`, saat bersih tampil
  `Empty`.
- **Kanan** — `Field` + `FieldLabel` + `Textarea` pesan commit (monospace, `resize-none`, tinggi
  mengikuti ruang) + `FieldDescription` hint bahwa commit hanya di repo collection (push tetap aksi
  terpisah), lalu `Alert` untuk error (varian `destructive`) dan hasil commit (varian `success`,
  `api.commit.done`).
- **Footer** — `DialogFooter`: hint keyboard + tombol Cancel/Commit (`Spinner` saat berjalan).
- **Pemisah** — `<Separator />` antara header dan body.

## Kenapa dialog bisa "cuma menutupi sidebar + konten"

Dua sebab, keduanya sudah ditutup di satu tempat supaya tidak berulang:

1. **Tumpukan (stacking).** Seluruh chrome shell — title bar, activity bar, aside panel,
   chat sidebar, status bar — hidup di dalam `#root`, sedangkan isi dialog portal berada di
   `document.body`. Selama `#root` **tidak** membentuk stacking context, chrome yang punya
   `position` + `z-index` (mis. rail transisi `z-index: 30` di `index.css`, `aside` panel
   `relative`, `backdrop-blur-xl`) bisa menang tumpukan terhadap overlay portal → overlay hanya
   "terlihat" di area yang tidak tertutup chrome.
   **Perbaikan:** `#root { isolation: isolate }` (`web/src/layers.css`). Apa pun `z-index` chrome di
   dalam `#root`, seluruh isinya selalu di bawah elemen portal di `body`. Ini hanya urusan tumpukan
   — layout/scroll tidak berubah.
2. **Geometri.** `h-dvh`/`w-full` pada elemen `fixed` bergantung pada cara viewport unit
   di-resolve (`zoom` dari `web/src/lib/zoom.ts`, `visualViewport`, transform animasi dialog), dan
   bisa menyisakan tepi kanan/bawah.
   **Perbaikan:** `[data-slot="dialog-content"][data-fullscreen="true"]` di `layers.css` memaksa
   `position: fixed; inset: 0; width/height: auto; max-*: none; transform: none` — keempat sisi
   diikat ke viewport, sisa `translate ±50%` milik dialog tengah dimatikan.

Karena itu bentuk layar penuh **tidak** diduplikasi di pemanggil: `DialogContent` punya prop
`fullscreen` (`web/src/components/ui/dialog.tsx`) yang menandai `data-fullscreen="true"` dan menambah
`FULLSCREEN_CLASSES`. Pemanggil hanya menambah kelas struktur (`flex flex-col gap-0 overflow-hidden`).

## Kenapa dialog tetap terbuka setelah commit

`POST …/git-commit` mengembalikan `{ commit, branch, files }`. Dialog menampilkan hash pendek + branch
(`api.commit.done`), memuat ulang `git-status` (daftar file jadi kosong, badge jadi `clean`), dan
memanggil `onCommitted()` supaya **panel** memuat ulang tree-nya (badge jumlah file belum di-commit).
Menutup dialog tetap keputusan user — tidak ada penutupan otomatis yang membuat user kehilangan
konteks commit yang baru dibuat. Mengubah pesan lagi akan mengaktifkan kembali tombol Commit,
sehingga dua commit berurutan mungkin tanpa menutup dialog.

## Bentuk `status.files`

`GET …/git-status` mengembalikan `files: string[]` hasil `git status`. Bentuk entri berbeda antar
scope (bare path untuk `worktree`/`clone`, baris porcelain/filtered untuk `workspace`), jadi UI tidak
membacanya langsung: `web/src/lib/api-git-files.ts` menormalkan lewat

- `splitGitFileEntry(entry)` → `{ code, path }` (menerima `path`, `M path`, `??\tpath`),
- `collectGitFiles(entries)` → dedupe per path (satu file bisa muncul dua kali: staged + unstaged),
  buang entri kosong, urutkan path supaya tampilan stabil,
- `gitFileBadgeVariant(code)` → varian `Badge` (`success`/`secondary`/`destructive`/`outline`) dari
  token tema — dipakai dialog,
- `gitFileTone(code)` → kelas warna teks (**deprecated**, disisakan untuk pemakaian teks biasa).

Helper ini murni (tanpa React) dan diuji di `web/src/lib/api-git-files.test.ts`.

## File terkait

| File                                              | Peran                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `web/src/components/api/ApiCommitDialog.tsx`      | dialog layar penuh: status + pesan + commit (di-`lazy()` dari panel)       |
| `web/src/components/ui/dialog.tsx`                | primitif `Dialog` + prop `fullscreen` (`FULLSCREEN_CLASSES`)               |
| `web/src/layers.css`                              | `#root { isolation: isolate }` + aturan `[data-fullscreen="true"]`         |
| `web/src/main.tsx`                                | urutan impor CSS (`index.css` → `focus-layout.css` → `layers.css` → …)     |
| `web/src/lib/api-git-files.ts`                    | normalisasi entri `git-status` + varian badge kode status                  |
| `web/src/components/ui/{alert,field,textarea}.tsx` | primitif registry yang dipakai dialog                                     |
| `web/src/components/api/ApiPanel.tsx`             | tombol Commit hanya menyimpan `commitFor` + merender dialog lazy            |
| `web/src/lib/api-dialogs-ui.test.ts`              | guard: dialog memakai portal + `fullscreen`, panel tidak merender modal     |
| `web/src/lib/api-commit-dialog-shadcn.test.ts`    | guard: dialog memakai komponen shadcn, tanpa markup/warna mentah            |
| `web/src/lib/ui-layers.test.ts`                   | guard: `layers.css` (isolation + inset 0) dan kontrak prop `fullscreen`      |

## Guard & verifikasi

```bash
npm --prefix web run test    # api-dialogs-ui + api-commit-dialog-shadcn + ui-layers + api-git-files
npm --prefix web run build   # chunk ApiCommitDialog tetap terpisah (lazy)
npm --prefix web run typecheck
```

Guard `api-dialogs-ui.test.ts`:

1. `ApiCommitDialog` memakai `<DialogContent>` (portal Radix) dan `showCloseButton={false}`,
2. dialog memakai prop `fullscreen` — **bukan** daftar kelas di pemanggil — dan tidak lagi memakai
   `h-dvh`; `components/ui/dialog.tsx` wajib punya `data-fullscreen={fullscreen ? "true" : undefined}`
   serta kelas `inset-0`, `max-w-none`, `translate-x-0`, `translate-y-0`, `rounded-none`, `p-0`,
3. aturan dialog lain tetap: `min-h-0` + `overflow-y-auto` + `break-words`,
4. `ApiPanel.tsx` **tidak** lagi memuat `fixed inset-0 z-50` maupun state `commitMessage`,
5. dialog memuat status sendiri (`gitStatus`), commit lewat `gitCommit`, dan menampilkan
   `api.commit.done` (tidak menutup diri setelah commit).

Guard `ui-layers.test.ts`:

1. `layers.css` diimpor `main.tsx` **setelah** `index.css`,
2. `#root` wajib `isolation: isolate` (chrome tidak bisa menutupi overlay portal),
3. aturan `[data-fullscreen="true"]` wajib `position: fixed` + `inset: 0` + `max-*: none` +
   `transform: none`, tanpa `dvh`,
4. `DialogContent` punya `fullscreen?: boolean`, `FULLSCREEN_CLASSES` lengkap, dan dialog biasa tetap
   di tengah (`CENTERED_CLASSES` dengan `translate-x-[-50%]`),
5. `ApiCommitDialog` memakai prop `fullscreen` dan **tidak** menyimpan `h-dvh`/`inset-0` sendiri.

Guard tambahan `api-commit-dialog-shadcn.test.ts`:

1. import `@/components/ui/*` untuk alert, badge, button, card, dialog, empty, field, separator,
   skeleton, spinner, textarea,
2. tidak ada `<textarea>`, `<input>`, `<hr>`, `dark:`, maupun kelas `text-emerald/amber/sky`,
3. status file memakai `<Badge variant={gitFileBadgeVariant(…)}>`,
4. `Field` + `FieldLabel` + `FieldDescription` + `Textarea` untuk form, `Alert` untuk error/sukses,
   `Empty`/`Skeleton`/`Spinner` untuk state, `Separator` + `DialogFooter` di footer,
5. primitif baru (`textarea`, `alert`, `field`) tetap berbentuk registry (`data-slot`, `cn` dari
   `@/lib/utils`, varian semantik).

## Catatan

- Dialog ini **tidak** melakukan push; `Push` tetap tombol terpisah di panel (collection scope
  `worktree`/`clone`). Scope `workspace` tidak menampilkan tombol Commit sama sekali (lihat
  [`api-client.md`](api-client.md) §scope git).
- Full screen memakai `inset: 0` (bukan `h-dvh`/`100vh`): keempat sisi diikat ke viewport sehingga
  tidak ada sisa tepi di webview desktop dan tidak terpengaruh zoom aplikasi (`Ctrl/Cmd +/-`).
- `Esc`/klik overlay ditutup lewat `onOpenChange` → `requestClose()`, yang menolak menutup selama
  request commit berjalan.
- `Textarea` dari registry mematikan autocapitalize/autocorrect/spellcheck (WKWebView macOS
  menyalakannya secara default dan itu merusak pesan commit teknis).
- **Kalau gejala lama muncul lagi:** pastikan bundel web sudah dibangun ulang
  (`npm --prefix web run build`) — aplikasi menjalankan `web/dist`, bukan source. Sesudah itu periksa
  di DevTools: `getComputedStyle(document.querySelector('[data-slot="dialog-content"]')).inset` harus
  `0px` dan `document.getElementById("root")` harus punya `isolation: isolate`.
