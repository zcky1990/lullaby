# Diff git dua kolom + gutter editor (VSX-8)

Tab **Git** tidak lagi hanya menempelkan patch unified sebagai teks berwarna: file yang dipilih
ditampilkan sebagai diff **dua kolom** Monaco (`createDiffEditor`, tanpa menambah chunk utama), dan
editor file memberi penanda gutter untuk baris yang berubah menurut `git diff`.

Tiket: `LOCAL-EC43A3` · gap P1 di [editor-vscode-parity.md](editor-vscode-parity.md) §6.

## Bagian-bagian

| Berkas                                     | Peran                                                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `src/server/routes/git-file-view.ts`       | `GET /api/projects/:id/git/file-view?path=&staged=&sides=` → `{ original, modified, unified0, binary, truncated, untracked }` |
| `web/src/lib/git-hunks.ts`                 | `parseUnifiedDiff` (lama) + `changedLineRanges()` / `diffLineCounts()` (baru)                                                 |
| `web/src/lib/git-gutter.ts`                | rentang baris → dekorasi Monaco (`linesDecorationsClassName`), `mergeLineRanges`, `fetchGitLineRanges`                        |
| `web/src/components/MonacoDiffEditor.tsx`  | pembungkus `DiffEditor` `@monaco-editor/react` (tema, font, opsi editor user)                                                 |
| `web/src/components/git/GitDiffPane.tsx`   | pane diff tab Git: Monaco bila memungkinkan, `GitDiffView` bila tidak                                                         |
| `web/src/components/GitFileDiffDialog.tsx` | dialog diff untuk file yang sedang dibuka di editor                                                                           |
| `web/src/components/MonacoViewer.tsx`      | dekorasi gutter + tombol kecil `+n ~n -n` untuk membuka dialog diff                                                           |

## Alur server

`git-file-view` sengaja tidak memakai `record()` (tidak masuk timeline aktivitas): endpoint ini
dipanggil setiap file dibuka/refresh.

| Kasus                     | `original`                                         | `modified`       | `unified0`                                 |
| ------------------------- | -------------------------------------------------- | ---------------- | ------------------------------------------ |
| Working tree (`staged=0`) | isi index (`git show :path`), fallback `HEAD:path` | isi file di disk | `git diff --unified=0`                     |
| Staged (`staged=1`)       | `HEAD:path`                                        | isi index        | `git diff --cached --unified=0`            |
| Untracked                 | `""`                                               | isi file di disk | diff `new file` sintetis (semua baris `+`) |
| Binary                    | `""`                                               | `""`             | `Binary files …` → `binary: true`          |

Batas: satu sisi > 300.000 karakter (`truncated: true`) atau diff file untracked > 20.000 baris
(tidak disintesis). Keduanya membuat klien memakai tampilan patch teks.

`sides=0` melewati pembacaan isi file — dipakai gutter editor yang hanya butuh `unified0`.

## Rentang baris (gutter)

`changedLineRanges()` berjalan di atas hunk hasil `parseUnifiedDiff()`:

- baris konteks menutup blok perubahan,
- `+` menaikkan nomor baris file baru,
- blok tanpa `+` (penghapusan) ditandai di baris `newStart` — baris terakhir sebelum potongan yang
  hilang, seperti gutter VS Code,
- blok dengan `+` **dan** `-` = `modified`, hanya `+` = `added`.

`buildGutterDecorations()` menggabungkan rentang bersebelahan lalu memetakan:
`linesDecorationsClassName` (`git-gutter-added|modified|deleted`, bar 3 px di kolom dekorasi) dan
`className` (`git-line-added|modified`, latar baris tipis; tidak untuk baris terhapus). Warnanya
memakai token tema (`--success`, `--info`, `--destructive`) di `web/src/index.css`.

Gutter di-refresh saat project/path berganti dan saat tab berubah dari dirty → bersih (file
disimpan); tidak per ketikan. Status dirty dibaca dari store `lib/dirty-paths`.

## Aksi hunk tetap jalan

- Mode Monaco: baris chip hunk (`@@ -12,7 +12,9 @@`) di atas editor membawa tombol
  stage/unstage/discard yang sama dengan sebelumnya; aksinya memanggil `POST /git/apply-patch` lewat
  `buildHunkPatch()` seperti di `GitDiffView`.
- Fallback teks (`GitDiffView`): tombol hunk muncul saat hover header hunk (tidak berubah).

## Batas bundle

| Modul                                   | Chunk                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `MonacoDiffEditor`, `GitFileDiffDialog` | ikut chunk lazy `MonacoViewer` (impor statis dari `MonacoViewer`)                    |
| `GitDiffPane`                           | chunk `GitTab` (PERF-9), `MonacoDiffEditor` di-`lazy()`                              |
| `git-gutter.ts`, `git-hunks.ts`         | ikut chunk pemanggilnya (tidak ada di `App.tsx`)                                     |
| `features/diffEditor/register`          | `import()` di `lib/monaco.ensureMonacoDiffEditor()` saat diff editor pertama dipakai |

`App.tsx` (chunk utama) tidak menyentuh modul di atas — dijaga `web/src/lib/git-diff-lazy.test.ts`.

## Test

- `web/src/lib/git-hunks.test.ts` — hunk → rentang baris (unified=0, diff berkonteks, file baru).
- `web/src/lib/git-gutter.test.ts` — penggabungan rentang, kelas dekorasi, ringkasan `+ ~ -`.
- `web/src/lib/git-diff-lazy.test.ts` — guard lazy: `lazy()` + fallback, chunk utama bersih,
  kontribusi diff editor lewat dynamic import.

## Terkait

- [editor-vscode-parity.md](editor-vscode-parity.md) — daftar gap paritas editor
- [explorer.md](explorer.md) — status git di pohon file
