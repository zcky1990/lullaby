# Menu API — dialog Commit full screen

Dialog commit collection Menu API: dari modal kecil di panel menjadi **layar penuh**
(`ApiCommitDialog`). Bagian dari epic Menu API (`LOCAL-A4010B`).

## Masalah yang diperbaiki

Sebelumnya tombol **Commit** di panel kiri membuka `div` `fixed inset-0 max-w-sm` yang dirender
**di dalam** `components/api/ApiPanel.tsx`. Karena elemen `position: fixed` tetap terkurung
*containing block* terdekat bila ada ancestor dengan `transform`/`zoom`/`contain` — dan panel hidup
di dalam rail/sidebar — hasilnya dialog terlihat menempel/menyempit di area sidebar, bukan menutupi
window.

## Perilaku sekarang

| Aspek        | Sebelum                                  | Sesudah                                                       |
| ------------ | ---------------------------------------- | ------------------------------------------------------------- |
| Container    | `div fixed inset-0` di dalam panel       | `DialogContent` Radix → **portal** ke `document.body`          |
| Ukuran       | `max-w-sm`, konten cuma input pesan      | `top-0 left-0 h-dvh max-w-none` (menutupi seluruh viewport)    |
| Data         | pesan default dari panel                 | `git-status` dimuat dialog: branch, ahead/behind, file berubah |
| Sukses       | dialog ditutup lalu panel reload         | dialog tetap terbuka, status di-refresh, hash commit tampil    |
| Keyboard     | Enter                                    | `Cmd/Ctrl+Enter` commit, `Esc` tutup                           |
| Saat commit  | tombol bisa dobel-klik                   | dialog terkunci (tombol + Esc + overlay di-disable)            |

Isi dialog:

- **Header** — judul, nama collection, badge branch / `clean` / `{n} uncommitted` / ahead / behind,
  tombol refresh status dan tutup.
- **Kiri** — daftar file yang berubah (`api.commit.files`), satu baris per file: kode status berwarna
  (`A` hijau, `M` kuning, `D` merah, `R` biru, `??` netral) + path monospace (di-`truncate` dengan
  tooltip penuh). Area ini `overflow-y-auto` dengan `min-h-0` supaya daftar panjang tidak mendorong
  footer keluar layar.
- **Kanan** — `<textarea>` pesan commit (monospace, `resize-none`, tinggi mengikuti ruang), hint bahwa
  commit hanya di repo collection (push tetap aksi terpisah), pesan error, dan pesan sukses
  `api.commit.done`.
- **Footer** — hint keyboard + tombol Cancel/Commit.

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
- `gitFileTone(code)` → kelas warna badge.

Helper ini murni (tanpa React) dan diuji di `web/src/lib/api-git-files.test.ts`.

## File terkait

| File                                            | Peran                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| `web/src/components/api/ApiCommitDialog.tsx`    | dialog full screen: status + pesan + commit (di-`lazy()` dari panel)       |
| `web/src/lib/api-git-files.ts`                  | normalisasi entri `git-status` + warna kode status                        |
| `web/src/components/api/ApiPanel.tsx`           | tombol Commit hanya menyimpan `commitFor` + merender dialog lazy          |
| `web/src/lib/api-dialogs-ui.test.ts`            | guard: dialog memakai portal + full screen, panel tidak merender modal     |

## Guard & verifikasi

```bash
npm --prefix web run test    # api-dialogs-ui + api-git-files
npm --prefix web run build   # chunk ApiCommitDialog tetap terpisah (lazy)
```

Guard yang dijaga `api-dialogs-ui.test.ts`:

1. `ApiCommitDialog` memakai `<DialogContent>` (portal Radix) dan `showCloseButton={false}`,
2. kelas full screen wajib ada: `top-0`, `left-0`, `h-dvh`, `max-w-none`, `translate-x-0`,
   `translate-y-0`, `rounded-none`, `p-0`,
3. aturan dialog lain tetap: `min-h-0` + `overflow-y-auto` + `break-words`,
4. `ApiPanel.tsx` **tidak** lagi memuat `fixed inset-0 z-50` maupun state `commitMessage`,
5. dialog memuat status sendiri (`gitStatus`), commit lewat `gitCommit`, dan menampilkan
   `api.commit.done` (tidak menutup diri setelah commit).

## Catatan

- Dialog ini **tidak** melakukan push; `Push` tetap tombol terpisah di panel (collection scope
  `worktree`/`clone`). Scope `workspace` tidak menampilkan tombol Commit sama sekali (lihat
  [`api-client.md`](api-client.md) §scope git).
- Full screen memakai `h-dvh` (bukan `100vh`) supaya tidak terpotong di webview desktop.
- `Esc`/klik overlay ditutup lewat `onOpenChange` → `requestClose()`, yang menolak menutup selama
  request commit berjalan.
