# Usulan & Roadmap Fitur Lanjutan Lullaby (v2)

Dokumen ini merangkum ide fitur yang bisa ditambahkan ke **Lullaby** berdasarkan audit kondisi kode
aktual per **Desember 2026**. Semua fitur pada roadmap sebelumnya
([`roadmap-fitur-produk.md`](roadmap-fitur-produk.md), Gelombang 1–3: `PROD-1` … `PROD-9`) praktis
sudah terimplementasi — termasuk Timeline & Sleep Report, Alur PR GitHub, Automation penuh,
integrasi Linear, Project Templates, PRD → Epic breakdown + graf dependensi, dan Release Checklist
Agent (hanya `action: backup` pada `PROD-3` yang masih tersisa).

Skala yang dipakai:

| Label      | Arti                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------- |
| **Dampak** | `Tinggi` = terasa langsung di alur kerja harian · `Sedang` = memperluas cakupan/kenyamanan · `Rendah` = polish |
| **Effort** | `S` < ½ hari · `M` 1–2 hari · `L` > 2 hari                                                                     |

---

## Ringkasan prioritas

| ID        | Fitur                                                                                  | Pilar      | Dampak | Effort |
| --------- | -------------------------------------------------------------------------------------- | ---------- | ------ | ------ |
| `NEXT-1`  | Tool Agent: Search (`grep`/`find`), Patch-Edit (`edit_file`), & Git Read               | AI Agent   | Tinggi | M      |
| `NEXT-2`  | Project Rules & Memory otomatis (`AGENTS.md` / `.lullaby/rules.md`)                    | AI Agent   | Tinggi | S–M    |
| `NEXT-3`  | `@` Context Mention di Chat Composer (`@file`, `@doc`, `@ticket`, `@problems`, `@git`) | AI Agent   | Tinggi | M      |
| `NEXT-4`  | Token Usage, Estimasi Biaya, & Auto-Compaction Sesi Panjang                            | AI Agent   | Tinggi | M      |
| `NEXT-5`  | Inline AI Edit (`Cmd/Ctrl+K`) & Quick Fix dari panel Problems                          | AI Agent   | Tinggi | M      |
| `NEXT-6`  | Parallel Build di Git Worktree Terisolasi (_Dream Mode_)                               | AI Agent   | Tinggi | L      |
| `NEXT-7`  | PR Inbox, Review Komentar, Merge PR, & Auto-Fix CI                                     | Git & PR   | Tinggi | M–L    |
| `NEXT-8`  | Dukungan GitLab Merge Request & Bitbucket PR                                           | Git & PR   | Sedang | M      |
| `NEXT-9`  | Git Conflict Resolver, Inline Blame, Stage per Baris, & Branch Graph                   | Git & PR   | Sedang | M–L    |
| `NEXT-10` | Step Workflow Baru: `backup`, `http`, `approval` (HITL), & Sub-Workflow                | Workflow   | Tinggi | M      |
| `NEXT-11` | Incoming Webhook Trigger & Galeri Template Workflow                                    | Workflow   | Sedang | M      |
| `NEXT-12` | Pengiriman Terjadwal Sleep Report ke Channel Notifikasi + Filter per Project           | Workflow   | Sedang | S      |
| `NEXT-13` | Command Palette (`Cmd/Ctrl+Shift+P`) & Keybinding Editor                               | IDE & DX   | Tinggi | M      |
| `NEXT-14` | Test Explorer + Satu Klik _"Fix Failed Test with AI"_                                  | IDE & DX   | Tinggi | M–L    |
| `NEXT-15` | Run Configurations & Local Dev Server / Port Manager                                   | IDE & DX   | Sedang | M      |
| `NEXT-16` | Database Explorer Ringan (SQLite / PostgreSQL / MySQL)                                 | IDE & DX   | Sedang | L      |
| `NEXT-17` | Evolusi Menu API: Import OpenAPI/Bruno, Riwayat Request, Form-Data, & Test Assertion   | API & Docs | Tinggi | M–L    |
| `NEXT-18` | Evolusi Doc Studio: Streaming Interview, Akses Konteks Repo, & Direct-to-Epic          | API & Docs | Sedang | S–M    |
| `NEXT-19` | Notifikasi OS Native & Kontrol Daemon di UI (Login Item + Status/Restart)              | Desktop    | Sedang | S–M    |
| `NEXT-20` | Pencarian Global Lintas Entitas (File, Dokumen, Tiket, Chat, API, Workflow)            | Desktop    | Sedang | M      |
| `NEXT-21` | Auto-Update Binary Desktop & Rilis Multi-Platform Otomatis                             | Desktop    | Sedang | M      |

---

## Pilar 1 — Kemampuan Inti AI Agent & Chat

Fondasi chat agent Lullaby sudah sangat kuat (Plan/Build, Review per hunk, sub-agent `spawn_agent`,
MCP progressive, skills, background daemon + crash resume). Celah terbesar saat ini berada pada
efisiensi tool, kualitas konteks, dan kemampuan paralelisasi.

### NEXT-1 — Tool Agent: Search, Patch-Edit, & Git Read

- **Kondisi kode saat ini**: `src/server/chat/tools.ts` baru menyediakan 3 tool file: `list_files`,
  `read_file`, dan `write_file` (menulis ulang seluruh isi file). Belum ada tool pencarian teks/file
  (padahal `src/fs/workspace.ts` sudah punya indeks file dan pencarian regex), belum ada edit
  parsial (`edit_file`), belum ada `delete_file`, dan belum ada tool baca Git (`git_status`,
  `git_diff`, `git_log`).
- **Yang ditambahkan**:
  - `find_files(glob)` dan `search_files(query, regex?, path?)` berbasis helper
    `src/fs/workspace.ts`.
  - `edit_file(path, old_string, new_string)` (patch parsial) yang tetap masuk alur `ReviewTab`.
  - `delete_file(path)` dengan review/konfirmasi yang sama.
  - `git_status`, `git_diff`, `git_log` (read-only, aman di mode Plan maupun Build).
- **Dampak**: Menghemat token secara drastis, mencegah kerusakan tidak sengaja pada file besar, dan
  mempercepat investigasi kode oleh agent.

### NEXT-2 — Project Rules & Memory Otomatis

- **Kondisi kode saat ini**: `src/server/chat/agent.ts` menyuntikkan prompt global, persona Role,
  dan daftar Skills, tetapi belum membaca file konvensi proyek di workspace secara otomatis dan
  belum punya penyimpanan memori proyek lintas sesi.
- **Yang ditambahkan**:
  - Auto-load `AGENTS.md`, `CLAUDE.md`, atau `.lullaby/rules/*.md` dari `workspace_path` ke system
    prompt (dengan batas ukuran aman dan toggle di Project Settings).
  - Tabel `project_memories` (atau file `.lullaby/memory.md`) untuk menyimpan fakta/preferensi
    proyek yang berulang (mis. arsitektur, perintah test, aturan gaya) plus UI kelola memori di
    Project Settings.
- **Dampak**: Jawaban agent konsisten dengan aturan repo sejak pesan pertama di setiap sesi baru.

### NEXT-3 — `@` Context Mention di Chat Composer

- **Kondisi kode saat ini**: `web/src/components/SkillMentionMenu.tsx` baru menangani slash command
  `/skill-name`. Menyertakan file, dokumen, atau tiket masih butuh drag-and-drop atau tombol
  lampiran.
- **Yang ditambahkan**:
  - Popover autocomplete saat user mengetik `@` di composer: `@file` (fuzzy dari indeks workspace),
    `@doc` (dokumen lokal/remote), `@ticket` (tiket lokal/remote), `@git` (diff/branch aktif),
    `@problems` (diagnostics error/warning dari `lib/problems.ts`), dan `@api` (request dari Menu
    API).
  - Badge chip ringkas di composer (seragam dengan pola `chat-compact-paste.md`) yang di-resolve
    backend saat pesan dikirim.
- **Dampak**: Mengumpulkan konteks lintas fitur ke dalam satu prompt jadi secepat mengetik.

### NEXT-4 — Token Usage, Estimasi Biaya, & Auto-Compaction

- **Kondisi kode saat ini**: `src/server/chat/llm.ts` belum membaca/menyimpan objek `usage`
  (prompt/completion/cached tokens) dari respons API OpenAI-compatible maupun Anthropic. Sesi chat
  panjang mengirim riwayat terus membesar tanpa peringatan batas konteks.
- **Yang ditambahkan**:
  - Simpan `input_tokens`, `output_tokens`, dan estimasi biaya (mengacu metadata harga dari katalog
    OpenRouter / models.dev yang sudah ada di `src/llm/catalog.ts`) per pesan/sesi di SQLite.
  - Indikator keterisian context window (mis. `42% · 54k / 128k`) di header/footer `ChatSidebar` dan
    ringkasan pemakaian di `ReportsDialog`.
  - Tombol **Compact session** manual + opsi _auto-compact_ saat konteks melewati ambang (mis. 80%)
    dengan merangkum turn lama menjadi ringkasan terstruktur.
- **Dampak**: Menghindari kegagalan `context_length_exceeded` dan memberi kontrol biaya LLM.

### NEXT-5 — Inline AI Edit (`Cmd/Ctrl+K`) & Quick Fix Problems

- **Kondisi kode saat ini**: Interaksi AI di editor Monaco saat ini satu arah lewat `Cmd/Ctrl+L` ke
  `ChatSidebar`. Panel `ProblemsTab` (`VSX-2`) sudah menampilkan error/warning dari LSP dan Monaco,
  tetapi belum memiliki aksi perbaikan berbantuan AI.
- **Yang ditambahkan**:
  - Widget prompt inline (`Cmd/Ctrl+K`) pada seleksi atau kursor aktif di `MonacoViewer`,
    menampilkan diff sementara (Accept / Reject / Follow-up) tanpa meninggalkan editor.
  - Tombol **"Perbaiki dengan AI"** per item (atau per file) di `ProblemsTab` yang mengirim kode
    sekitar baris error + pesan diagnostic ke agent.
- **Dampak**: Iterasi edit kecil dan pembersihan error TypeScript/LSP jauh lebih cepat.

### NEXT-6 — Parallel Build di Git Worktree Terisolasi (_Dream Mode_)

- **Kondisi kode saat ini**: `src/integrations/git-worktree.ts` sudah tersedia dan dipakai Menu API,
  sementara daemon background (`BG-5` … `BG-8`) sudah mendukung run chat berjalan tanpa window.
  Namun chat Build tetap menulis langsung ke working tree utama, sehingga dua tiket tidak bisa
  dikerjakan paralel tanpa saling menimpa.
- **Yang ditambahkan**:
  - Opsi _"Run in isolated worktree"_ pada sesi Build dan pada Automation To Do → In Progress: buat
    branch & worktree sementara di `{appDataDir}/agent-worktrees/<projectId>/<runId>`.
  - Beberapa agent bisa mengerjakan tiket berbeda secara bersamaan di background tanpa mengganggu
    branch yang sedang dibuka user.
  - Di tab Review / panel Sessions, user dapat membandingkan diff worktree, merge/cherry-pick ke
    branch lokal, langsung **Buat PR**, atau membuang worktree.
- **Dampak**: Fitur pembeda utama yang paling selaras dengan visi _"Let Developers Dream, We'll
  Handle the Work."_

---

## Pilar 2 — Siklus PR, Code Review, & Integrasi Git Lanjutan

### NEXT-7 — PR Inbox, Review Komentar, Merge PR, & Auto-Fix CI

- **Kondisi kode saat ini**: `src/integrations/github.ts` sudah memiliki `createPullRequest`,
  `getPullRequest` (termasuk status `check-runs`), dan `listPullRequests`, tetapi belum ada tab/pane
  daftar PR terbuka, baca/balas komentar review, merge PR, atau baca log check-run yang gagal.
- **Yang ditambahkan**:
  - Sub-tab **Pull Requests** di `GitTab` (daftar PR terbuka, status CI `passed/failed/pending`,
    status `mergeable`, tombol Merge/Squash/Rebase, dan checkout branch PR).
  - Viewer komentar review & inline diff thread, plus aksi **"Tangani komentar dengan AI"** dan
    **"Analisis & perbaiki CI gagal"** (membaca detail check-run yang gagal lalu menjalankan Build).
- **Dampak**: Menutup siklus lengkap PR tanpa harus berpindah ke browser GitHub.

### NEXT-8 — Dukungan GitLab Merge Request & Bitbucket PR

- **Kondisi kode saat ini**: Integrasi code hosting baru mendukung GitHub
  (`src/integrations/github.ts`).
- **Yang ditambahkan**:
  - Abstraksi bersama `CodeHostIntegration` dengan implementasi `src/integrations/gitlab.ts` (cloud
    dan self-hosted) dan `src/integrations/bitbucket.ts`.
  - Mendukung alur yang sama: Buat MR/PR, status pipeline/checks, tautan MR ke tiket, dan hook
    Automation (`autoOpenPrAfterReview`).
- **Dampak**: Membuka pemakaian Lullaby untuk tim enterprise yang menggunakan GitLab atau Bitbucket.

### NEXT-9 — Git Conflict Resolver, Inline Blame, Stage per Baris, & Branch Graph

- **Kondisi kode saat ini**: Tercatat sebagai gap di
  [`../features/editor-vscode-parity.md`](../features/editor-vscode-parity.md) §6. `GitTab` sudah
  memakai Monaco side-by-side diff dan gutter (`VSX-8`), namun operasi git lanjutan belum tersedia
  di UI.
- **Yang ditambahkan**:
  - Deteksi file konflik (`<<<<<<<` / `=======` / `>>>>>>>`) dengan tombol _Accept Current_, _Accept
    Incoming_, _Accept Both_, serta _"Selesaikan konflik dengan AI"_.
  - Dekorasi _inline git blame_ (opsional, toggle di editor settings) untuk melihat commit & penulis
    baris aktif.
  - Stage/unstage per baris (melengkapi partial staging per hunk di `src/server/git-patch.ts`).
  - Visualisasi graf branch (SVG/canvas ringan) pada sub-tab History.
- **Dampak**: Mengurangi kebutuhan membuka klien Git terpisah saat merge/rebase besar.

---

## Pilar 3 — Workflow & Otomasi Lanjutan

### NEXT-10 — Step Workflow Baru: `backup`, `http`, `approval` (HITL), & Sub-Workflow

- **Kondisi kode saat ini**: `src/server/workflow/types.ts` mendukung 5 jenis step: `shell`, `llm`,
  `agent`, `router`, dan `notify`. `PROD-3` (`action: backup` terjadwal) belum selesai.
- **Yang ditambahkan**:
  - `action: backup`: memanggil `buildGlobalBackup` + rotasi (`src/server/backup-rotation.ts`) agar
    backup bisa dijadwalkan lewat cron (menuntaskan `PROD-3`).
  - `action: http`: request HTTP langsung dari step workflow (berbagi guard SSRF dan environment
    Menu API) tanpa bergantung pada `curl` di shell.
  - `action: approval` (_Human-in-the-Loop_): menjeda run di status `waiting_approval`, mengirim
    notifikasi ke channel + menampilkan tombol **Approve / Reject** di UI dan popover tray sebelum
    step berikutnya berjalan (ideal untuk gate deploy/rilis).
  - `action: workflow` (sub-workflow): memanggil workflow YAML lain dengan parameter agar pipeline
    besar modular dan bisa dipakai ulang.
- **Dampak**: Mengangkat engine workflow Lullaby dari otomasi lokal menjadi orkestrator SDLC yang
  aman untuk proses produksi.

### NEXT-11 — Incoming Webhook Trigger & Galeri Template Workflow

- **Kondisi kode saat ini**: Workflow dipicu secara manual, lewat `schedule.cron`, atau event
  internal `on`. Membuat workflow baru masih menulis YAML manual dari template kosong.
- **Yang ditambahkan**:
  - Trigger webhook terautentikasi (`POST /api/hooks/workflows/:projectId/:slug` dengan secret token
    per workflow) untuk integrasi dengan git hook, script lokal, atau tunnel eksternal.
  - Galeri template bawaan saat klik **Workflow baru**: _PR Quality Gate_, _Nightly Bug Triage_,
    _Auto Backup + Notify_, _Docs-to-Tickets Sync_, dan _Dependency Audit_.
- **Dampak**: Mempermudah pengguna baru memanfaatkan Workflow dalam hitungan detik.

### NEXT-12 — Pengiriman Terjadwal Sleep Report & Filter Timeline per Project

- **Kondisi kode saat ini**: Tercatat di [`../features/reports.md`](../features/reports.md) §Belum —
  ringkasan harian (_sleep report_) hanya bisa dilihat manual di `ReportsDialog` dan timeline masih
  global.
- **Yang ditambahkan**:
  - Toggle jadwal pengiriman ringkasan harian (jam + channel tujuan dari Global Settings →
    Notifications) yang memanfaatkan `buildDailyReport()`.
  - Filter `project` pada tab Aktivitas di `ReportsDialog` (API `GET /api/reports/timeline?project=`
    sudah mendukungnya) + tautan klik baris event untuk langsung membuka tab tiket/workflow terkait.
- **Dampak**: Quick win dengan effort kecil yang membuat laporan harian benar-benar pasif dan
  berguna setiap pagi.

---

## Pilar 4 — Pengalaman IDE, Testing, & Produktivitas Harian

### NEXT-13 — Command Palette (`Cmd/Ctrl+Shift+P`) & Keybinding Editor

- **Kondisi kode saat ini**: Aplikasi baru memiliki `QuickOpen` (`Cmd/Ctrl+P`) khusus file, dan
  seluruh shortcut keyboard masih hard-coded (gap P1 di `editor-vscode-parity.md`).
- **Yang ditambahkan**:
  - `CommandPalette` (`Cmd/Ctrl+Shift+P`) berisi registry aksi global: pindah project, buka menu,
    jalankan workflow, mulai chat dengan role/skill tertentu, toggle Focus Mode, format dokumen,
    sync tiket/dokumen, buka Reports, dsb.
  - Registry keybinding terpusat + halaman **Global Settings → Keybindings** agar user bisa mengubah
    pintasan dan mendeteksi konflik shortcut.
- **Dampak**: Meningkatkan kecepatan navigasi power user secara menyeluruh.

### NEXT-14 — Test Explorer + _"Fix Failed Test with AI"_

- **Kondisi kode saat ini**: Belum ada runner test terintegrasi (gap §7 di
  `editor-vscode-parity.md`); user harus menjalankan perintah test manual di terminal.
- **Yang ditambahkan**:
  - Auto-deteksi runner workspace (`deno.json` → `deno test`, `package.json` → `vitest`/`jest`,
    `pytest`, `go test`, `cargo test`).
  - Panel/tab **Tests** untuk menjalankan semua test, per file, atau test gagal saja, menampilkan
    status pass/fail + durasi + ringkasan error terstruktur.
  - Tombol satu klik **"Fix with AI"** pada test gagal untuk membuka Chat Build dengan konteks file
    test, file sumber, dan pesan kegagalan.
- **Dampak**: Menutup loop _implement → verify → fix_ di dalam satu tempat.

### NEXT-15 — Run Configurations & Local Dev Server / Port Manager

- **Kondisi kode saat ini**: Belum ada konfigurasi task (`tasks.json`) maupun visibilitas proses dev
  server yang berjalan di terminal proyek.
- **Yang ditambahkan**:
  - Baca otomatis task dari `deno.json` (`tasks`), `package.json` (`scripts`), `Makefile`, atau
    `.lullaby/tasks.json` lalu tampilkan di dropdown toolbar / Command Palette.
  - Deteksi port lokal aktif yang diluncurkan dari terminal/task (mis. `http://localhost:5173`)
    dengan tombol **Stop / Restart** dan **Buka di Preview Tab** (`FilePreviewTab`).
- **Dampak**: Menjalankan dan memantau aplikasi yang sedang dibangun tidak perlu mengetik ulang
  perintah di beberapa terminal.

### NEXT-16 — Database Explorer Ringan (SQLite / PostgreSQL / MySQL)

- **Kondisi kode saat ini**: Lullaby sudah memiliki editor Monaco, Menu API, dan runtime
  `node:sqlite`, tetapi belum punya sarana inspeksi database proyek.
- **Yang ditambahkan**:
  - Konfigurasi koneksi DB per project (kredensial terenkripsi `enc:v1:` via `src/secrets/`): SQLite
    file lokal, PostgreSQL, dan MySQL/MariaDB.
  - Tree skema & tabel, preview data (paginasi), dan tab query SQL dengan hasil tabel + export
    CSV/JSON.
  - Opsional: tool chat read-only (`list_db_tables`, `describe_db_table`, `query_db_readonly`) agar
    AI dapat membantu debugging data & penulisan migrasi secara akurat.
- **Dampak**: Melengkapi Lullaby sebagai workspace full-stack (Kode + API + Database).

---

## Pilar 5 — Pengembangan Menu API & Doc Studio

### NEXT-17 — Evolusi Menu API (OpenAPI, Bruno, Riwayat, Form-Data, & Assertion)

- **Kondisi kode saat ini**: [`../features/api-client.md`](../features/api-client.md) §Batasan v1
  mencatat fitur yang sengaja belum masuk v1: import OpenAPI/Swagger & Bruno `.bru`, body
  `multipart/form-data`, OAuth2, riwayat request (`api_history`), dan test assertion.
- **Yang ditambahkan**:
  - Import & generate collection dari spesifikasi **OpenAPI 3.x / Swagger** dan berkas **Bruno
    `.bru`** (termasuk tombol AI _"Generate collection dari route kode workspace"_).
  - Dukungan body `multipart/form-data` (upload file workspace) dan autentikasi **OAuth2** (Client
    Credentials / Authorization Code PKCE).
  - Tabel `api_history` (retensi terbatas) untuk melihat ulang request & response terakhir.
  - Tab **Tests / Assertions** deklaratif ringan (cek status code, waktu respons, JSONPath equals /
    exists) + **Collection Runner** yang bisa dipanggil dari Workflow (`action: api-test`).
- **Dampak**: Menu API naik kelas dari HTTP client manual menjadi alat uji regresi API terintegrasi.

### NEXT-18 — Evolusi Doc Studio (Streaming, Konteks Repo, & Direct-to-Epic)

- **Kondisi kode saat ini**: [`../features/doc-studio.md`](../features/doc-studio.md) §Batasan
  mencatat interview masih non-streaming tanpa tool baca workspace, dan pengguna masih harus
  berpindah tab secara manual untuk memecah dokumen final menjadi epic/tiket.
- **Yang ditambahkan**:
  - Streaming jawaban interview agar latensi model besar tidak terasa membeku.
  - Opsi _"Izinkan baca kode workspace"_ (read-only: `list_files`, `read_file`, `search_files`) saat
    menyusun RFC, Tech Spec, ADR, RCA, atau Runbook sehingga isi dokumen akurat terhadap kode nyata.
  - Setelah dokumen tersimpan, tampilkan langsung dua tombol aksi: **Buka di Tab Document** dan
    **Breakdown ke Epic & Tiket** (langsung memanggil `src/tickets/breakdown.ts`).
- **Dampak**: Menghubungkan alur _Ide → Doc Studio → Epic/Kanban → Auto-Build_ tanpa jeda manual.

---

## Pilar 6 — Desktop Native, Keandalan, & Ekosistem

### NEXT-19 — Notifikasi OS Native & Kontrol Daemon di UI

- **Kondisi kode saat ini**: [`../features/background-runs.md`](../features/background-runs.md)
  §Batasan mencatat bahwa notifikasi akhir run belum memakai notifikasi native OS (hanya channel
  Slack/Discord/Webhook), belum ada login item OS, dan belum ada UI kontrol daemon di Global
  Settings.
- **Yang ditambahkan**:
  - Notifikasi OS native (macOS Notification Center, Windows Toast, Linux `notify-send`) saat chat
    background, workflow, atau approval selesai — klik notifikasi langsung memfokuskan window ke
    sesi terkait.
  - Bagian **Daemon & Background** di Global Settings: status proses daemon (PID, uptime, port,
    jumlah run aktif), tombol _Restart / Stop daemon_, toggle _Auto-start saat login OS_ (`launchd`
    / systemd / Startup), dan opsi _auto-shutdown saat idle_.
- **Dampak**: Kontrol daemon menjadi transparan bagi pengguna non-CLI dan notifikasi langsung
  berfungsi _out of the box_ tanpa konfigurasi webhook.

### NEXT-20 — Pencarian Global Lintas Entitas (_Unified Search_)

- **Kondisi kode saat ini**: Pencarian terpecah per fitur (`QuickOpen` untuk file, `FindTab` untuk
  isi file, filter lokal di panel sesi chat/tiket/dokumen).
- **Yang ditambahkan**:
  - Satu modal pencarian cepat (mis. `Cmd/Ctrl+K` di luar editor, atau mode di `CommandPalette`)
    yang mencari serentak ke: file workspace, dokumen lokal, tiket (judul/key/deskripsi), riwayat
    pesan chat (SQLite FTS5), request Menu API, dan workflow.
  - Hasil dikelompokkan per kategori; menekan Enter langsung membuka tab/dialog yang relevan.
- **Dampak**: Menghemat waktu saat menelusuri keputusan lama di proyek yang berjalan berbulan-bulan.

### NEXT-21 — Auto-Update Binary Desktop & Rilis Multi-Platform Otomatis

- **Kondisi kode saat ini**: Packaging memakai `deno task desktop` secara manual dan belum ada
  pipeline rilis otomatis lintas OS (terkait `CI-4` di [`../improvements.md`](../improvements.md)).
- **Yang ditambahkan**:
  - Workflow GitHub Actions `release.yml` (matrix macOS arm64/x64, Windows, Linux) yang membangun
    binary desktop, menghasilkan checksum, dan mempublikasikan GitHub Release.
  - Pengecekan versi baru di **Global Settings → About** dengan ringkasan changelog dan alur unduh /
    auto-update binary.
- **Dampak**: Distribusi aplikasi ke pengguna akhir menjadi praktis dan konsisten.

---

## Urutan Gelombang yang Disarankan

Melanjutkan Gelombang 1–3 dari [`roadmap-fitur-produk.md`](roadmap-fitur-produk.md):

```mermaid
flowchart LR
  subgraph G4["Gelombang 4 · AI Core & Quick Wins"]
    n1[NEXT-1 Agent Search & Edit]
    n2[NEXT-2 Project Rules & Memory]
    n3[NEXT-3 @ Context Mention]
    n4[NEXT-4 Token & Auto-Compact]
    n12[NEXT-12 Sleep Report Auto]
  end

  subgraph G5["Gelombang 5 · Developer Loop"]
    n5[NEXT-5 Inline Edit & Quick Fix]
    n7[NEXT-7 PR Inbox & CI Fix]
    n10[NEXT-10 Workflow Backup/HTTP/Approval]
    n13[NEXT-13 Command Palette & Keys]
    n14[NEXT-14 Test Explorer + AI Fix]
    n19[NEXT-19 OS Notify & Daemon UI]
  end

  subgraph G6["Gelombang 6 · Scale & Ecosystem"]
    n6[NEXT-6 Parallel Worktree Agents]
    n17[NEXT-17 API OpenAPI & Assertions]
    n18[NEXT-18 Doc Studio Streaming & Repo]
    n20[NEXT-20 Unified Search]
    n8[NEXT-8 GitLab & Bitbucket]
    n9[NEXT-9 Conflict & Blame UI]
    n15[NEXT-15 Run Config & Ports]
    n16[NEXT-16 Database Explorer]
    n11[NEXT-11 Webhook & Templates]
    n21[NEXT-21 Auto-Update & Release]
  end

  n1 --> n5
  n1 --> n6
  n2 --> n6
  n4 --> n6
  n1 --> n14
  n7 --> n8
  n10 --> n11
  n13 --> n20
```

| Gelombang       | Fokus                        | Item                                                                                                      | Alasan urutan                                                                                                                                         |
| --------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Gelombang 4** | Pondasi AI & quick wins      | `NEXT-1`, `NEXT-2`, `NEXT-3`, `NEXT-4`, `NEXT-12`                                                         | Memberi lompatan kualitas terbesar ke semua fitur AI (Chat, Automation, Workflow Agent) dengan risiko rendah                                          |
| **Gelombang 5** | Loop kerja harian end-to-end | `NEXT-5`, `NEXT-7`, `NEXT-10`, `NEXT-13`, `NEXT-14`, `NEXT-19`                                            | Melengkapi loop _code → test → PR → CI → approve/deploy_ + menuntaskan `PROD-3` (`action: backup`)                                                    |
| **Gelombang 6** | Diferensiasi & ekosistem     | `NEXT-6`, `NEXT-17`, `NEXT-18`, `NEXT-20`, `NEXT-8`, `NEXT-9`, `NEXT-11`, `NEXT-15`, `NEXT-16`, `NEXT-21` | Fitur berskala besar (_Dream Mode_ parallel worktree, OpenAPI/Assertion, DB Explorer, multi-host Git, auto-update) yang berdiri di atas Gelombang 4–5 |

---

## Catatan Eksekusi & Prasyarat Teknis

Beberapa item di [`../improvements.md`](../improvements.md) sangat membantu bila dikerjakan
bersamaan sebelum Gelombang 5–6 agar perubahan tetap aman dan tidak memperbesar file monolitik:

- **Pecah `App.tsx` & `router.ts` (`ARCH-1`, `ARCH-2`)** — memudahkan penambahan `CommandPalette`,
  `Unified Search`, `Test Explorer`, dan `PR Inbox` tanpa memperumit shell utama.
- **CSP & hardening (`SEC-1`, `SEC-5`)** — penting sebelum menambah `action: http`, incoming webhook
  (`NEXT-11`), dan koneksi DB (`NEXT-16`).
- **Tipe API bersama (`ARCH-4`)** — mengurangi drift kontrak antara backend Deno dan UI React
  seiring bertambahnya endpoint baru.

---

## Referensi

- Roadmap v1 (Gelombang 1–3): [`roadmap-fitur-produk.md`](roadmap-fitur-produk.md)
- Backlog teknis & engineering: [`../improvements.md`](../improvements.md)
- Gap paritas editor vs VS Code:
  [`../features/editor-vscode-parity.md`](../features/editor-vscode-parity.md)
- Batasan fitur terkait: [`../features/chat-agent.md`](../features/chat-agent.md) ·
  [`../features/api-client.md`](../features/api-client.md) ·
  [`../features/doc-studio.md`](../features/doc-studio.md) ·
  [`../features/background-runs.md`](../features/background-runs.md) ·
  [`../features/reports.md`](../features/reports.md)
