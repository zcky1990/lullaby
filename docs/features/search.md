# Quick Open & Find

Dua cara mencari di workspace, mirip VS Code.

## Quick Open — `Cmd/Ctrl+P`

- Modal palette untuk mencari **nama/path file**.
- Indeks file diambil dari `GET /api/projects/:id/files/index` (di-cache per project, refresh
  diam-diam saat dibuka).
- Pencarian fuzzy: nama file diprioritaskan, lalu substring path, lalu subsequence.
- `↑`/`↓` memilih, `Enter` membuka, `Esc` menutup.
- Folder yang diabaikan: `.git`, `node_modules`, `dist`, `build`, `target`, `.venv`, `__pycache__`,
  `.next`, `.nuxt`, `.svelte-kit`, dan cache umum lain. Maksimal 5000 file / 12 level.

## Find — menu Find

- **Find** tampil sebagai sidebar kiri (bukan tab) berisi pencarian teks seluruh workspace.
- Opsi **Match case** dan **Regex**.
- Debounce 180 ms; hasil dikelompokkan per file dengan nomor baris dan preview.
- Klik hasil → file dibuka pada baris tersebut (Monaco `revealLine`).
- Batas: 3000 file / 8 MB teks per pencarian, 200 hasil. Jika terpotong, UI menampilkan indikator.
- **Replace** (VSX-6): input "Replace with…" + tombol per file dan **Replace all**.
  Konfirmasi jumlah dulu; backend lalu menulis ulang file dan melaporkan `{ files, total, skipped }`.
  File dengan perubahan belum disimpan (dirty) dilewati, dan bila hasil pencarian terpotong
  replace **ditolak** seluruhnya (tidak ada perubahan sebagian). Perubahan di disk memicu
  event `workspace.fs`, jadi Explorer + tab file ikut ter-refresh.
- File biner dan file > 200 KB (dipotong `readWorkspaceFile`) dilewati/dicari pada bagian awal.
- `Cmd/Ctrl+F` tetap membuka find-in-file Monaco. `Cmd/Ctrl+Shift+F` membuka panel Find (activity
  bar). Layout deep work memakai `Cmd/Ctrl+Shift+D` (lihat `docs/ui.md`).

## API

| Method | Path                                           | Keterangan                                |
| ------ | ---------------------------------------------- | ----------------------------------------- |
| GET    | `/api/projects/:id/files/index`                | `{ files, truncated }`                    |
| GET    | `/api/projects/:id/files/find?q=&case=&regex=` | `{ matches, scanned, truncated, error? }` |
| POST   | `/api/projects/:id/files/replace`              | `{ files, total, skipped, truncated, error? }` |

`case=1` untuk case-sensitive, `regex=1` untuk regex. Query maksimal 300 karakter.

Body replace: `{ q, replace, case?, regex?, paths?, skip? }` — `paths` membatasi ke file
tertentu, `skip` berisi path dirty dari tab editor yang tidak boleh ditimpa.

## Implementasi

- Backend: `src/fs/workspace.ts` (`listWorkspaceFiles`, `findInWorkspace`) + route di
  `src/server/router.ts`. Replace: `src/fs/replace.ts` (`replaceInWorkspace`).
- Frontend: `web/src/components/QuickOpen.tsx`, `web/src/components/FindTab.tsx`.
- Shortcut didaftarkan di `web/src/App.tsx`; hasil Find membuka tab file dengan `line` sementara
  sidebar Find tetap terbuka (query tidak hilang).
- Tests: `test/files.test.ts`.
- Tests: `test/files.test.ts`, `test/replace.test.ts`.
