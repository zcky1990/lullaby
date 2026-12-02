# ADR: Collection git Menu API memakai worktree terpisah

- Status: diterima (dengan amendemen **scope `workspace`**, lihat bagian akhir)
- Konteks: epic LOCAL-A4010B (Menu API), tiket LOCAL-A96517 / LOCAL-5A9C0A

## Konteks

Collection Menu API bisa disimpan sebagai file JSON dan di-commit ke git. Ada dua pilihan lokasi:

1. **Working tree project** (`workspace_path`), satu branch dengan kode aplikasi.
2. **Worktree git terpisah di luar repo**, pada branch khusus `api/*`.

## Keputusan

Default memakai **worktree terpisah di luar repo**: `{appDataDir}/worktrees/<projectId>/<collectionSlug>`,
branch default `api/<collectionSlug>`, base ref default `HEAD` project (bisa diubah).

## Alasan

- **Tidak mengganggu pekerjaan user.** Menulis file collection di working tree project akan
  mengotori `git status`, ikut ter-stage pada commit kode, dan bisa memicu konflik dengan perubahan
  user.
- **Isolasi branch.** Riwayat collection (commit/push terpisah) tidak mencampur riwayat kode; user
  bisa review diff collection tanpa mengganggu branch kerja.
- **Commit/Push terkontrol.** Aplikasi hanya menjalankan git di dalam worktree, sehingga `git add`
  tidak pernah menyentuh file project.
- **Aman dari delete project.** Worktree berada di app data dir, tidak ikut terhapus saat user
  menghapus folder project (bisa dipulihkan lewat _adopsi_).

## Konsekuensi

- Perlu guard path: worktree **ditolak** bila berada di dalam workspace project
  (`checkWorktreeTarget`).
- Branch yang sudah ter-checkout di worktree lain membuat `git worktree add -b` gagal → dideteksi
  lebih awal + saran nama + flow **Repair**.
- Migrasi `git → local` wajib membersihkan worktree (`worktree remove` + `prune`); kalau tidak,
  folder yatim menumpuk di app data dir.
- Backup SQLite tidak memuat isi worktree; file collection tetap milik git (remote) atau folder app
  data.

## Amendemen: scope `workspace` (git **sama** dengan project)

Wizard Setup Git sekarang menanyakan sumber git (`api_collections.git_scope`):

| Scope       | Lokasi file                                 | Commit / Push                        |
| ----------- | ------------------------------------------- | ------------------------------------ |
| `worktree`  | `{appDataDir}/worktrees/<projectId>/<slug>` | panel API (tombol Commit/Push aktif) |
| `workspace` | `<workspace>/api-collections/<slug>`        | panel **Git project**                |

Alasan scope `workspace` ditambahkan: sebagian user memang ingin collection ikut repo+review+CI
project (satu commit untuk kode + request), tanpa worktree/branch tambahan.

Konsekuensi tambahan yang **wajib** dijaga:

- Setup `workspace` **tidak** menjalankan `git add -A`/commit di repo project — itu akan men-stage
  file user yang tidak berhubungan. Commit & push diserahkan ke panel Git project.
- Endpoint `git-commit`, `git-push`, `git-repair` menolak (`400 git_error`) untuk scope ini, dan
  tombolnya tidak dirender (satu sumber keputusan: `usesProjectGit` di
  `web/src/lib/api-collection-flow.ts`).
- `git-status` membaca status repo project lalu memfilter file ke prefix folder collection.
- Migrasi `git → local` scope `workspace` **tidak** menghapus folder repo project (dilaporkan
  sebagai `preservedPath`). Penghapusan hanya terjadi saat collection dihapus, dengan guard:
  folder di dalam workspace, bukan workspace itu sendiri, dan berisi `api-collection.json`.
- File `.gitignore` (`*.local.json`) hidup di dalam folder collection, jadi `.gitignore` root repo
  project tidak disentuh.
