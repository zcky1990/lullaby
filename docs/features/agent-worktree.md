# Parallel Build di git worktree terisolasi (NEXT-6 · _Dream Mode_)

Chat **Build** biasanya menulis langsung ke `projects.workspace_path`, sehingga dua tiket tidak bisa
dikerjakan bersamaan. Dengan opsi **“Run in isolated worktree”**, satu run Build mendapat branch +
worktree sementara sehingga beberapa run bisa jalan paralel tanpa saling menimpa (termasuk saat
daemon menjalankannya di background, lihat
[background-runs.md](background-runs.md)).

Implementasi:

| Bagian | File |
| --- | --- |
| Helper worktree agent (buat, diff, merge, buang, cleanup) | `src/server/chat/worktree.ts` |
| Operasi git worktree (dipakai juga Menu API) | `src/integrations/git-worktree.ts` |
| Route HTTP | `src/server/routes/worktrees.ts` (didaftarkan di `main.ts`) |
| Persistensi run | `src/db/db.ts` (`chat_runs.worktree_path` / `worktree_branch`) |
| UI | `web/src/components/WorktreePanel.tsx` (di tab **Review**) |

## Mengaktifkan

1. **Manual (sesi Build)** — toggle **Run in isolated worktree** di composer `ChatSidebar`. Pilihan
   disimpan di `localStorage` (`rnd.chatWorktree:v1`) dan hanya dikirim untuk mode `build`
   (`isolatedWorktree: true` pada body `POST /api/projects/:id/chat`). Mode Plan tetap read-only di
   working tree utama.
2. **Automation To Do → In Progress** — Global Settings → Automation →
   `auto_build_isolated_worktree` (`app_settings`). Saat aktif, auto-build dari kolom tiket memakai
   `isolatedWorktree: true`.

## Siklus hidup satu run

1. `startChat(..., { isolatedWorktree: true, worktreeLabel })` memanggil `createAgentWorktree()`.
2. `worktreeLabelFor()` (`router.ts`) mengambil key tiket dari prompt (`LOCAL-xxxxxx`, `ENG-123`)
   atau 40 karakter pertama prompt sebagai label.
3. Branch `agent/<label>` (nama bebas dijamin `suggestBranchName`) dibuat dari `HEAD` working tree
   utama, lalu `git worktree add` ke
   `{appDataDir}/agent-worktrees/<projectSlug>/<label>-<stamp>`.
4. `run.workspace` diisi **root worktree** (bukan `workspace_path`) sehingga semua tool file &
   shell agent (`list_files`, `read_file`, `write_file`, `edit_file`, `search_files`, `git_*`, …)
   bekerja di dalam worktree.
5. `run.worktreePath` + `run.worktreeBranch` disimpan ke `chat_runs` (kolom `worktree_path` /
   `worktree_branch`, migrasi `ensureColumn` idempotent) lewat `runConfigForPersistence()`; daftar
   worktree yang masih dirujuk record itu dibaca `listChatRunWorktreePaths()`.
6. Run yang terputus (`resumable`) dan run yang di-rehidrasi setelah restart memakai root worktree
   lagi — `hydrateRow()` / `resumeChatRun()` memakai `resolveRunWorkspace(mainWorkspace, worktreePath)`.

## Guard

- **Tanpa opsi** tidak ada yang berubah: `resolveRunWorkspace(main, null|undefined|" ")` →
  `main`, dan record `chat_runs` run biasa tetap dihapus setelah review selesai (perilaku lama).
- **Lokasi** worktree wajib di luar workspace project (`checkWorktreeTarget`) dan hanya path di
  bawah `{appDataDir}/agent-worktrees` yang boleh dihapus (`isAgentWorktreePath`). Worktree Menu
  API (`{appDataDir}/worktrees`) dan folder pengguna tidak pernah tersentuh.
- **Run hidup**: `discardAgentWorktree()` menolak membuang worktree yang masih dipakai run yang
  sedang berjalan (`liveWorktreePaths()` hanya menghitung run tanpa `finishedAt`); tombol **Buang**
  di UI ikut dinonaktifkan selama badge `run aktif` tampil. Run yang sudah selesai (menunggu
  review) tidak lagi menahan worktree-nya.
- **Paralel**: run ber-worktree tidak memanggil `pruneSupersededChatRuns()` saat selesai, jadi
  record run lain (dan worktree-nya) tidak ikut terpangkas.
- **Workspace bukan repo git** → run gagal dengan pesan jelas (`Gagal membuat worktree terisolasi:
  …`), tidak jatuh ke working tree utama.

## Tab Review: kelola worktree

`WorktreePanel` (dipasang di `ReviewTab`, termasuk saat tidak ada perubahan tertunda) memanggil
`GET /api/projects/:id/worktrees` dan menampilkan per worktree: branch, jumlah commit di atas base,
badge `belum di-commit` / `run aktif`, plus aksi:

| Aksi | Endpoint | Efek |
| --- | --- | --- |
| **Diff** | `GET …/worktrees/diff?path=` | `git diff` worktree vs merge-base dengan branch aktif (termasuk perubahan belum di-commit, dipotong 200 ribu karakter) |
| **Merge** | `POST …/worktrees/merge` `{ path, mode: "merge" }` | commit dulu sisa perubahan worktree, lalu `git merge --no-ff <branch>` ke branch aktif |
| **Cherry-pick** | `POST …/worktrees/merge` `{ path, mode: "cherry-pick" }` | `git cherry-pick <base>..<branch>` (gagal → `--abort`, repo tidak setengah jalan) |
| **Buat PR** | `POST /api/projects/:id/github/pull-request` (PROD-4) | `head` = branch worktree, `base` = branch aktif (`GitPrButton`; GitLab/Bitbucket mengikuti provider code hosting, lihat [code-hosting.md](code-hosting.md)) |
| **Buang** | `POST …/worktrees/discard` `{ path }` | `git worktree remove --force` + prune + `git branch -D` |

Kegagalan git (mis. konflik merge) dikembalikan sebagai `400 { error }`; UI menampilkannya di baris
error panel, bukan toast yang hilang.

## Cleanup otomatis saat start

`cleanupOrphanAgentWorktrees()` dipanggil `bootstrap()` **setelah** `rehydrateChatRuns()`:

- worktree yang masih dirujuk record `chat_runs` atau dipakai run hidup **dipertahankan** (diff-nya
  masih bisa di-merge setelah restart),
- worktree yatim dibuang dan branch-nya dihapus hanya bila sudah ter-merge (`git branch -d`),
- folder sisa (tidak terdaftar sebagai worktree git, mis. crash sebelum record tersimpan)
  dihapus dan repo di-`prune`.

## Test

`test/agent-worktree.test.ts` (Deno, butuh binary `git`; test yang menyentuh git di-`ignore` bila
git tidak ada):

- guard `resolveRunWorkspace` (tanpa opsi → working tree utama),
- whitelist path cleanup (`isAgentWorktreePath`),
- dua worktree paralel dari satu repo tidak saling menimpa + `listAgentWorktrees` / diff,
- buang worktree menghapus folder + branch, menolak path asing, dan menolak worktree yang masih
  dipakai run hidup,
- merge & cherry-pick membawa hasil ke branch lokal dan meninggalkan working tree bersih,
- cleanup membuang worktree yatim dan menyisakan yang masih dipakai run,
- `chat_runs` menyimpan `worktree_path` / `worktree_branch`, hydrate memakai root worktree, dan dua
  run worktree paralel tetap punya record masing-masing.

## Batasan

- Satu worktree per run; worktree tidak di-`rebase`/`fetch` otomatis.
- Merge/cherry-pick selalu ke **branch yang sedang aktif** di working tree utama (tidak ada pilihan
  target branch di panel).
- Panel worktree ada di tab **Review**; popover tray *Sessions* (`/panel/sessions`) tetap hanya
  menampilkan daftar run aktif.
- Worktree tidak dihapus otomatis setelah merge — user membuangnya lewat tombol **Buang** (atau
  cleanup saat start membuangnya bila record run-nya sudah kedaluwarsa).
