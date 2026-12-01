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

Body `messages` berisi **turn baru saja** (biasanya satu pesan `user`, plus lampiran).
Riwayat sebelumnya diambil dari `chat_messages` lewat `sessionId`
(`mergeSessionTranscript` di `src/server/chat/session-transcript.ts`). Follow-up tidak
mengirim ulang seluruh transcript. Jika klien lama masih mengirim history penuh, server
hanya memakai pesan user terakhir sebagai delta.

## Mode

| Mode      | Tools                                                                       | Tujuan                                |
| --------- | --------------------------------------------------------------------------- | ------------------------------------- |
| **Plan**  | `use_skill`, `spawn_agent` (non-Cursor), doc/ticket reads, MCP (`mcp_*`)     | Rencana + baca konteks (tanpa mutate file/doc/ticket app) |
| **Build** | Plan tools + file tools + doc/ticket write/sync + MCP                       | Kerja di workspace + docs/tickets + MCP |

Mode disimpan di localStorage (`rnd.chatMode:v1`).

## Tools

- Path file relatif ke `workspace_path`; path di luar ditolak
- **Documents**: `list_documents` / `get_document` (`source`: local \| docmost \| notion \|
  confluence); `create_document` / `update_document` (local \| docmost); `sync_document` (local →
  Docmost). Notion/Confluence read-only seperti UI.
- **Tickets**: `list_tickets` / `get_ticket`; `create_ticket` / `update_ticket` / `delete_ticket`
  (local); `sync_ticket` (local → Jira/ClickUp); `transition_ticket` (Jira/ClickUp status).
- `create_ticket` selalu menulis ke SQLite lokal (bukan langsung ke board remote)
- Mutasi doc/ticket langsung diterapkan (tidak lewat Review tab; Review hanya `write_file`)
- `use_skill` memuat body `SKILL.md` (progressive disclosure)
- **`spawn_agent`** (chat interaktif, provider non-Cursor): delegasi sub-tugas ke child agent
  depth 1 (`src/server/chat/subagent.ts`). Args: `prompt` (wajib), opsional `mode`, `roleId`,
  `skillName`, `maxSteps` (default 20, max 50). Maks 3 subagent per parent run. Child tidak
  mendapat `spawn_agent` lagi. `write_file` child auto-apply dan digabung ke
  `pendingChanges`/Review parent. Workflow `action: agent` / headless **tidak** expose tool ini.
  Provider Cursor memakai tool `task` bawaan SDK.
- **MCP** (`src/server/chat/mcp-tools.ts`): jika master switch on, mode default **progressive**
  — system prompt hanya daftar nama server; agent memakai `list_mcp_tools` lalu
  `call_mcp_tool` saat dibutuhkan (spawn server hanya saat tool itu dipanggil). Toggle
  **Inject all tools into chat** (`mcp_inject_chat`) mengekspos semua tool sebagai
  `mcp_<server>_<tool>` di awal chat. Disable per-tool: `serverId:toolName`
  (`mcp_disabled_tools`). Eksekusi: `tools/call` (`src/server/mcp.ts`). Cache `tools/list`
  ~60s. Provider **Cursor SDK** mengabaikan tool OpenAI-style ini.
- Loop tool default **unlimited** (seperti OpenCode). Opsional batas di Global Settings →
  Tools (`chat_max_steps`); langkah terakhir = text-only + ringkasan. Workflow
  `action: agent` memakai `max_steps` opsional (default juga unlimited)

## Dua jalur write

1. **Chat `write_file`** → pending hunk → tab **Review** → `POST /api/chat/change` atau
   `/api/chat/change-all` → baru ditulis ke disk\
   (kecuali Global Settings → Tools → **Auto-approve file writes** aktif: langsung ke disk)
2. **Editor Monaco** → `PUT .../files/content` langsung (user mengedit sendiri)

Event UI: `web/src/lib/review-events.ts`.

## Permission prompt

Selain Review, chat punya mekanisme izin per tool (`run.pendingPermission`, tombol *Allow once /
Always allow / No* di langkah chat). Kebijakannya terpusat di `src/server/chat/approval.ts`
(`needsToolPermission`) dan **tidak** memblok perubahan file:

- `write_file` tidak pernah meminta izin per panggilan; gating-nya sepenuhnya lewat
  `auto_approve_writes` + `chat_write_review_mode` (lihat `docs/ui.md` → Review perubahan AI).
- Tool read-only (`read_file`, `list_files`, `get_*`, `use_skill`) juga tidak meminta izin, jadi
  chat berjalan sampai selesai walaupun auto-approve mati.
- Izin hanya diminta untuk tool yang di katalog (`CHAT_TOOL_CATALOG`) bertanda
  `requiresApproval: true` **dan** bukan write tool. Saat ini tidak ada, sehingga alur izin tetap
  tersedia untuk tool baru (mis. shell) tanpa mengubah engine.
- `disabledTools`, `autoApproveTools` (dari *Always allow*), dan `run.allowedTools` tetap dihormati.
- Tests: `test/approval.test.ts`.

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

Run chat tidak lagi hanya hidup di memori. Setiap run menulis snapshot ke tabel
`chat_runs`:

- `running` — record dibuat saat run mulai dan diperbarui setiap kali `write_file`
  diterapkan (mode review `end`), jadi perubahan yang sudah menyentuh disk tetap
  bisa di-revert walau app crash di tengah run.
- `review` — run selesai tetapi masih ada perubahan yang menunggu Keep/Revert.
- `interrupted` — saat bootstrap, semua record `running` ditandai `interrupted`
  (pola `workflow_runs`) lalu dihidrasi ulang ke memori.

Hanya perubahan yang sudah diaplikasikan ke disk yang dipersist (hunk mode
`before` belum menyentuh disk sehingga tidak disimpan). Baris dihapus otomatis
saat antrean review kosong atau kedaluwarsa (`chat_review_keep_hours`).

UI: tab Review (`web/src/components/ReviewTab.tsx`) membaca state dari
`GET /api/chat/review?runId=` (bukan dari state stream chat), dan
`ChatSidebar` memanggil `GET /api/projects/:id/chat/review` saat project aktif
untuk membuka kembali tab Review setelah restart. Run `interrupted` ditandai
jelas di tab Review.

Tests: `test/chat-run-persist.test.ts` (persist, rehidrasi, run terputus).

## Cursor SDK provider

Provider LLM dengan `provider: cursor` memakai `@cursor/sdk` (lihat `src/server/chat/cursor.ts`).
Di runtime Deno, app memakai transport Node (`connect-node` / `node:http2`) — Deno `fetch`
tidak mendukung streaming request body untuk local agent bidi. **Jangan** pakai HTTP/1.1
(`useHttp1ForAgent`): jalur `node:https` SDK gagal di Deno dengan `write EPERM`. Lihat
`cursor-sdk.ts`.
Progres streaming datang dari `agent.send(message, { mode, onDelta })` (`sendCursorPrompt`);
`mode`/`onDelta` **harus** di argumen kedua — di dalam `message` keduanya diabaikan SDK.
Setiap fase dibatasi `runCursorPhase` (timeout + sinyal Stop): `Agent.create`/`resume` 120s,
`send` 180s, `wait` wall-clock 15 menit (tanpa drain `stream()` paralel). Fase yang
ditinggalkan dibersihkan bila selesai terlambat (agent ditutup, run dibatalkan).
Konfigurasi tetap lewat Global Settings → LLM Providers:

- `apiKey`: Cursor API key (disimpan di `llm_providers.api_key`).
- `model`: mis. `composer-2`.
- `baseUrl`: tidak dipakai.
- `provider`: `cursor`.

### ripgrep (wajib untuk local agent)

SDK menolak menjalankan tool `grep`/`glob` dengan error
`{"message":"Ripgrep path not configured. Call configureRipgrepPath() at startup."}` sampai app
memberi tahu lokasi binary `rg`. `src/server/chat/ripgrep.ts` menyelesaikannya sekali saat
`loadCursorSdk()` (sebelum `Agent.create`):

1. env `CURSOR_RIPGREP_PATH` / `RIPGREP_PATH`,
2. setiap direktori di `PATH`,
3. lokasi umum (`~/.cargo/bin`, `~/.local/bin`, Homebrew, `/usr/bin`, …),
4. binary yang mungkin dibundel di sekitar paket `@cursor/sdk`.

Hasilnya dikirim lewat `configureRipgrepPath()` (dicari otomatis di export SDK) **dan** sebagai
`local.ripgrepPath` pada `configureCursorSdk()`. Bila tidak ada `rg`, app menulis warning ke log dan
error chat diterjemahkan menjadi saran instalasi (`rewriteCursorTransportError`). Tests:
`test/ripgrep.test.ts`.

Katalog model dari `Cursor.models.list` disimpan di `llm_providers.config.cursorModels` (plus
`cursorModelsUpdatedAt`). Sync katalog berjalan di background setelah listen (`bootstrapBackground`)
dan di-skip bila cache masih segar (&lt; 24 jam). Create/update provider dan
`POST /api/llm/cursor/models` (dengan `providerId`) juga menyimpan ulang katalog.

Setiap sesi chat menyimpan `chat_sessions.cursor_agent_id` (SDK agent id). Turn pertama memakai
`Agent.create`; turn berikutnya `Agent.resume` (local: fallback create bila resume gagal; cloud
`bc-…`: error jika resume gagal — tidak dibuat ulang sebagai local). Hanya pesan user terbaru
(+ gambar) yang dikirim saat resume; create pertama menyertakan catatan runtime/system singkat.
Mode Plan memakai tool tanpa `edit` dan `mode: "plan"`.

**Local agents** memakai `local.cwd = projects.workspace_path` (cwd asli, sama dengan Cursor IDE)
plus `settingSources: ["project"]` agar rules workspace ikut terbaca. Sebelum Build, app
menyimpan snapshot file; setelah run, diff → `write_file` sintetis → **Review**, lalu workspace
di-revert ke snapshot sehingga IDE↔app bisa resume agent yang sama tanpa temp copy. **Cloud
agents** (`bc-…`) di-resume tanpa menulis Review lokal (edit di VM Cursor).

Setelah run sukses, transcript `run.conversation()` disinkronkan ke `chat_messages` (assistant
baru saja; dedupe). Test koneksi memakai `Cursor.models.list`.

### Import riwayat Cursor

`GET /api/projects/:id/chat/sessions` (bila ada provider Cursor + API key):

1. `Agent.list({ runtime: "local", cwd: workspace })` — agent IDE/app di folder project
2. `Agent.list({ runtime: "cloud", apiKey })` — cloud agents (`bc-…`), judul diprefix `Cloud ·`

Upsert `source: "cursor"` (satu sesi per `cursor_agent_id`). Sidebar badge **Cursor**. Membuka
sesi kosong menghidrasi via `Agent.messages.list` / `listRuns` + `conversation()` (cloud pakai
`apiKey`).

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
