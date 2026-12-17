# Lullaby

<p align="center">
  <img src="assets/brand/lullaby.webp" alt="Lullaby — Dreamy Developer Lullaby" width="320" />
</p>

<p align="center"><strong>Let Developers Dream, We'll Handle the Work.</strong></p>

**Lullaby** is your AI-powered developer companion that takes care of the tedious work, so you can
focus on building great things — dari PRD, ticket generation, coding, testing, code review, hingga
persiapan release.

|                 |                                                                            |
| --------------- | -------------------------------------------------------------------------- |
| **Comfort**     | Developer bekerja lebih tenang; beban repetitif digantikan automation.     |
| **Simplicity**  | Hal kompleks dibuat sederhana dan mudah diarahkan.                         |
| **Automation**  | AI + workflow menangani busywork (ticket, coding loop, notifikasi, …).     |
| **Empowerment** | Fokus pada kreativitas dan problem solving, bukan pekerjaan administratif. |

Tagline: _Code Less, Dream More._ · _Sleep Easy, Ship Better._ · _Let AI Handle the Busywork._

---

Desktop workspace untuk alur **Docmost PRD → draft tiket → Jira → coding loop**, dibangun dengan
**Deno Desktop** (`deno desktop`, Deno 2.9+). Backend berjalan di **main process**: semua akses
kredensial, integrasi, filesystem, dan I/O sistem terjadi di sana; UI di-render di webview lewat
HTTP lokal.

**Dokumentasi lengkap:** [`docs/`](docs/README.md) (overview, arsitektur, API, fitur).\
Catatan desain historis: `feature/` (`overview.md`, `PLAN.md`, `CODE_EDITING_LOOP.md`, …).\
Konvensi kontributor: [`AGENTS.md`](AGENTS.md).

## Arsitektur

```
webview (UI)  ──HTTP 127.0.0.1──►  main process (Deno)
   │  React + shadcn/ui                ├─ src/server        router + API + SSE + static
   │  + Monaco (Vite build, embedded)  ├─ src/integrations  docmost | jira | github | llm
   │  bindings (folder picker)         ├─ src/fs            file tree workspace
   └───────────────────────────────────┤─ src/db            SQLite (node:sqlite)
                                        └─ src/desktop       window + bindings
```

- **UI** (`web/`): React 19 + Vite + Tailwind v4 + **shadcn/ui** (`components/ui`), **ReUI** Kanban
  (`components/reui/kanban.tsx`, dari `@reui/kanban`) untuk board tiket, **Monaco**
  (`@monaco-editor/react`) untuk viewer kode, dan **react-markdown + remark-gfm + Mermaid** untuk
  render dokumen. Monaco/Markdown dimuat **lazy** (chunk terpisah). Di-build ke `web/dist`, lalu
  di-embed ke `src/ui/assets.generated.ts` oleh `scripts/build-assets.ts` dan di-serve oleh main
  process (`src/server/static.ts`). Tidak ada server UI terpisah.
- **API** (`src/server/router.ts`): REST + SSE (`/api/events`).
- **Integrasi** (`src/integrations`): klien REST Docmost/Jira/GitHub/LLM + health-check.
- **Filesystem** (`src/fs/workspace.ts`): file tree & baca file dengan proteksi path traversal.
- **Data** (`src/db/db.ts`): SQLite via `node:sqlite` (built-in, tanpa dependensi native).
- **Kredensial**: token/key diisi sebagai teks biasa dan disimpan di `config` integrasi (dan
  `llm_providers.api_key`). `src/secrets` (env/keychain) sudah **tidak dipakai**.
- **Bindings** (`src/desktop/window.ts`): `appInfo`, `chooseDirectory` (native folder picker),
  `checkDirectory`.

## Menjalankan

Butuh **Deno 2.9+** dan **Node/npm** (untuk build client Vite).

```sh
deno task build     # build client (Vite) + generate src/ui/assets.generated.ts
deno task dev       # build lalu desktop + hot reload (deno desktop --hmr)
deno task start     # build lalu jalankan tanpa shell desktop
deno task web:dev   # Vite dev server client saja (HMR UI, untuk iterasi komponen)
deno task desktop   # build client lalu -> ./dist/Lullaby.app
```

`deno desktop` membaca `src/ui/assets.generated.ts` (hasil build), jadi jalankan `deno task build`
setiap kali UI berubah. Task `dev`/`desktop`/`start` sudah menjalankannya otomatis.

Membuka aplikasi desktop (`deno task dev` atau `.app`) men-spawn daemon di latar belakang, lalu
window menempel ke daemon itu. Menutup window tidak mematikan daemon; tray **Quit** yang
menghentikannya. `deno task start` tetap satu proses tanpa tray.

## Menu aplikasi

Shell ala VSCode: **activity bar** (kiri, ikon 48px dengan indikator aktif) + **panel** terpisah
(Workspace/Explorer/Document/…) + **status bar** biru di bawah (branch/project/file/encoding) +
**area konten bertab**. Memilih file/dokumen/menu membuka **tab** di area konten; menu **Terminal**
membuka **panel bawah** ala VS Code (xterm.js, cwd = workspace project).

| Menu                 | Muncul bila             | Isi                                                                                                                                                                            |
| -------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Workspace**        | selalu                  | daftar/buat project (nama + workspace folder opsional), overview project                                                                                                       |
| **Explorer**         | project punya workspace | file tree folder workspace + editor kode **Monaco** (bisa diedit, simpan dengan tombol/card `Cmd/Ctrl+S`)                                                                      |
| **Terminal**         | ada project             | terminal interaktif (**xterm.js**) dengan shell di folder workspace; tampilan mengikuti gaya **termcn** (header + status koneksi)                                              |
| **Document**         | selalu                  | tree halaman Docmost (collapsible, lazy children, **+** tambah) + render **markdown** + **Edit** (judul/isi via Monaco)                                                        |
| **Ticket**           | selalu                  | **Kanban** tiket lokal + Jira; **sidebar** berisi **Tiket baru** (lokal), **filter assignee**, dan **Refresh**; klik card → detail (edit/hapus/sync); drag = update/transition |
| **Workflows**        | project + workspace     | daftar `.workflows/*.yaml`, recent runs, **Workflow baru**; tab editor YAML + graph (React Flow) + run/cancel + log per step                                                   |
| **Project Settings** | ada project             | Workspace, Integrations (Document/Ticket/Code, `+` pilih tipe), Activity — form **collapsible**                                                                                |
| **Global Settings**  | selalu                  | satu halaman: **Appearance & Editor** · **LLM Providers** · **Roles** · **Prompts** · MCP · Skills · Terminal · Automation · About                                             |

**Chat LLM:** tombol **Chat** di header membuka sidebar kanan. Chat bisa memakai **tools** untuk
membaca (`list_files`, `read_file`) dan **menulis** (`write_file`) file di folder workspace project
(**root = `workspace_path` yang di-set saat membuat project / Settings → Workspace**; semua path
tool relatif terhadap root itu, `..`/path di luar ditolak). Setiap `write_file` **tidak langsung
ditulis**: backend membuat **pending change** berisi hunk diff; UI menampilkan kartu perubahan
dengan nomor baris dan tombol **Accept/Reject per hunk**, plus **Accept all** / **Revert all**. File
baru ditulis setelah hunk diputuskan (hanya hunk yang di-accept yang diterapkan). Backend memakai
tool-calling OpenAI-compatible (`/chat/completions`) atau Anthropic (`/messages`).

**Sesi chat** disimpan di SQLite (`chat_sessions`/`chat_messages`). Sidebar punya pemilih sesi (chat
baru + riwayat), bisa **memuat** sesi lama dan **menghapus** sesi. Judul sesi diambil dari pesan
user pertama. Pemilihan **model** memakai satu selector di composer chat (gaya Cursor): daftar model
dari semua provider LLM project (label = `model`, fallback nama provider). Di sampingnya ada
selector **Variant** — **Low / Medium / High** — yang memetakan ke `temperature` (low 0.2, medium
0.5, high 0.9).

**Mode Plan / Build:** selector **Mode** di composer (tersimpan di `localStorage`). **Plan** hanya
merencanakan — hanya boleh `use_skill` (read-only, bila skill tersedia); write tool tidak dikirim
dan tool call lain tidak dieksekusi. **Build** adalah agent penuh: `use_skill`, file tools
(`list_files`/`read_file`/`write_file` + approval), dan `create_ticket`.

**Skills:** AI bisa memilih skill lewat **progressive disclosure**: daftar `name` + `description`
diberikan di system prompt, lalu model memanggil `use_skill(name)` untuk memuat isi `SKILL.md`
sebelum mengikuti instruksinya. Skill dibaca dari **global** `appDataDir()/skills` dan **workspace**
`<workspace>/.agents/skills` (workspace menang bila nama sama). Format: folder berisi `SKILL.md`
dengan frontmatter `name` dan `description`. Aktif/nonaktif global & per-skill diatur di **Global
Settings → Skills** (`app_settings`: `skills_enabled`, `skills_disabled`).

**Perubahan file di chat:** review perubahan memakai tampilan ala code block: header file (**path**,
status baru/diubah, `+/-`), lalu hunk dengan nomor baris lama/baru dan warna hijau/merah. Setiap
hunk bisa **Accept** atau **Reject**; **Accept all** menerapkan semua hunk, **Revert all** menolak
semua (file tidak berubah). Setelah selesai, diff yang benar-benar diterapkan disimpan di
`chat_messages.changes` dan tetap tampil saat sesi dimuat ulang; path bisa diklik untuk membuka tab
file.

**Lampiran chat:** composer (ikon lampiran berada **di dalam kotak chat**, seperti Cursor) mendukung
**gambar** (dikirim sebagai vision content: `image_url` untuk OpenAI-compatible, blok `image` base64
untuk Anthropic) dan **file teks** (isi file ditambahkan ke prompt). File bisa dipilih lewat tombol
lampiran, **drag & drop** dari Explorer (hanya path yang dikirim — backend membaca file dari
workspace) atau file eksternal, maupun paste dari clipboard. Batas: 6 lampiran/pesan, gambar ≤ 3 MB,
file teks ≤ 200 KB (body API ≤ 26 MB).

**Editor tabs (ala VS Code):** memilih file (Explorer), dokumen (Document), atau menu
(Workspace/Ticket/Project Settings/Global Settings) membuka **tab** di area konten. Tab bisa diklik
ulang dan **ditutup** (`×`); menutup tab terakhir menampilkan empty state. Workspace/Explorer/
Document/**Project Settings**/**Ticket**/**Global Settings** memakai **panel kiri terpisah** yang
**lebarnya bisa di-drag** (tersimpan di `localStorage` `rnd.panelWidth:v1`).

## HTTP API

| Method & path                                              | Fungsi                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------- |
| `GET /api/health`                                          | info app: name, version, dataDir                        |
| `GET /api/events` · `GET /api/events/recent`               | SSE + riwayat event                                     |
| `GET /api/projects` · `POST /api/projects`                 | list / buat project                                     |
| `GET /api/projects/:id` · `PUT /api/projects/:id`          | detail (+ integrations, llmProviders) / update          |
| `PUT /api/projects/:id/integrations/:kind`                 | simpan config integrasi (`docmost`/`jira`/`github`)     |
| `POST /api/integrations/test`                              | test koneksi (docmost/jira/github/llm)                  |
| `GET/PUT /api/settings/mcp`                                | baca / simpan MCP (server, enabled, disabled tools)     |
| `POST /api/settings/mcp/tools`                             | konek ke server MCP & ambil daftar tools (`tools/list`) |
| `GET /api/skills?projectId=`                               | daftar skill global + workspace (+ status aktif)        |
| `PUT /api/settings/skills`                                 | aktif/nonaktif skills global & per-skill                |
| `GET /api/projects/:id/documents`                          | daftar halaman Docmost                                  |
| `POST /api/projects/:id/documents`                         | buat halaman Docmost (judul, parent opsional)           |
| `GET /api/projects/:id/local-documents`                    | daftar dokumen lokal (scan document workspace)          |
| `POST /api/projects/:id/local-documents`                   | buat dokumen lokal (`.md`)                              |
| `GET /api/projects/:id/local-documents/content?path=`      | isi dokumen lokal                                       |
| `PUT /api/projects/:id/local-documents`                    | simpan/rename dokumen lokal                             |
| `POST /api/projects/:id/local-documents/sync`              | sync manual dokumen lokal → Docmost                     |
| `GET /api/projects/:id/documents/:pageId`                  | isi halaman (markdown)                                  |
| `PUT /api/projects/:id/documents/:pageId`                  | edit halaman Docmost (judul/isi)                        |
| `GET /api/projects/:id/tickets`                            | daftar tiket lokal + Jira (JQL)                         |
| `GET /api/projects/:id/tickets/:key`                       | detail tiket Jira (deskripsi ADF → teks)                |
| `POST /api/projects/:id/tickets/:key/transition`           | pindah status tiket Jira (drag Kanban)                  |
| `POST /api/projects/:id/local-tickets`                     | buat tiket **lokal** (belum di Jira)                    |
| `GET/PATCH/DELETE /api/projects/:id/local-tickets/:id`     | detail / ubah (termasuk status) / hapus tiket lokal     |
| `POST /api/projects/:id/local-tickets/:id/sync`            | sync manual tiket lokal → Jira (buat issue)             |
| `GET /api/llm` · `POST /api/llm`                           | list / tambah provider LLM **global**                   |
| `PUT /api/llm/:providerId` · `DELETE /api/llm/:providerId` | ubah / hapus provider LLM global                        |
| `GET/POST /api/roles` · `PUT/DELETE /api/roles/:id`        | CRUD role (persona + provider LLM default)              |
| `GET/PUT /api/settings/prompts`                            | override system prompt (Build) & prompt Plan global     |
| `GET`/`POST` `/api/projects/:id/workflows`                 | daftar / buat workflow YAML                             |
| `GET`/`PUT`/`DELETE` `/api/projects/:id/workflows/:slug`   | detail+YAML / simpan / hapus                            |
| `POST /api/projects/:id/workflows/:slug/run`               | mulai run workflow (`{ runId }`)                        |
| `GET /api/projects/:id/workflow-runs`                      | riwayat run (filter workflow/status/limit)              |
| `GET /api/projects/:id/workflow-runs/:runId`               | detail run + step + log                                 |
| `POST /api/projects/:id/workflow-runs/:runId/cancel`       | batalkan run aktif                                      |
| `POST /api/projects/:id/chat`                              | chat LLM (agent + tools file workspace)                 |
| `POST /api/chat/approve`                                   | setujui/tolak aksi tulis (once/always/deny)             |
| `GET /api/projects/:id/chat/sessions`                      | daftar sesi chat                                        |
| `GET/DELETE /api/projects/:id/chat/sessions/:sid`          | muat / hapus sesi chat                                  |
| `GET /api/projects/:id/files?path=`                        | daftar isi folder workspace                             |
| `GET /api/projects/:id/files/content?path=`                | isi file (maks 200 KB, deteksi biner)                   |
| `GET /*`                                                   | aset client (SPA fallback ke `index.html`)              |

## Skema data (SQLite)

| Tabel                  | Isi                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `projects`             | `name`, `workspace_path`, target (`docmost_space_id`, `jira_project_key`, `github_repo`)                   |
| `project_integrations` | per `(project, kind)`: `mode`, `config` (JSON, termasuk token)                                             |
| `llm_providers`        | provider LLM **global**: `name`, `provider`, `model`, `base_url`, `api_key`, `mode`                        |
| `roles`                | role global: `name`, `description`, `persona`, `provider_id` (LLM default role)                            |
| `chat_sessions`        | sesi chat per project: `title`, `created_at`, `updated_at`                                                 |
| `chat_messages`        | pesan per sesi: `role` (user/assistant), `content`, `changes` (JSON diff), `created_at`                    |
| `local_tickets`        | tiket lokal: `title`, `description`, `status`, `priority`, `type`, `jira_key`, `sync_status`, `sync_error` |
| `local_documents`      | metadata sync dokumen lokal: `path`, `page_id`, `sync_status`, `sync_error`                                |
| `events`               | stream event (audit/activity)                                                                              |

## Konfigurasi & data

Disimpan di direktori data aplikasi (dibuat otomatis):

- macOS: `~/Library/Application Support/Lullaby/`
- Linux: `~/.local/share/lullaby/`
- Windows: `%APPDATA%\Lullaby\`

Berisi `data.db`. Kredensial (API token/key) **disimpan plaintext** di `config`/`api_key`, sehingga
`data.db` bersifat sensitif — jangan dibagikan.

Pengaturan UI (tema app & tema editor) disimpan di `localStorage` webview (`rnd.theme:v1`,
`rnd.editorTheme:v1`). **Project aktif** juga disimpan (`rnd.activeProjectId:v1`) sehingga saat app
dibuka, project terakhir yang dipilih otomatis menjadi aktif (badge **Aktif** di panel Workspace).

**Zoom UI**: `Cmd/Ctrl` + `+` (perbesar), `Cmd/Ctrl` + `-` (perkecil), `Cmd/Ctrl` + `0` (reset).
Level disimpan di `localStorage` (`rnd.zoom:v1`).

**Preview markdown**: saat tab file `.md` aktif, `Cmd/Ctrl` + `Shift` + `V` men-toggle antara editor
Monaco dan preview markdown (tombol **Preview/Kode** juga tersedia di header tab file).

**Find**: `Cmd/Ctrl` + `F` membuka find di editor Monaco aktif (dipanggil dari mana saja, fokus
otomatis ke editor). Saat fokus berada di terminal, shortcut yang sama membuka find terminal (Enter
= next, Shift+Enter = previous, Esc = tutup).

## Permissions & keamanan

Task menjalankan Deno dengan
`--allow-read --allow-write --allow-net --allow-env --allow-run
--allow-ffi`. `--allow-run` dipakai
untuk folder picker native (`osascript`/`zenity`/PowerShell), git, dan workflow shell; `--allow-ffi`
untuk PTY terminal (`@sigma/pty-ffi`).

API lokal dilindungi **token sesi per-proses** (`src/server/session.ts`): saat shell HTML disajikan,
server menyetel cookie `app_token`; semua `/api/*` wajib menyertakannya (atau header `x-app-token`),
kecuali `/api/health`. `baseUrl` integrasi dibatasi `http(s)` (menolak `file://` dsb).

## Status

Fondasi (F0) — yang sudah jalan:

- **Workspace**: project CRUD + workspace folder (native picker), overview project.
- **Explorer**: file tree folder workspace + editor kode **Monaco** yang **bisa diedit** (indikator
  dirty di tab/header, tombol **Simpan** atau `Cmd/Ctrl+S`; file ditulis lewat
  `PUT /api/projects/:id/files/content` dengan guard path workspace).
- **Workflow (DAG)**: menu **Workflows** dengan definisi YAML di `<workspace>/.workflows/*.yaml`
  (subset Dagu), dependency graph, eksekusi shell paralel, retry/timeout, log per step, riwayat run,
  dan UI editor YAML + graph (React Flow). Step **AI** (`action: chat.completion` atau `agent`)
  memanggil provider LLM/role global (completion satu kali, atau agent loop dengan tools + write
  auto-apply), dengan output `${NAMA}` / `${steps.<id>.output}` untuk step berikutnya. Satu run
  aktif per workflow; run manual, cron (`schedule`), atau event (`on`). Detail:
  `docs/features/workflows.md`.
- **Git**: menu ala **SourceTree** dengan panel kiri berisi branch (checkout) + status; tab utama
  punya **Changes** (staged/unstaged/untracked, stage/unstage, klik file untuk diff, commit
  message + Commit) dan **History** (log commit dengan hash/subject/author/refs). Backend
  menjalankan `git` CLI di workspace (status/branches/log/diff/stage/unstage/commit/checkout).
- **Terminal**: panel bawah ala VS Code (toggle dari activity bar) dengan **beberapa instance**
  terminal (tab + tombol **+**), masing-masing xterm.js yang menjalankan shell di workspace project
  via WebSocket + PTY (`script`). Instance tetap hidup saat panel disembunyikan; tinggi panel bisa
  di-drag dan tersimpan (`rnd.terminalHeight:v1`). Tema mengikuti editor dan tampilan bergaya
  termcn.
- **Document**: pilih sumber **Local** atau **Docmost**. Local memakai folder **Document workspace**
  (Project Settings → Workspace): daftar file `.md`, buat/rename, edit markdown, dan **sync manual**
  ke Docmost (badge Local/Synced/Error; sync pertama membuat page lalu update konten, sync
  berikutnya update page yang sama). Docmost tetap menampilkan tree halaman collapsible (children
  di-load saat expand).
- **Ticket**: **Kanban** full-width dengan kolom tetap **Backlog / To Do / In Progress / Test /
  Done** (kosong tetap tampil, card seragam), **drag antar kolom** = update status lokal atau Jira
  transition, **klik card** = dialog detail, **Tiket baru** membuat tiket lokal, tiket lokal bisa
  **diedit** (judul, deskripsi rich text, status, prioritas, tipe) dan **dihapus** selama belum
  synced (tiket yang sudah punya `jira_key` ditolak dihapus), **sync manual** ke Jira dari detail
  (badge Local/Synced/Sync error). Kontrol **Tiket baru**, **filter assignee**, dan **Refresh** ada
  di **sidebar kiri** (panel Ticket), bukan di header board. Tiket lokal disimpan di tabel
  `local_tickets`; `GET /tickets` menggabungkan tiket lokal yang belum synced dengan tiket Jira
  (yang sudah synced tidak diduplikasi). AI punya tool `create_ticket` yang selalu membuat tiket
  **lokal** (tidak langsung POST ke Jira).
- **Project Settings**: layout **section** (bukan card) dengan tombol `+` pilih tipe integrasi
  (Document/Ticket/Code), Workspace, Activity.
- **Global Settings**: **Appearance & Editor** · **LLM Providers** (global, dipakai semua project) ·
  **Roles** · **MCP** · **Skills** · About. Role = **persona** + **provider LLM** opsional; saat
  role dipilih di composer chat, persona masuk system prompt dan provider role otomatis dipakai
  (selector model terkunci). MCP ditambah/diedit lewat **editor JSON** (format `mcpServers`, seperti
  `mcp.json` Cursor) untuk server global stdio (command/args/env) atau http (url/headers),
  aktif/nonaktif; disimpan di `app_settings` (SQLite).
- Integrasi Docmost/Jira/GitHub/LLM: simpan config, health-check, list document/ticket.
- Multi-provider LLM **global** (dipakai semua project untuk chat & generate ticket); live activity
  via SSE.

**Belum termasuk:** eksekusi tool MCP di chat (discovery & toggle sudah ada), generate tiket AI dari
PRD, bulk-sync/update Jira, sub-DAG/human task/webhook HTTP, sandbox coding loop, MCP transport
(mode `mcp` tersimpan di config tetapi belum dieksekusi), agent roles (Planner/Coder/Verifier).

## Kredit / dependensi UI

- **shadcn/ui** — Button, Card, Input, Label, Select, Badge, DropdownMenu, Dialog (copy-in di
  `web/src/components/ui`).
- **ReUI** (`@reui/kanban`) — komponen Kanban, di-vendor ke `web/src/components/reui/kanban.tsx`
  (butuh `@base-ui/react`, `@dnd-kit/*`).
- **Monaco Editor** (`@monaco-editor/react`) — viewer kode.
- **react-markdown** + **remark-gfm** + **mermaid** — render dokumen Docmost (GFM + diagram).
- **lucide-react** — ikon.
