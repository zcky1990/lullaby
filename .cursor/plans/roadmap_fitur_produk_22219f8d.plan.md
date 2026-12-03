---
name: Roadmap fitur produk
overview: Roadmap prioritas fitur produk baru untuk Lullaby, diurutkan berdasarkan fondasi yang sudah ada di kode (tabel events, Git CLI, backup, workflow runner, integrasi GitHub), plus pembaruan backlog di docs/improvements.md.
todos:
  - id: w1-timeline
    content: "Gelombang 1: Timeline aktivitas dari tabel events"
    status: pending
  - id: w1-sleep
    content: "Gelombang 1: Sleep report harian (UI + notifikasi via cron)"
    status: pending
  - id: w1-backup
    content: "Gelombang 1: Backup terjadwal (workflow action backup + rotasi)"
    status: pending
  - id: w2-pr
    content: "Gelombang 2: Alur PR (github.ts create PR + tombol di GitTab/Review)"
    status: pending
  - id: w2-auto
    content: "Gelombang 2: Automation penuh (pindah tiket otomatis setelah Build/Review)"
    status: pending
  - id: w3-linear
    content: "Gelombang 3: Provider tiket Linear"
    status: pending
  - id: w3-templates
    content: "Gelombang 3: Template project"
    status: pending
  - id: w3-epic
    content: "Gelombang 3: PRD ke epic breakdown + dependency graph"
    status: pending
  - id: w3-release
    content: "Gelombang 3: Release checklist agent"
    status: pending
  - id: docs-backlog
    content: Perbarui docs/improvements.md agar sesuai kondisi kode
    status: pending
isProject: false
---

# Roadmap fitur produk Lullaby

Roadmap ini disusun dari kondisi kode sekarang, bukan dari `docs/improvements.md` §10 apa adanya (bagian itu sebagian sudah basi). Effort: S kurang dari setengah hari, M 1-2 hari, L lebih dari 2 hari.

## Fondasi yang sudah ada

- Tabel `events` dan helper insert/list di [src/db/db.ts](src/db/db.ts), tetapi belum ada UI feed.
- Git CLI sudah lengkap: commit, push, branch, merge ([src/integrations/git.ts](src/integrations/git.ts)).
- [src/integrations/github.ts](src/integrations/github.ts) baru berisi `testGithub`, belum ada API pull request.
- Backup/restore sudah lengkap ([src/server/routes/backup.ts](src/server/routes/backup.ts)), tetapi belum terjadwal.
- Workflow runner hanya mendukung action `chat.completion` / `agent` / `router.route` / `notification` ([src/server/workflow/parse.ts](src/server/workflow/parse.ts)), jadi action baru perlu ditambahkan di sini.
- Normalisasi status tiket sudah terpusat di [src/tickets/status.ts](src/tickets/status.ts).

## Gelombang 1: quick wins (memakai data yang sudah ada)

- **Timeline aktivitas** (S-M): tab baru yang membaca `events` (sync tiket, run workflow, tulis file dari chat, notifikasi), dengan filter per tipe dan tautan ke tab terkait. Perlu memastikan setiap domain benar-benar mencatat event.
- **Sleep report / ringkasan harian** (S): agregasi `events` + `workflow_runs` + `chat_runs` per hari (tiket selesai, file berubah, workflow gagal). Bisa dibuka di UI dan dikirim lewat channel notifikasi. Dijadwalkan lewat cron yang sudah ada.
- **Backup terjadwal + rotasi** (S-M): action workflow `backup` (memakai `buildGlobalBackup`), simpan N file terakhir, lalu tampilkan ukuran dan tanggal backup terakhir di `BackupSettings`.

## Gelombang 2: alur kerja developer

- **Alur PR** (M): perluas `github.ts` dengan create PR, status checks, dan link. Lalu tambah tombol "Buat PR" di `GitTab` dan setelah Review chat Build, dengan alur branch, commit, push, buka PR. Judul/body PR bisa di-generate LLM dari diff, dan link PR disimpan ke tiket terkait.
- **Automation penuh** (M): melanjutkan `auto_build_on_in_progress`. Setelah Build sukses dan Review diterima, tiket otomatis pindah ke Test/Done, opsional langsung membuat PR. Semuanya di-toggle di Global Settings → Automation.

## Gelombang 3: perluasan integrasi dan perencanaan

- **Provider tiket Linear** (M): klien GraphQL di `src/integrations/linear.ts`, schema Zod di `src/config/schema.ts`, digabung ke `GET /tickets` dan sync manual, mengikuti pola ClickUp.
- **Template project** (M): project baru dibuat dari template berisi workspace, integrasi, workflow starter, skills, dan role.
- **PRD ke epic breakdown** (L): kolom `parent_id` / `depends_on` di `local_tickets`, ditambah tool `create_ticket` hierarkis dari Doc Studio dan tampilan grafik dependensi (React Flow sudah dipakai di Workflow).
- **Release checklist agent** (M): workflow builtin untuk changelog dari git log, version bump, tag, dan notifikasi channel.

## Urutan yang disarankan

```mermaid
flowchart LR
  timeline[TimelineAktivitas] --> sleep[SleepReport]
  backup[BackupTerjadwal]
  pr[AlurPR] --> auto[AutomationPenuh]
  pr --> release[ReleaseChecklist]
  linear[ProviderLinear]
  templates[TemplateProject]
  epic[PRDkeEpic]
```

Timeline dikerjakan sebelum Sleep report karena keduanya memakai data yang sama. Alur PR dikerjakan sebelum Automation penuh dan Release checklist karena keduanya bergantung pada create PR.

## Housekeeping backlog

Perbarui [docs/improvements.md](docs/improvements.md): tandai item yang sudah selesai sebagai Selesai (PERF-1, PERF-2, PERF-5, PERF-6, REL-1, CI-1, DX-1), perbarui baseline ukuran (aset sekarang 7,2 MB), lalu ganti §10 dengan roadmap ini.
