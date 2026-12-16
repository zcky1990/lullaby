# Roadmap fitur produk Lullaby

Disusun dari kondisi kode sekarang, bukan dari `docs/improvements.md` §10 apa adanya (bagian itu
sebagian sudah basi). Effort: **S** < setengah hari, **M** 1–2 hari, **L** > 2 hari.

Tiket: EPIC `PROD-00` + `PROD-1` … `PROD-9` (local backlog).

## Fondasi yang sudah ada

- Tabel `events` + helper `appendEvent` / `recentEvents` / `pruneEvents` di `src/db/db.ts`, dibungkus
  `record()` (`src/server/http.ts`) yang juga mem-publish SSE. Retention 1000 baris.
- Git CLI lengkap: commit, push, branch, merge (`src/integrations/git.ts`).
- `src/integrations/github.ts` baru berisi `testGithub` — belum ada API pull request.
- Backup/restore lengkap (`src/server/backup.ts` + `src/server/routes/backup.ts`), belum terjadwal.
- Workflow runner mendukung `shell` / `chat.completion` / `agent` / `router.route` / `notification`
  (`src/server/workflow/parse.ts` → `runner.ts`).
- Normalisasi status tiket terpusat di `src/tickets/status.ts`.

## Gelombang 1 — quick wins (memakai data yang sudah ada)

| ID | Fitur | Effort | Status |
| --- | --- | --- | --- |
| PROD-1 | **Timeline aktivitas** dari tabel `events`, filter tipe, tautan ke tab terkait | S–M | ✅ Selesai — `GET /api/reports/timeline` + tab Aktivitas |
| PROD-2 | **Sleep report harian** (event, tiket selesai, workflow gagal) | S | ✅ Selesai — `GET /api/reports/daily` + tab Ringkasan harian |
| PROD-3 | **Backup terjadwal + rotasi** | S–M | 🟡 Sebagian — rotasi + UI selesai; `action: backup` (cron) pending |

Implementasi Gelombang 1: [`../features/reports.md`](../features/reports.md).

## Gelombang 2 — alur kerja developer

| ID | Fitur | Effort | Status |
| --- | --- | --- | --- |
| PROD-4 | **Alur PR**: `createPullRequest` di `github.ts`, tombol "Buat PR" di GitTab + setelah Review, judul/body dari diff, `pr_url` disimpan ke tiket | M | ⬜ Backlog |
| PROD-5 | **Automation penuh**: setelah Build sukses + Review diterima → tiket pindah `Test`/`Done`, opsional buka PR. Toggle di Global Settings → Automation | M | ⬜ Backlog |

## Gelombang 3 — integrasi & perencanaan

| ID | Fitur | Effort | Status |
| --- | --- | --- | --- |
| PROD-6 | **Provider tiket Linear** (GraphQL) digabung ke `GET /tickets` + sync | M | ⬜ Backlog |
| PROD-7 | **Template project** (workspace + integrasi + workflow + skills + role) | M | ⬜ Backlog |
| PROD-8 | **PRD → epic breakdown** (`parent_id`/`depends_on` + grafik dependensi React Flow) | L | ⬜ Backlog |
| PROD-9 | **Release checklist agent** (changelog dari git log, version bump, tag, notifikasi) | M | ✅ Selesai — `.workflows/release-checklist.yaml` + `src/server/workflow/release.ts` (docs/features/release-checklist.md) |

## Urutan yang disarankan

```mermaid
flowchart LR
  timeline[PROD-1 Timeline] --> sleep[PROD-2 Sleep report]
  backup[PROD-3 Backup terjadwal]
  pr[PROD-4 Alur PR] --> auto[PROD-5 Automation]
  pr --> release[PROD-9 Release checklist]
  linear[PROD-6 Linear]
  templates[PROD-7 Template]
  epic[PROD-8 PRD ke epic]
```

Timeline dikerjakan sebelum sleep report karena keduanya memakai data yang sama. Alur PR dikerjakan
sebelum automation penuh karena automation bergantung pada `createPullRequest`.

## Housekeeping backlog

`docs/improvements.md`: item yang sudah selesai ditandai **Selesai** (PERF-1, PERF-2, PERF-5, PERF-6,
REL-1, CI-1, DX-1), baseline ukuran aset diperbarui, dan §10 diganti dokumen roadmap ini.

Catatan: penggantian §10 membutuhkan penulisan ulang `docs/improvements.md` (31 KB) — lihat tiket
`PROD-00` untuk status terakhir.
