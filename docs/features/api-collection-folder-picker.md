# Pemilih folder Menu API (dialog Setup Git)

Wizard Setup Git collection Menu API (`web/src/components/api/ApiGitSetupDialog.tsx`) meminta dua
jenis lokasi, dan keduanya bisa **dipilih lewat dialog folder native** — bukan hanya diketik:

| Langkah 2      | Scope `worktree` (git berbeda)                 | Scope `workspace` (git project)                |
| -------------- | ---------------------------------------------- | ---------------------------------------------- |
| Input          | **Lokasi worktree** (path absolut di luar repo) | **Folder di dalam repo project** (relatif)      |
| Tombol         | `Browse…` → dialog folder native                | `Browse…` → dialog folder native                |
| Judul dialog   | "Pilih folder worktree API"                     | "Pilih folder collection di dalam repo project" |
| Folder awal    | nilai input, atau parent-nya                    | root workspace project                          |

## Kontrak binding `chooseDirectory`

Binding lama hanya membuka dialog tanpa argumen (`pickDirectory()`), sehingga judulnya selalu
"Pilih folder" dan dialog selalu terbuka di lokasi default OS. Sekarang webview mengirim dua
argumen opsional:

```
binding: chooseDirectory(title?: string, defaultPath?: string) => Promise<string | null>
```

- `title` — `src/desktop/dialogs.ts` → `normalizePickTitle()`: satu baris, karakter kontrol
  diratakan jadi spasi, dipotong 120 karakter, kosong/non-string → `"Pilih folder"`.
- `defaultPath` — `startDirectoryFor()`: dipakai **hanya bila** direktori itu ada; bila tidak,
  parent-nya dipakai (kasus umum: user mengetik path worktree yang belum dibuat); bila keduanya
  tidak ada, dialog memakai default OS. Implementasi per platform: AppleScript
  `default location POSIX file`, PowerShell `FolderBrowserDialog.SelectedPath`, `zenity
  --filename=<dir>/`.
- Mengembalikan path absolut, atau `null` bila dibatalkan / dialog tidak tersedia (Linux tanpa
  `zenity`, runtime non-desktop).

Klien: `web/src/lib/bindings.ts` (`canPickDirectory()`, `chooseDirectory(title, defaultPath)`).
`chooseWorkspaceDirectory()` tetap ada sebagai pembungkus tanpa argumen untuk panel Workspace.

## Perilaku di dialog

- **Browser biasa / tanpa binding desktop** — tombol `Browse…` `disabled` dengan tooltip
  "Pemilih folder native hanya ada di aplikasi desktop", dan path tetap bisa ditempel manual
  (di scope `worktree` ada hint permanen soal ini).
- **Setelah memilih (scope `worktree`)** — path dipakai apa adanya sebagai lokasi worktree, lalu
  preflight dijalankan ulang **silent** (tanpa skeleton, dialog tidak berkedip).
- **Folder induk tidak kosong** — preflight mengembalikan `worktreeExists && !adoptable`; dialog
  menampilkan error dari server plus tombol satu klik
  `Pakai <folder yang dipilih>/<slug>` (`worktreePathFromPick`). Folder yang namanya sudah sama
  dengan slug dipakai apa adanya supaya memilih ulang worktree yang ada tetap mungkin.
- **Folder berisi `api-collection.json`** — ditandai "akan diadopsi" (mode adopsi di step 3).
- **Scope `workspace`** — path absolut dari dialog diubah menjadi relatif terhadap workspace
  (`toWorkspaceRelativePath`); folder di luar workspace atau root workspace sendiri ditolak
  langsung di dialog ("Folder itu di luar workspace project…") tanpa round-trip.

Helper murni ada di `web/src/lib/api-collection-flow.ts`:

| Helper                    | Fungsi                                                                   |
| ------------------------- | ------------------------------------------------------------------------ |
| `normalizePickedPath`     | trim, `\\` → `/`, tanpa trailing slash                                   |
| `isInsideWorkspacePath`   | bandingkan path dengan workspace (case-insensitive untuk drive Windows)  |
| `toWorkspaceRelativePath` | `{ folder, outside }` — folder relatif untuk scope `workspace`           |
| `worktreePathFromPick`    | usulan `<folder>/<slug>` untuk folder induk                              |

Server tetap sumber kebenaran: semua nilai divalidasi ulang di `preflight()` / `setupGit()`
(`checkWorktreeTarget`, `checkSharedTarget`).

## Test

- `test/desktop-dialogs.test.ts` — normalisasi judul, pemilihan folder awal (temp dir), dan guard
  sumber bahwa binding `chooseDirectory` meneruskan `title` + `defaultPath`.
- `web/src/lib/api-collection-flow.test.ts` — helper path (termasuk path drive Windows).
- `web/src/lib/api-dialogs-ui.test.ts` — guard UI: dua tombol browse, preflight ulang setelah
  memilih, tawaran `<folder>/<slug>`, penolakan folder di luar workspace.
