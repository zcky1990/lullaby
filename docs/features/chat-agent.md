# Chat agent

Chat sidebar kanan (`ChatSidebar`) memanggil `POST /api/projects/:id/chat`. Engine:
`src/server/chat/agent.ts`.

## Membuka & menutup panel chat

Tidak ada top bar lagi (LOCAL-53944F): panel chat dibuka/ditutup dari **rail kanan 36 px**
(`web/src/components/WindowToolbar.tsx`) — tombol **Chat**, plus tombol **✕** yang hanya muncul saat
panel terbuka. Keduanya memanggil `onToggleChat` milik `App.tsx`, yang memegang state `chatOpen`
(satu-satunya pemilik visibility).

Event `rnd:chat-open-request` (`web/src/lib/chat-drag.ts`) tetap kontrak untuk membuka panel dari
komponen lain: drag dokumen/tiket ke chat, tombol **Kerjakan tiket**, dan masuknya focus mode.
Listener-nya dimiliki rail (`WindowToolbar`), hanya membuka (tidak menutup), dan tidak berubah sejak
top bar dihapus.

## Session-centric turns

Body `messages` berisi **turn baru saja** (biasanya satu pesan `user`, plus lampiran). Riwayat
sebelumnya diambil dari `chat_messages` lewat `sessionId` (`mergeSessionTranscript` di
`src/server/chat/session-transcript.ts`). Follow-up tidak mengirim ulang seluruh transcript. Jika
klien lama masih mengirim history penuh, server hanya memakai pesan user terakhir sebagai delta.

## Mode

| Mode      | Tools                                                                      | Tujuan                                                    |
| --------- | -------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Plan**  | `use_skill`, `spawn_agent`, doc/ticket reads, git read-only, MCP (`mcp_*`) | Rencana + baca konteks (tanpa mutate file/doc/ticket app) |
| **Build** | Plan tools + file tools + doc/ticket write/sync + MCP                      | Kerja di workspace + docs/tickets + MCP                   |

Mode disimpan di localStorage (`rnd.chatMode:v1`).

## Tools

- Path file relatif ke `workspace_path`; path di luar ditolak
- **File (lama)**: `list_files`, `read_file`, `write_file` (tulis ulang seluruh isi file)
- **File (NEXT-1 / `LOCAL-435FC7`, `src/server/chat/file-tools.ts`)**:
  - `find_files(glob, limit?)` — daftar path dari indeks `listWorkspaceFiles`; glob mendukung `*`,
    `**`, `?`, `{a,b}`, dan glob tanpa `/` mencocokkan nama file di kedalaman mana pun (`*.ts` =
    `**/*.ts`). Default 100 hasil, maks 1000.
  - `search_files(query, regex?, caseSensitive?, path?, limit?)` — cari teks/regex di isi file,
    dengan filter `path` dan batas hasil (default 40, maks 200) supaya context tidak banjir.
  - `edit_file(path, old_string, new_string, replace_all?)` — patch parsial literal (bukan regex).
    Gagal dengan pesan jelas bila `old_string` tidak ditemukan atau tidak unik; penggantian semua
    occurrence hanya lewat `replace_all: true` eksplisit.
  - `delete_file(path)` — hapus file (file harus ada).
  - `edit_file` dan `delete_file` masuk `WRITE_TOOLS`, jadi keduanya muncul sebagai hunk di tab
    Review sebelum diterapkan (dan bisa di-revert seperti `write_file`).
- **Git read-only (NEXT-1, `src/server/chat/git-tools.ts`)**: `git_status`,
  `git_diff(path?,
  staged?)`, `git_log(limit?)`. Hanya `status`/`diff`/`log` — tidak pernah
  menulis index, working tree, branch, atau remote — sehingga aman dipakai di mode **Plan** maupun
  Build. Path argumen di-guard `resolveWithin`.
- **Documents**: `list_documents` / `get_document` (`source`: local \| docmost \| notion \|
  confluence); `create_document` / `update_document` (local \| docmost); `sync_document` (local →
  Docmost). Notion/Confluence read-only seperti UI.
- **Tickets**: `list_tickets` / `get_ticket`; `create_ticket` / `update_ticket` / `delete_ticket`
  (local); `sync_ticket` (local → Jira/ClickUp); `transition_ticket` (Jira/ClickUp status).
- `create_ticket` selalu menulis ke SQLite lokal (bukan langsung ke board remote)
- Mutasi doc/ticket langsung diterapkan (tidak lewat Review tab; Review hanya tool file)
- `use_skill` memuat body `SKILL.md` (progressive disclosure)
- **`spawn_agent`** (chat interaktif): delegasi sub-tugas ke child agent depth 1
  (`src/server/chat/subagent.ts`). Args: `prompt` (wajib), opsional `mode`, `roleId`, `skillName`,
  `maxSteps` (default 20, max 50). Maks 3 subagent per parent run. Child tidak mendapat
  `spawn_agent` lagi. `write_file` child auto-apply dan digabung ke `pendingChanges`/Review parent.
  Workflow `action: agent` / headless **tidak** expose tool ini.
- **MCP** (`src/server/chat/mcp-tools.ts`): jika master switch on, mode default **progressive** —
  system prompt hanya daftar nama server; agent memakai `list_mcp_tools` lalu `call_mcp_tool` saat
  dibutuhkan (spawn server hanya saat tool itu dipanggil). Toggle **Inject all tools into chat**
  (`mcp_inject_chat`) mengekspos semua tool sebagai `mcp_<server>_<tool>` di awal chat. Disable
  per-tool: `serverId:toolName` (`mcp_disabled_tools`). Eksekusi: `tools/call`
  (`src/server/mcp.ts`). Cache `tools/list` ~60s.
- Loop tool default **unlimited** (seperti OpenCode). Opsional batas di Global Settings → Tools
  (`chat_max_steps`); langkah terakhir = text-only + ringkasan. Workflow `action: agent` memakai
  `max_steps` opsional (default juga unlimited)

## Aturan repo & memori project (NEXT-2, `LOCAL-78B1CF`)

Agent tidak perlu lagi diingatkan aturan repo di setiap sesi baru: `startChat()` (dan
`runHeadlessAgent()` untuk step workflow `action: agent`) memanggil
`buildProjectContextPrompt(projectId, workspace, query)` (`src/server/chat/project-context.ts`) lalu
menempelkan hasilnya ke system prompt **setiap run**.

Dua bagian yang disuntikkan:

1. **Project rules** (`src/server/chat/project-rules.ts`) — dibaca otomatis dari `workspace_path`,
   urutan prioritas: `AGENTS.md`, `CLAUDE.md`, `.lullaby/rules.md`, lalu `.lullaby/rules/*.md` (urut
   nama file). Semua lewat `src/fs/workspace.ts` (path-traversal guarded). Batas aman: **6.000
   karakter per file**, **12.000 karakter total**, maks **12 file** — kelebihannya dipotong dan
   diberi catatan `… (dipotong: N karakter lagi tidak disuntikkan)`; file raksasa tidak pernah
   membuat request gagal (kalau `workspace_path` kosong, error baca, atau file biner → bagian ini
   dilewati).
2. **Project memory** (`src/db/project-memories.ts`) — fakta/preferensi berulang milik project
   (arsitektur, perintah test, aturan gaya) yang disimpan di tabel `project_memories`, jadi bertahan
   antar sesi chat **dan** antar restart daemon. Yang disuntikkan hanya **maks 12 memori / 2.000
   karakter** teratas: `selectMemories()` mengurutkan berdasarkan relevansi (overlap token dengan
   pesan user terakhir) lalu yang terbaru, sehingga context window tetap efisien walau project punya
   ratusan memori. Satu memori maks 500 karakter (`MAX_MEMORY_CHARS`), maks 300 memori per project,
   isi identik tidak diduplikasi.

Sakelar per project ada di tabel `project_context_settings` (`rules_enabled`, `memory_enabled`,
default keduanya `1`): `writeProjectContextSettings()` dipakai UI **Project Settings → Aturan &
memori** (`web/src/components/ProjectContextSettings.tsx`) lewat
`GET`/`PUT /api/projects/:id/project-context`, `POST /api/projects/:id/project-memories`, dan
`DELETE /api/projects/:id/project-memories/:memoryId` (`src/server/routes/project-context.ts`,
didaftarkan dari `main.ts`). Mematikan **Project rules** membuat bagian aturan repo tidak
disuntikkan sama sekali (file di workspace tidak disentuh); mematikan **Project memory** hanya
mematikan injeksi memorinya.

Tests: `test/project-context.test.ts` (auto-load, toggle on/off, file raksasa, persistensi setelah
`closeDb()`, batas jumlah/relevansi, hapus memori).

## Dua jalur write

1. **Chat `write_file` / `edit_file` / `delete_file`** → pending hunk → tab **Review** →
   `POST /api/chat/change` atau `/api/chat/change-all` → baru ditulis/dihapus di disk\
   (kecuali Global Settings → Tools → **Auto-approve file writes** aktif: langsung ke disk)
2. **Editor Monaco** → `PUT .../files/content` langsung (user mengedit sendiri)

Event UI: `web/src/lib/review-events.ts`.

## Inline AI edit (`Cmd/Ctrl+K`, NEXT-5)

`POST /api/projects/:id/inline-edit` — `src/server/inline-edit.ts`.

- Satu panggilan `complete()` tanpa tool untuk mengganti rentang baris buffer editor.
- Hasilnya **tidak** ditulis ke disk: pending hunk di run ephemeral (`inline-edit:<id>`).
- Accept/Reject lewat API Review yang sudah ada (`POST /api/chat/change-all`), sama seperti chat.
- Prompt bisa di-override lewat `app_settings.inline_edit_prompt`.
- UI: widget `InlineAiEditWidget` di `MonacoViewer` + diff sementara (Accept/Reject/Follow-up).
- Quick Fix panel Problems memakai jalur ini per item; per file lewat Build chat.

Tests: `test/inline-edit.test.ts` + `web/src/lib/inline-ai-edit.test.ts`.

## Isolate terminal per chat session (LOCAL-9E4116)

Alur PRD "AI menjalankan perintah terminal sendiri": user prompt → AI menulis kode → AI butuh
menjalankan perintah → isolate sesi dipakai → izin diminta → perintah jalan → output kembali ke turn
yang sama. Implementasi: `src/server/chat/terminal-isolate.ts` (isolate + eksekusi),
`terminal-access.ts` (gate izin), `terminal-tools.ts` (`run_terminal_command`),
`src/db/chat-terminal.ts` (persistensi), `src/server/routes/chat-terminal.ts`
(inspeksi/konfigurasi).

- **Tool `run_terminal_command(command, timeoutMs?)`** (mode Build, butuh workspace). Bukan terminal
  pengguna: isolate = proses anak sekali pakai per perintah, terikat 1:1 ke `sessionId` chat, punya
  env sendiri (`LULLABY_CHAT_SESSION_ID`, `LULLABY_TERMINAL_ISOLATE_ID`), `stdin` ditutup (perintah
  interaktif gagal cepat), `cwd` = workspace. Karena tidak lewat `terminal-sessions.ts`,
  aktivitasnya tidak pernah muncul/mengganggu sesi terminal yang dibuka user.
- **Gate izin per sesi** (`chat_terminal_access`): keputusan `allow` → jalan; `not-allow` → ditolak
  (tidak ada eksekusi) dan AI menerima alasan `not-allow`; belum ada keputusan → langkah
  `kind: "permission"` di chat (Allow once / Always allow / No, `POST /api/chat/tool-permission`
  yang sudah ada) lalu jawabannya disimpan sebagai keputusan sesi. Tanpa kanal prompt (run headless)
  perintah ditolak; tidak ada keputusan yang ditulis. Setiap perubahan tercatat di
  `chat_terminal_access_events` (actor + alasan).
- **Eksekusi**: `exitCode`, `stdout`/`stderr` terpisah, `output` gabungan, `durationMs`, `timedOut`,
  `truncated`. Timeout default 120 dtk (maks 10 menit, `timeoutMs`) → proses dibunuh (SIGTERM lalu
  SIGKILL) dan error timeout dikembalikan bersama output parsial. Output di-stream lewat event bus
  `chat.terminal.output` (untuk penonton langsung) + ring buffer isolate, dan tiap perintah dicatat
  di `chat_terminal_commands` (terminal, output, exit code, durasi) untuk inspeksi.
- **Isolate terminated**: `runCommandInIsolate` menolak dengan error jelas; tool membuat isolate
  baru (`ensureChatIsolate`) sehingga perintah berikutnya tetap bisa jalan. Isolate bisa dihentikan
  lewat `DELETE /api/projects/:id/chat/sessions/:sid/terminal-isolate`.
- `run_terminal_command` masuk `NON_IDEMPOTENT_TOOLS` (`journal.ts`): setelah crash, tool ini tidak
  diulang otomatis saat resume.
- API: `GET`/`PUT .../chat/sessions/:sid/terminal-access` (baca/ubah allow ⇄ not-allow),
  `GET .../terminal-commands` (riwayat), `DELETE .../terminal-isolate`.
- Tests: `test/chat-terminal-isolate.test.ts` (gate, e2e eksekusi tanpa sesi terminal user, chain
  perintah, penolakan + alasan, revoke, timeout, isolate terminated, isolasi antar sesi, streaming,
  pencatatan DB).

## Permission prompt

Selain Review, chat punya mekanisme izin per tool (`run.pendingPermission`, tombol _Allow once /
Always allow / No_ di langkah chat). Kebijakannya terpusat di `src/server/chat/approval.ts`
(`needsToolPermission`) dan **tidak** memblok perubahan file:

- `write_file`, `edit_file`, dan `delete_file` (semua `WRITE_TOOLS`) tidak pernah meminta izin per
  panggilan; gating-nya sepenuhnya lewat `auto_approve_writes` + `chat_write_review_mode` (lihat
  `docs/ui.md` → Review perubahan AI).
- Tool read-only (`read_file`, `list_files`, `find_files`, `search_files`, `git_status`, `git_diff`,
  `git_log`, `get_*`, `use_skill`) juga tidak meminta izin, jadi chat berjalan sampai selesai
  walaupun auto-approve mati.
- Izin hanya diminta untuk tool yang di katalog (`CHAT_TOOL_CATALOG`) bertanda
  `requiresApproval: true` **dan** bukan write tool. Saat ini tidak ada, sehingga alur izin tetap
  tersedia untuk tool baru (mis. shell) tanpa mengubah engine.
- `disabledTools`, `autoApproveTools` (dari _Always allow_), dan `run.allowedTools` tetap dihormati.
- Tests: `test/approval.test.ts`, `test/agent-file-tools.test.ts`.

## Global Tools settings

`GET`/`PUT` `/api/settings/chat-tools` (`app_settings.auto_approve_writes`, `chat_disabled_tools`,
`chat_write_review_mode`):

- **Auto-approve writes** — skip Review untuk `write_file` di chat Build (default off).
- **Review perubahan AI** (`chat_write_review_mode`) — `end` (default: tulis dulu, review di akhir,
  tidak memblok) atau `before` (berhenti dan minta accept/reject per hunk).
- **Max agent steps** — kosong/null = unlimited; jika diisi (1–200), langkah terakhir memaksa
  jawaban teks saja (OpenCode-style).
- **Disabled tools** — deny-list nama tool; dihilangkan dari tool list LLM dan ditolak jika
  dipanggil. UI: Global Settings → Tools (+ **Enable all**).
- Hanya chat interaktif; workflow `action: agent` tetap auto-write dan tidak memakai deny-list ini.

## Review setelah restart (`chat_runs`)

Run chat tidak lagi hanya hidup di memori. Setiap run menulis snapshot ke tabel `chat_runs`:

- `running` — record dibuat saat run mulai dan diperbarui setiap kali `write_file` diterapkan (mode
  review `end`), jadi perubahan yang sudah menyentuh disk tetap bisa di-revert walau app crash di
  tengah run.
- `review` — run selesai tetapi masih ada perubahan yang menunggu Keep/Revert.
- `interrupted` — saat bootstrap, semua record `running` ditandai `interrupted` (pola
  `workflow_runs`) lalu dihidrasi ulang ke memori.

Hanya perubahan yang sudah diaplikasikan ke disk yang dipersist (hunk mode `before` belum menyentuh
disk sehingga tidak disimpan). Baris dihapus otomatis saat antrean review kosong atau kedaluwarsa
(`chat_review_keep_hours`).

UI: tab Review (`web/src/components/ReviewTab.tsx`) membaca state dari `GET /api/chat/review?runId=`
(bukan dari state stream chat), dan `ChatSidebar` memanggil `GET /api/projects/:id/chat/review` saat
project aktif untuk membuka kembali tab Review setelah restart. Run `interrupted` ditandai jelas di
tab Review.

Tests: `test/chat-run-persist.test.ts` (persist, rehidrasi, run terputus).

## Cursor SDK provider (removed) dan provider CLI

Provider type `cursor` / `@cursor/sdk` telah dihapus dari app. Kolom legacy di DB
(`chat_sessions.source`, `cursor_agent_id`, `hidden_cursor_agents`) boleh tetap ada untuk sesi lama;
UI hanya menampilkan badge **Cursor** (dengan ikon) read-only bila `session.source === "cursor"`. Tidak ada sync
model, import agent, atau `POST /api/llm/cursor/models`.

Provider CLI baru (`cursor-cli`, `antigravity-cli`) memakai binary lokal, bukan SDK:
`src/server/chat/cli-provider.ts`. Plan / completion bersifat read-only; Build bersifat CLI-native.
Daftar model: `POST /api/llm/cli/models`. Di Global Settings (LLM Providers, Roles) dan pemilih
provider, ikon Cursor / Antigravity ditampilkan lewat `CliAgentIcon`.

Sesi yang sudah ada di disk Cursor/Antigravity bisa dibuka dari panah menu pada kontrol Chat
title bar (tampilan Agent, cakupan Workspace / Project / All) lalu dilanjutkan di chat. Detail:
[cli-sessions.md](cli-sessions.md).

## Skills

Discovery: workspace `.agents/skills` > project skills (auto) > global skills > builtin
(`src/skills/builtin` → di-embed ke `src/skills/builtin.generated.ts` saat `deno task assets`).\
Composer: `/skill-name` menyuntikkan body ke system prompt.\
Setelah Build sukses yang memakai tools, `skill-learn.ts` dapat menulis skill project.

Saat aplikasi pertama kali dibuka, `installDefaultSkills()` (`src/core/bootstrap.ts`) menyalin skill
integrasi bawaan ke **global skills** (`{appDataDir}/skills`): `docmost-api`, `jira-api`,
`confluence-api`, `clickup-api`. Seed hanya sekali (`app_settings.skills_defaults_installed`); skill
bisa dilihat/diatur di Global Settings → Skills.

### `/code-review`

Skill builtin (`src/skills/builtin/code-review/SKILL.md`). Saat `skillName=code-review`:

- Mode dipaksa **Plan** (UI + server) — tidak menulis file lewat tools
- Pesan user diperkaya dengan status/diff git (`src/server/code-review.ts`: unstaged, staged, vs
  upstream merge-base bila ada)
- Output diharapkan findings-first (severity: bug, regresi, security, missing tests)

Detail: [code-review.md](code-review.md).

### `/autoskill`

Slash command khusus (bukan skill file): menjalankan `npx autoskills -y -a cursor` di
`workspace_path` project via `POST /api/projects/:id/autoskills`. Skill terinstal ke
`<workspace>/.agents/skills` dan langsung bisa dipakai `use_skill` / mention.

Prasyarat: Node.js >= 22.6 + `npx` di PATH, jaringan untuk unduh registry, permission `--allow-run`
(sudah di task `dev`/`desktop`).

## Roles

Role global punya `persona` (+ opsional provider). Dipilih di composer; persona di-prepend ke system
prompt. Jika role punya provider, selector model terkunci ke provider itu.

## Sesi & lampiran

- Sesi & pesan di SQLite
- Lampiran: gambar (batas ukuran), teks, atau path workspace
- Variant Low/Medium/High mengatur temperature LLM

## Generate tickets dari dokumen

`POST .../generate-tickets` memakai provider LLM pertama dan hanya tool `create_ticket`.
