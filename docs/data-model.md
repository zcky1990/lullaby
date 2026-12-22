# Data model

Persistensi: **SQLite** via `node:sqlite` di `src/db/db.ts`.  
File: `{appDataDir}/data.db` (`RND_APP_DATA_DIR` override).

## Tabel utama

### `projects`

Project aktif pengguna.

| Kolom (inti) | Arti |
| --- | --- |
| `id`, `name` | Identitas |
| `workspace_path` | Root kode (Explorer, Git, Terminal, chat tools) |
| `document_path` | Folder Markdown lokal |
| `docmost_space_id`, `jira_project_key`, `github_repo` | Target integrasi (opsional) |

### `project_integrations`

Satu baris per `(project_id, kind)`.  
`kind`: `docmost` | `notion` | `confluence` | `jira` | `clickup` | `github` (+ legacy).  
`config` JSON (field secret seperti `apiToken` / `token` disimpan terenkripsi `enc:v1:`). Mode
`api` | `mcp`.

**LLM tidak lagi di sini** — migrasi ke `llm_providers` saat startup.

### `llm_providers` (global)

`name`, `provider`, `model`, `base_url`, `api_key` (terenkripsi at-rest), `mode`, `config`.

`provider`: `openai` | `anthropic` (HTTP) atau `cursor-cli` | `antigravity-cli` (`mode: cli`).
`config` JSON opsional untuk CLI (`command`, `sandbox`, `allowEdits`, `autoApprove`, `timeoutSec`,
`extraArgs`).

`provider` menyimpan **dialek wire** (`openai` | `anthropic`) yang dipakai `src/server/chat/llm.ts`,
bukan id katalog. Saat provider ditambahkan dari katalog (sumber bisa dipilih, default OpenRouter),
pemetaannya:

| Sumber katalog | `provider` | `model` | `base_url` |
| --- | --- | --- | --- |
| **OpenRouter** (`openrouter.ai/api/v1/models`) | `openai` | id model gateway (`anthropic/claude-sonnet-4.5`) | `https://openrouter.ai/api/v1` |
| models.dev `@ai-sdk/anthropic` | `anthropic` | id model (`claude-sonnet-4-5`) | `https://api.anthropic.com/v1` |
| models.dev `@ai-sdk/openai-compatible`, `@ai-sdk/openai`, … | `openai` | id model | `provider.api` dari katalog |

Metadata katalog (context limit, harga, daftar env) hanya dipakai di UI saat memilih — tidak
disimpan di tabel ini (v1). Tidak ada kolom id katalog: pemetaan provider tersimpan → katalog
dilakukan runtime lewat `base_url`/nama (`findProviderAcrossSources`). Detail:
[features/llm-catalog.md](features/llm-catalog.md).

### `roles` (global)

`name`, `description`, `persona`, `provider_id` (nullable → `llm_providers`).

### `chat_sessions` / `chat_messages`

Sesi per project. Message menyimpan `role`, `content`, opsional `changes` JSON (diff setelah Review).

Kolom legacy `source` / `cursor_agent_id` boleh tetap ada (bekas mirror agent Cursor SDK yang
sudah dihapus dari app). Sesi lama dengan `source = 'cursor'` masih bisa tampil di sidebar
dengan badge read-only; tidak ada import/sync SDK baru.

Kolom `cli_session_id` / `cli_provider_id` menyimpan sesi native CLI (`--resume` /
`--conversation`) bila chat memakai provider `cursor-cli` atau `antigravity-cli`.

### `hidden_cursor_agents`

Tabel + trigger tombstone legacy (`src/db/chat-tombstones.ts`) untuk agent Cursor yang pernah
dihapus user. Tetap di DB agar migrasi/restore lama aman; app tidak lagi mirror agent dari SDK.

### `chat_runs`

Snapshot run chat yang harus bertahan setelah restart — dipakai tab Review agar hunk Keep/Revert
masih bisa diputuskan setelah aplikasi dibuka lagi (`src/server/chat/persist.ts`).

| Kolom | Arti |
| --- | --- |
| `id`, `project_id`, `session_id` | Identitas run + project/sesi pemiliknya |
| `status` | `running` \| `resumable` \| `review` \| `interrupted` |
| `pending_changes` | JSON array perubahan yang sudah diterapkan ke disk (`callId`, `path`, `before`/`after`, hunk, `decisions`) |
| `error` | Pesan error terakhir (diisi saat run ditandai `interrupted`) |
| `created_at`, `finished_at` | Waktu mulai / selesai (`finished_at` NULL selama `running`) |

Arti status:

| Status | Arti |
| --- | --- |
| `running` | run masih dikerjakan proses yang hidup |
| `resumable` | **BG-6**: run terputus karena proses mati dan masih bisa dilanjutkan (`POST /api/projects/:id/chat/runs/:runId/resume`) |
| `review` | run selesai, hunk Keep/Revert belum diputuskan |
| `interrupted` | run berhenti dan tidak bisa dilanjutkan (mis. dibatalkan, error, atau baris lama tanpa konfigurasi run) |

Index: `(project_id, created_at)` dan `(status)`.

BG-6 (`LOCAL-487C4B`) menambah kolom **konfigurasi run** lewat `ensureColumn` idempotent (DB lama
ikut; nilainya NULL untuk baris lama) supaya `resumeChatRun(runId)` tidak butuh request asli:

| Kolom (BG-6) | Isi |
| --- | --- |
| `provider_id` | id `llm_providers` yang dipakai run |
| `model` | model yang diminta saat run mulai |
| `mode` | `plan` \| `build` |
| `skill_id` | skill aktif (`/skill-name`), NULL bila tidak ada |
| `max_steps` | batas langkah saat run mulai (NULL = unlimited) |
| `temperature` | temperature varian model (`low`/`medium`/`high`) |

### `chat_run_steps`

Journal langkah run (**BG-6**, `LOCAL-487C4B`): setiap langkah agent ditulis ke SQLite sehingga
riwayat yang dulu hanya ada di ring buffer memori `src/server/chat/run-stream.ts` (400 langkah)
tidak hilang saat proses mati, dan run bisa dilanjutkan dari langkah terakhir.

```sql
chat_run_steps(
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL,        -- → chat_runs.id
  seq          INTEGER NOT NULL,     -- urutan langkah per run (sama dengan seq RunStream)
  type         TEXT NOT NULL,        -- step | turn | tool_call | tool_result | needs_review
  tool_call_id TEXT,                 -- id tool call dari LLM; NULL untuk type step/turn
  payload_json TEXT NOT NULL,        -- isi frame/langkah
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (run_id, tool_call_id)
)
```

| `type` | Arti |
| --- | --- |
| `step` | frame `ChatStepEvent` — dipakai untuk mengisi ulang ring buffer saat replay/reattach |
| `turn` | satu `ChatTurn` (percakapan: user/assistant/tool) |
| `tool_call` | tool mulai dieksekusi |
| `tool_result` | tool selesai + hasilnya |
| `needs_review` | tool non-idempoten yang **tidak** diulang otomatis saat resume |

- Satu baris per tool call di-*upsert* memakai `tool_call_id` (state `tool_call` → `tool_result`),
  jadi `UNIQUE (run_id, tool_call_id)` yang menjamin idempotency: step yang sudah punya
  `tool_result` di-skip saat resume. Baris `step`/`turn` menyimpan `tool_call_id` NULL — di SQLite
  NULL dianggap berbeda, sehingga tidak bentrok dengan constraint unik itu.
- Index `(run_id, seq)` untuk replay berurutan per run.
- **Pruning**: `pruneChatRunSteps(keepHours)` menghapus step milik run yang sudah tidak ada di
  `chat_runs` **dan** lebih tua dari batas waktu; `deleteChatRun(runId)` juga menghapus step-nya
  (tidak ada baris yatim).
- Aturan idempotency lengkap (skip step yang sudah punya result, tool non-idempoten
  `write_terminal`/`create_ticket`/`sync_ticket`/`create_api_request` dkk → `needs_review`,
  tool tulis file (`write_file`/`edit_file`/`delete_file`) diulang hanya bila hash file di disk belum berubah):
  [features/background-runs.md](features/background-runs.md#resume-setelah-crash-bg-6).

### `local_tickets`

Backlog lokal: title, description (HTML disanitasi), status Kanban, priority, type, labels,  
`jira_key` (remote key Jira/ClickUp), `sync_provider` (`jira` | `clickup`), `sync_status`,
`sync_error`.

PROD-8 (`LOCAL-8703B4`) menambah dua kolom lewat `ensureColumn` idempotent (DB lama ikut):

| Kolom | Isi |
| --- | --- |
| `parent_id TEXT` | id tiket induk di tabel yang sama — hierarki epic (1) → story (2) → task (3), maks 3 level |
| `depends_on TEXT` | JSON array id tiket yang harus selesai lebih dulu (`'[]'` default) |

Aturan graf (siklus DFS, kedalaman, urutan topologis, jalur kritis) ada di `src/tickets/graph.ts`;
batch breakdown PRD ditulis lewat `createLocalTicketsBatch` (satu transaksi → rollback total).
Detail: [features/tickets.md](features/tickets.md#hierarki--grafik-dependensi-prod-8--local-8703b4).

### `local_documents`

Meta sync file lokal → Docmost/Notion/Confluence: `path`, `page_id`, `sync_target`
(`docmost`\|`notion`\|`confluence`), `sync_status`, …

### `workflow_runs`

Snapshot YAML (`yaml`, `workflow_path`), `workflow_slug`, `workflow_name`, `status`
(`running|success|failed|canceled|interrupted`), `trigger` (`manual`|`cron`|`event:…`), `error`,
timestamp. Satu run aktif per workflow; run yang masih `running` saat startup ditandai
`interrupted`.

### `workflow_schedules`

Per `(project_id, workflow_slug)`: `cron`, `timezone`, `enabled`, `events` (JSON), `next_run_at`,
`last_run_at`, `last_run_id`. Disinkron dari YAML `schedule` / `on` saat create/save.

### `workflow_sessions` / `workflow_session_messages`

Sesi AI per project untuk langkah workflow (`action: chat.completion` / `agent`): `name` unik per project +
riwayat `role`/`content`. Dipakai ulang oleh step/run berikutnya dengan nama sesi yang sama.

### `workflow_run_steps`

`run_id`, `step_id`, `status`, `command`, `exit_code`, `log` (stdout+stderr, capped), timestamp.

### `events`

Log aktivitas untuk SSE / Activity feed.

### `app_settings`

Key-value global.

| Key | Nilai |
| --- | --- |
| `mcp_servers` | JSON array server MCP |
| `mcp_enabled` | `"true"` / `"false"` |
| `mcp_inject_chat` | `"true"` = inject semua `mcp_*`; default off = progressive `list_mcp_tools`/`call_mcp_tool` |
| `mcp_disabled_tools` | JSON string[] |
| `skills_enabled` | `"true"` / `"false"` |
| `skills_disabled` | JSON skill id[] |
| `auto_approve_writes` | `"true"` / `"false"` (chat Build skip Review) |
| `chat_disabled_tools` | JSON tool name[] (deny-list chat tools) |
| `chat_max_steps` | kosong = unlimited; angka 1–200 = batas langkah agent |
| `chat_write_review_mode` | `end` (default) / `before` |
| `chat_review_keep_hours` | 1–168; default 24 (TTL run dengan hunk Review) |
| `chat_auto_approve_tools` | JSON tool name[] (always-allow) |
| `auto_build_on_in_progress` | `"true"` / `"false"` |
| `ticket_prompt` | override prompt "generate ticket dari dokumen" |
| `breakdown_prompt` | override prompt breakdown PRD → epic/story (PROD-8) |
| `notifications` | JSON: `{ channels: [{ id, name, type, enabled, webhookUrl }] }` (`webhookUrl` terenkripsi) |
| `terminal_shell` | `"zsh"` / `"bash"` |
| `llm_catalog_source` | `openrouter` (default) / `modelsdev` — sumber katalog LLM pilihan user |
| `llm_catalog_snapshot` | JSON `{ fetchedAt, providers[], models{} }` — snapshot sumber **models.dev** untuk mode offline |
| `llm_catalog_snapshot_openrouter` | JSON `{ fetchedAt, providers[], models{} }` — snapshot sumber **OpenRouter** |
| `secrets_encrypted_v1` | `"true"` setelah migrasi plaintext → ciphertext |

Snapshot katalog disimpan **per sumber** (key berbeda) supaya memilih sumber tidak menimpa cache
sumber lain. Detail: [features/llm-catalog.md](features/llm-catalog.md).

## Secrets at-rest

Token integrasi, `llm_providers.api_key`, nilai MCP `env`/`headers`, dan notification
`webhookUrl` disimpan sebagai `enc:v1:` + AES-256-GCM (IV 12 byte + ciphertext).

Master key (32 byte):

1. Env `RND_SECRETS_KEY` (base64 atau hex) — untuk test / override
2. File `{appDataDir}/.master.key` (mode `0600`, preferred for fast startup)
3. macOS Keychain service `Lullaby Master Key` (account `lullaby`) — backup /
   bootstrap source; mirrored to the file after first read

Baca lewat helper DB / settings selalu mendekripsi; API ke renderer tetap me-mask. Migrasi
one-shot di bootstrap: `migratePlaintextSecrets()` (`src/secrets/migrate.ts`).

## Workflow di disk (bukan tabel)

- `<workspace>/.workflows/<slug>.yaml`
- Fallback: `{appDataDir}/<project-slug>/workflows/<slug>.yaml`

## Skills di disk (bukan tabel)

Urutan discovery (`src/server/skills.ts`):

1. `<workspace>/.agents/skills/` (prioritas tertinggi)
2. `{appDataDir}/project-<slug>/skills/` (hasil skill-learn)
3. `{appDataDir}/skills/` (global)
4. `src/skills/builtin/` (bundled; source `builtin`, prioritas terendah)

Setiap skill = folder berisi `SKILL.md` + frontmatter `name` / `description`.

## Migrasi

Kolom baru ditambahkan dengan `ensureColumn` di `db.ts` (idempotent). Jangan drop kolom secara
destruktif tanpa rencana migrasi eksplisit. Enkripsi secret at-rest: flag
`app_settings.secrets_encrypted_v1`.

## Tabel konteks project (NEXT-2)

Dibuat oleh installer `src/db/project-memories.ts` (`ensureProjectContextTables`, idempotent,
dipanggil dari bootstrap), jadi `db.ts` tidak bertambah besar.

```sql
project_memories(id PK, project_id -> projects(id) ON DELETE CASCADE,
                 content TEXT, created_at, updated_at)
project_context_settings(project_id PK -> projects(id) ON DELETE CASCADE,
                         rules_enabled INT DEFAULT 1, memory_enabled INT DEFAULT 1,
                         updated_at)
```

- `project_memories` — fakta/preferensi berulang milik project (arsitektur, perintah test,
  aturan gaya). Dipakai `src/server/chat/project-context.ts`; yang disuntikkan ke system prompt
  hanya maks 12 memori / 2.000 karakter teratas (relevansi terhadap pesan terakhir, lalu
  terbaru). Satu memori maks 500 karakter, maks 300 baris per project, isi identik di-dedup.
- `project_context_settings` — sakelar per project: `rules_enabled` (auto-load `AGENTS.md` /
  `CLAUDE.md` / `.lullaby/rules*.md`) dan `memory_enabled` (injeksi memori). Tidak ada baris =
  keduanya aktif.
- Index `(project_id, created_at)` untuk daftar memori per project.
- Keduanya ikut `TABLE_SPECS` + daftar wipe `src/server/backup.ts`, jadi backup/restore project
  membawa memori dan sakelarnya.

## Tabel Menu API

Dibuat oleh installer `src/db/api-client.ts` (`ensureApiClientTables`,
idempotent, dipanggil dari bootstrap). Tidak ada tabel riwayat/response.

```sql
api_collections(id PK, project_id, name, slug, storage CHECK IN ('local','git'),
                git_scope TEXT NOT NULL DEFAULT 'worktree',   -- 'worktree' | 'workspace'
                git_source TEXT NOT NULL DEFAULT 'existing',  -- 'existing' | 'clone'
                repo_root, worktree_path, branch, base_ref, last_commit, remote_url,
                allow_localhost INT, created_at, updated_at, UNIQUE(project_id, slug))
api_requests(id PK, collection_id, folder_path, slug, name, method, url,
             headers TEXT, query TEXT, body TEXT, auth TEXT, docs TEXT,
             sort_order INT, rev TEXT, UNIQUE(collection_id, slug))
api_environments(id PK, collection_id, name, variables TEXT, is_default INT,
                 UNIQUE(collection_id, name))
```

- Nilai variabel `secret` disimpan sebagai `enc:v1:` (`src/secrets/fields.ts`);
  read ke klien dimask.
- Isi collection mode `git` **tidak** ada di SQLite (hanya metadata di
  `api_collections`); lokasi filenya tergantung `git_scope` + `git_source`:
  - `git_source = existing`, `git_scope = worktree` →
    `{appDataDir}/worktrees/<projectId>/<slug>` (di luar repo project),
  - `git_source = existing`, `git_scope = workspace` →
    `<workspace>/api-collections/<slug>` (di dalam repo project, ikut commit/push project),
  - `git_source = clone` → `{appDataDir}/clones/<projectId>/<slug>` (repo sendiri hasil
    `git clone`, `git_scope` disimpan `worktree`, `remote_url` menyimpan URL tanpa kredensial).
- `branch` menyimpan branch aktif collection; untuk clone diisi dari hasil clone dan
  diperbarui setiap `POST …/git-branch` (ganti/buat branch).
- `git_scope` dan `git_source` ditambahkan lewat `ALTER TABLE` idempotent di
  `ensureApiClientTables` (database lama tetap jalan; default `worktree` / `existing`).
- Backup: ketiga tabel ikut `TABLE_SPECS` dan daftar wipe
  (`src/server/backup.ts`); `SELECT *` + filter kolom membuat kolom baru otomatis ikut.
