# Explorer (File Tree) — auto-refresh

Panel **Files** menampilkan pohon file `projects.workspace_path`. Selain aksi manual
(new file/folder, rename, cut/copy/paste, delete, drag ke chat), pohon kini **menyegarkan diri
sendiri** saat isi workspace berubah dari luar.

## Auto-refresh

| Aspek | Nilai |
| --- | --- |
| Sumber event | `Deno.watchFs(<workspace>, { recursive: true })` per project (`src/server/fs-watch.ts`) |
| Transport | SSE `GET /api/events`, tipe `workspace.fs` (lewat `bus.publish`, hub tunggal) |
| Payload | `{ projectId, dirs: string[] }` — direktori **relatif** yang berubah (`""` = root) |
| Debounce server | 300 ms, digabung per project, maksimal 40 dir per event |
| Debounce klien | 180 ms (`WORKSPACE_FS_DEBOUNCE_MS`) |
| Yang di-refresh | hanya dir yang sedang dimuat (root + folder yang pernah dibuka) |
| Diabaikan | `.git`, `node_modules`, `dist`, `build`, `target`, `.venv`, `__pycache__`, `.next`, `.nuxt`, `.svelte-kit`, `.cache`, `.turbo`, `.parcel-cache` |

Konsekuensi penting: **expand state, fokus, dan input rename/create tidak hilang** — beda dengan
tombol Refresh yang memang me-reset pohon lalu memuat ulang dari root.

Yang memicu pembaruan tanpa aksi manual: file dibuat/dihapus/di-rename dari terminal, `git
checkout`/`pull`, chat `write_file`/`edit_file`, generator dokumen, atau aplikasi lain di luar
Lolly.

Catatan:

- Event `workspace.fs` **tidak** masuk tabel `events`, jadi timeline aktivitas dan sleep report
  tidak kebanjiran.
- Watcher dimulai dari `bootstrapBackground()` (tidak menunda first paint) dan disinkronkan tiap
  15 detik ke daftar project, sehingga project baru / `workspace_path` yang diganti ikut dipantau.
- Jika `Deno.watchFs` gagal (root belum ada, izin ditolak, limit inotify di Linux), kegagalan
  dicatat **sekali** di log lalu watcher dicoba ulang berkala; Explorer tetap berfungsi dengan
  tombol Refresh manual.
- Kalau folder yang sedang terbuka ternyata sudah dihapus, cache anaknya dibuang sehingga saat
  dibuka lagi ia diambil ulang dari server.

## Aksi explorer yang tersedia

| Aksi | Cara |
| --- | --- |
| Buka file | klik baris (file terbuka sebagai tab; `Cmd/Ctrl+S` menyimpan) |
| Expand/collapse | klik folder |
| Multi-select | `Cmd/Ctrl+klik` toggle, `Shift+klik` rentang pada baris yang terlihat (VSX-7) |
| Pindah via drag & drop | seret file/folder ke folder lain (atau ke area kosong = root) — VSX-7 |
| File/folder baru | tombol di header panel, atau menu kanan (root / folder / file) |
| Rename | menu kanan → Rename, atau `Cmd/Ctrl+Enter` saat panel fokus |
| Hapus | menu kanan → Delete, atau `Cmd/Ctrl+Backspace` (`⌘⌫` di macOS) |
| Cut / copy / paste | menu kanan (paste ke root lewat menu area kosong) |
| Preview HTML | menu kanan → Open in browser (file `.html`) |
| Drag ke chat | seret file ke sidebar chat (`.md`/kode masuk sebagai konteks) |
| Reveal file aktif | tombol header (ikon bidik) atau menu kanan area kosong — VSX-7 |
| Collapse all | tombol header (chevron) atau menu kanan area kosong — VSX-7 |
| Copy path relatif | menu kanan → Copy relative path — VSX-7 |
| Refresh paksa | tombol Refresh di header (reset pohon lalu muat ulang) |

Penanda: nama **tebal** = ada perubahan belum disimpan (dirty), badge `U` (untracked) / `M`
(modified) dari `git status`, titik `•` untuk file dirty.

## Ergonomi Explorer (VSX-7)

Sebelumnya Explorer hanya punya satu seleksi (`focusPath`) dan drag hanya untuk chat.

- **Multi-select**: `Cmd/Ctrl+klik` = toggle, `Shift+klik` = rentang pada baris yang **terlihat**
  (folder yang tertutup tidak ikut dihitung), klik biasa = seleksi tunggal + anchor baru. Aksi
  (delete/cut/copy/paste/copy path) mengikuti entri **terakhir difokus**; folder + anaknya yang
  ikut terpilih dipangkas supaya tidak dikirim dua kali.
- **Drag & drop pindah**: seret file/folder ke folder lain (`api.movePath` per sumber) atau ke area
  kosong untuk memindah ke root. Drop target di-highlight; target ditolak bila = dirinya sendiri,
  di dalam folder yang diseret, atau no-op (semua sumber sudah di folder itu). Backend tetap
  menjaga hal yang sama. Drop satu file juga mengisi `application/x-rnd-workspace-path`, jadi
  drag ke chat sidebar tetap bekerja; drag banyak entri / folder memakai MIME internal
  `application/x-rnd-explorer-paths` sehingga chat tidak menerimanya.
- **Reveal file aktif**: expand folder induk file yang sedang terbuka di tab lalu scroll ke
  barisnya (`scrollIntoView({ block: "nearest" })`). Tab yang menyimpan path absolut (dibuka dari
  chat) dicocokkan lewat suffix path yang sudah dimuat.
- **Collapse all**: tutup semua folder tanpa membuang cache anaknya, jadi expand lagi terasa instan.
- **Copy relative path** di menu kanan (banyak entri = satu path per baris).
- Expand state tidak terganggu: aksi di atas hanya menambah/menutup folder yang relevan, dan
  langganan `workspace.fs` tetap **satu** (`useEventSubscription`).

## Status di tab file

Menyimpan dan memuat file dilakukan tab file (`PUT /api/projects/:id/files/content`). Tab tidak
memuat ulang isi file secara otomatis saat file berubah di disk (lihat daftar gap VS Code:
`docs/features/editor-vscode-parity.md`) — Explorer yang ikut segar, isi editor yang sedang
terbuka tidak ditimpa agar edit yang belum disimpan tidak hilang.

## API & modul

| Bagian | Lokasi |
| --- | --- |
| Watcher + event | `src/server/fs-watch.ts` (`watchWorkspaceRoot`, `toRelativeDirs`, `startWorkspaceWatchers`) |
| Start | `src/core/bootstrap.ts` → `bootstrapBackground()` |
| Helper klien | `web/src/lib/explorer-refresh.ts` (`parseWorkspaceFsEvent`, `pickLoadedDirs`, `loadedDirs`) |
| Helper seleksi/drop/reveal (VSX-7) | `web/src/lib/explorer-selection.ts` (`applySelectionClick`, `flattenVisible`, `isValidDropTarget`, `planMove`, `pruneNestedEntries`, `resolveRevealTarget`, `ancestorDirsOf`) |
| UI | `web/src/components/explorer/FileTreePanel.tsx` |
| Test | `test/fs-watch.test.ts`, `web/src/lib/explorer-refresh.test.ts`, `web/src/lib/explorer-selection.test.ts` |

Tidak ada endpoint HTTP baru; tidak ada perubahan skema DB.
