---
name: Roadmap fitur produk
overview: Roadmap prioritas fitur produk Lullaby yang telah disinkronkan dengan kondisi kode aktual (6 item selesai penuh, 3 item sebagian, 1 item housekeeping tersisa) beserta checklist eksekusi.
todos:
  - id: w1-timeline
    content: "Gelombang 1: Timeline aktivitas — tambah tautan klik baris event ke tab terkait"
    status: in_progress
  - id: w1-sleep
    content: "Gelombang 1: Sleep report harian — tambah agregasi chat_runs/file berubah + kirim notifikasi via cron"
    status: in_progress
  - id: w1-backup
    content: "Gelombang 1: Backup terjadwal — tambah workflow action backup + info backup terakhir di BackupSettings"
    status: in_progress
  - id: w2-pr
    content: "Gelombang 2: Alur PR (github.ts create PR + tombol di GitTab/Review)"
    status: completed
  - id: w2-auto
    content: "Gelombang 2: Automation penuh (pindah tiket otomatis setelah Build/Review)"
    status: completed
  - id: w3-linear
    content: "Gelombang 3: Provider tiket Linear"
    status: completed
  - id: w3-templates
    content: "Gelombang 3: Template project"
    status: completed
  - id: w3-epic
    content: "Gelombang 3: PRD ke epic breakdown + dependency graph"
    status: completed
  - id: w3-release
    content: "Gelombang 3: Release checklist agent"
    status: completed
  - id: docs-backlog
    content: "Perbarui docs/improvements.md & docs/plan/roadmap-fitur-produk.md agar sesuai kondisi kode"
    status: pending
isProject: false
---

# Roadmap fitur produk Lullaby

Disinkronkan dengan kondisi kode aktual (audit 22 Desember 2026). Effort: **S** < setengah hari, **M** 1–2 hari, **L** > 2 hari.

## Ringkasan status

- **Selesai penuh (6/10):** `w2-pr`, `w2-auto`, `w3-linear`, `w3-templates`, `w3-epic`, `w3-release`
- **Sebagian (3/10):** `w1-timeline`, `w1-sleep`, `w1-backup`
- **Belum dikerjakan (1/10):** `docs-backlog`

---

## Checklist Gelombang 1 — quick wins

### `w1-timeline` · Timeline aktivitas (S–M)
- [x] Query & normalisasi timeline dari tabel `events` (`src/server/reports/timeline.ts`)
- [x] Endpoint `GET /api/reports/timeline` dengan filter `type`, `project`, `since`, `limit`, `noise` (`src/server/routes/reports.ts`)
- [x] UI tab **Aktivitas** + filter tipe (`all`, `ticket`, `workflow`, `backup`, `chat`) di `web/src/components/ReportsDialog.tsx`
- [ ] Tambah **tautan klik per baris event** di `ActivityPanel` (`ReportsDialog.tsx`) agar membuka tab/panel terkait (tiket, workflow, git, chat)
- [ ] Audit bahwa seluruh domain penting (sync tiket, run workflow, tulis file chat, notifikasi) konsisten mencatat event + `projectId`

### `w1-sleep` · Sleep report / ringkasan harian (S)
- [x] Agregasi harian `events`, `local_tickets` (selesai & diperbarui), dan `workflow_runs` (`src/server/reports/daily.ts`, `GET /api/reports/daily`)
- [x] UI tab **Ringkasan harian** dengan pemilih tanggal, kartu total, breakdown per project, dan sorotan (`web/src/components/ReportsDialog.tsx`)
- [ ] Tambah agregasi **`chat_runs` & jumlah file berubah** per hari ke `buildDailyReport` dan UI
- [ ] Tambah aksi kirim ringkasan harian ke **channel notifikasi** (Global Settings → Notifications)
- [ ] Tambah penjadwalan otomatis via **cron** (atau workflow starter cron) untuk pengiriman harian

### `w1-backup` · Backup terjadwal + rotasi (S–M)
- [x] Helper rotasi file backup (`src/server/backup-rotation.ts`)
- [x] Endpoint `GET /api/backup/files` & `POST /api/backup/global/rotate` (`src/server/routes/backup.ts`)
- [x] UI daftar file backup + tombol **Backup + rotasi** manual di tab **Backup** `ReportsDialog.tsx`
- [ ] Tambah step workflow **`action: backup`** di `src/server/workflow/parse.ts` dan `src/server/workflow/runner.ts` (memakai `buildGlobalBackup` + rotasi agar bisa dijadwalkan cron)
- [ ] Tampilkan **ukuran & tanggal backup terakhir** (plus tombol rotasi / link riwayat) di `web/src/components/BackupSettings.tsx`

---

## Checklist Gelombang 2 — alur kerja developer

### `w2-pr` · Alur PR (M) — ✅ Selesai
- [x] Perluas `src/integrations/github.ts` (`createPullRequest`, `getPullRequest` + `check-runs`, `listPullRequests`) — bahkan sudah diperluas ke `CodeHostIntegration` (GitHub / GitLab / Bitbucket) & PR Inbox
- [x] Route `POST/GET /api/projects/:id/github/pull-request` dengan generate judul/body LLM dari `git diff` dan penyimpanan URL PR ke deskripsi tiket lokal (`src/server/routes/github-pr.ts`)
- [x] Tombol **Buat PR** (`web/src/components/git/GitPrButton.tsx`) dipasang di `GitTab.tsx` dan `ReviewTab.tsx`

### `w2-auto` · Automation penuh (M) — ✅ Selesai
- [x] Matriks keputusan transisi status (`decideAutoTransition` di `src/tickets/status.ts`)
- [x] Eksekutor otomatis pindah tiket `In Progress → Test / Done` + opsional buat PR setelah Build sukses & Review diterima (`src/server/automation.ts`, hook di `agent.ts` & `review.ts`)
- [x] Toggle di Global Settings → Automation (`web/src/components/AutomationSettings.tsx`)

---

## Checklist Gelombang 3 — integrasi & perencanaan

### `w3-linear` · Provider tiket Linear (M) — ✅ Selesai
- [x] Klien GraphQL `src/integrations/linear.ts` (`testLinear`, `listTickets`, `getTicket`, `createLinearIssue`, `updateLinearIssueState`)
- [x] Schema `LinearConfig` di `src/config/schema.ts` dan health-check di `src/integrations/index.ts`
- [x] Digabung ke `GET /tickets`, sync manual, transition, automation, dan chat tools (`src/server/router.ts`, `src/server/chat/ticket-tools.ts`, `src/server/automation.ts`)

### `w3-templates` · Template project (M) — ✅ Selesai
- [x] Engine & route template (`GET /api/templates`, `POST /api/projects/from-template`, rollback kompensasi) di `src/server/templates.ts`
- [x] Starter template bawaan di `templates/starter/` (`template.json`, `workspace/`, `workflows/`, `skills/`, `roles.json`)
- [x] UI dialog buat project dari template (`ProjectTemplateDialog.tsx` di `WorkspacePanel.tsx`)

### `w3-epic` · PRD ke epic breakdown + dependency graph (L) — ✅ Selesai
- [x] Kolom `parent_id` & `depends_on` di tabel `local_tickets` (`src/db/db.ts`)
- [x] Breakdown LLM + validasi hierarki & siklus (`src/tickets/breakdown.ts`, `src/tickets/graph.ts`, `src/server/routes/ticket-graph.ts`)
- [x] Tool `create_ticket` mendukung `parentKey` & `dependsOn` (`src/server/chat/tools.ts`) + tombol breakdown langsung di `web/src/components/docstudio/DocStudioPanel.tsx`
- [x] Grafik dependensi React Flow (`web/src/components/tickets/TicketDependencyGraph.tsx` di `TicketKanbanBoard.tsx`)

### `w3-release` · Release checklist agent (M) — ✅ Selesai
- [x] Helper CLI rilis (`src/server/workflow/release.ts`: changelog dari git log, version bump, commit + tag, link PR)
- [x] Workflow `.workflows/release-checklist.yaml` dengan dry-run default + step `action: notification`
- [x] Dokumentasi fitur (`docs/features/release-checklist.md`)

---

## Checklist Housekeeping backlog (`docs-backlog`)

- [ ] Tandai item yang sudah selesai sebagai **Selesai** di `docs/improvements.md` (`PERF-1`, `PERF-2`, `PERF-5`, `PERF-6`, `REL-1`, `CI-1`, `DX-1`)
- [ ] Perbarui baseline ukuran di `docs/improvements.md` (`src/ui/assets.generated.ts` saat ini **7,3 MB**, turun dari 24,0 MB)
- [ ] Ganti §10 `docs/improvements.md` agar merujuk ke `docs/plan/roadmap-fitur-produk.md` dan `docs/plan/roadmap-fitur-v2.md`
- [ ] Sinkronkan status `PROD-4` … `PROD-8` di `docs/plan/roadmap-fitur-produk.md` (yang masih tertulis `⬜ Backlog` padahal sudah selesai)

---

## Urutan penutupan yang disarankan

```mermaid
flowchart LR
  t1["w1-timeline (tautan tab)"] --> t2["w1-sleep (chat_runs + cron notify)"]
  t3["w1-backup (action: backup + BackupSettings)"]
  t4["docs-backlog (sinkronisasi docs)"]
  t2 --> t4
  t3 --> t4
```

## Referensi

- Roadmap v1 di repo: `docs/plan/roadmap-fitur-produk.md`
- Usulan & roadmap lanjutan v2 (`NEXT-1` … `NEXT-21`): `docs/plan/roadmap-fitur-v2.md`
- Backlog teknis: `docs/improvements.md`
