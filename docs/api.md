# HTTP API

Base: proses lokal Deno. Auth: cookie `app_token` atau header `x-app-token`, kecuali health.

Implementasi: `src/server/router.ts` (+ `src/server/routes/*`). Input divalidasi Zod
(`src/config/schema.ts`).

## Meta & events

| Method       | Path                        | Keterangan                                                        |
| ------------ | --------------------------- | ----------------------------------------------------------------- |
| `GET`        | `/api/health`               | Open, tanpa auth                                                  |
| `GET`        | `/api/events`               | SSE activity                                                      |
| `GET`        | `/api/events/recent`        | Snapshot events                                                   |
| `POST`       | `/api/instance/open-window` | Tampilkan window instance ini (BG-3, auth `x-app-token`)          |
| `POST`       | `/api/instance/shutdown`    | Matikan instance/daemon (BG-5, auth `x-app-token`)                |
| `GET`/`POST` | `/quit`                     | Tutup aplikasi (`?force=1` keluar sekarang; lihat catatan daemon) |

- `/api/instance/open-window` didaftarkan langsung di `main.ts` (bukan `router.ts`). Dipakai proses
  kedua yang membaca `<appData>/instance.json` (`{ pid, port, token, startedAt, daemon? }`, mode
  `0600`): bila `GET /api/health` di port itu menjawab, proses baru hanya memanggil endpoint ini
  lalu keluar — tidak ada server/SQLite penulis kedua. Jawaban `{ ok: false }` berarti instance itu
  tidak punya window (daemon), dan proses baru menjadi **thin client** yang membuka window ke
  `http://127.0.0.1:<port>` milik daemon. Detail: `docs/features/background-runs.md`.
- `/api/instance/shutdown` (BG-5) adalah satu-satunya jalan resmi mematikan daemon headless: body
  kosong, jawaban `{ ok: true, pid, daemon }`, lalu proses memanggil `forceProcessExit()`
  (`instance.json` dihapus, `Deno.exit(0)`). Menutup window thin client **tidak** memanggil endpoint
  ini. Pemanggil yang butuh kepastian prosesnya berhenti memakai `shutdownInstance()`
  (`src/core/daemon.ts`) yang menunggu `/api/health` berhenti menjawab.
- `/quit`: pada mode daemon `POST /quit` tanpa `force` **tidak** mematikan daemon (tidak ada window
  untuk diparkir; jawabannya teks `Daemon is running in the background…`), sedangkan `/quit?force=1`
  (tombol "Keluar sekarang" di banner run background) mematikannya. Pada mode window perilakunya
  seperti REL-3: ada run aktif → window diparkir/disembunyikan ke tray.

## Backup & restore

Implementasi: `src/server/backup.ts` + `src/server/routes/backup.ts` (didaftarkan dari `main.ts`
sebelum router utama).

| Method | Path                                      | Keterangan                                           |
| ------ | ----------------------------------------- | ---------------------------------------------------- |
| `GET`  | `/api/backup/global?secrets=&save=`       | Bundle JSON seluruh config + database                |
| `POST` | `/api/backup/global`                      | `{ bundle, mode: merge\|replace }` → restore global  |
| `GET`  | `/api/projects/:id/backup?secrets=&save=` | Bundle JSON project (config + data)                  |
| `POST` | `/api/projects/:id/backup`                | `{ bundle, mode: merge\|replace }` → restore project |

- `secrets=1` menyertakan nilai rahasia (api key, token integrasi, webhook) apa adanya; default
  diganti `••••••••`.
- `save=1` menulis file ke `<data dir>/backups/<nama-file>.json` dan mengembalikan
  `{ ok, path, bytes }` (dipakai saat webview memblokir unduhan).
- Bundle memakai `format: "lullaby-backup"`, `version: 1`, `scope: "global" | "project"`.
- Isi bundle: `settings` (app_settings), `llmProviders`, `roles`, `project` (project scope),
  `integrations` (project scope), dan `tables` (projects, project_integrations, local_tickets,
  local_documents, chat_sessions, chat_messages, workflow_*).
- Import `merge` memakai upsert per primary key; `replace` menghapus data scope tersebut lebih dulu.
  Import project selalu menyalin baris dengan id baru (tiket, sesi chat, workflow run) agar tidak
  menimpa data yang ada; baris yatim (parent tidak ada) diabaikan.
- Rahasia dienkripsi ulang dengan master key mesin tujuan saat import.

## Settings (global)

| Method         | Path                                     | Keterangan                                                          |
| -------------- | ---------------------------------------- | ------------------------------------------------------------------- |
| `GET`          | `/api/skills?projectId=`                 | Daftar skills + path                                                |
| `PUT`          | `/api/settings/skills`                   | `{ enabled, disabled }`                                             |
| `GET`/`PUT`    | `/api/settings/automation`               | `{ autoBuildOnInProgress }`                                         |
| `GET`/`PUT`    | `/api/settings/notifications`            | `{ channels: [...] }`                                               |
| `POST`         | `/api/settings/notifications/test`       | `{ channelId? }`                                                    |
| `GET`/`PUT`    | `/api/settings/terminal`                 | `{ shell: "zsh" \| "bash" }`                                        |
| `GET`/`PUT`    | `/api/settings/mcp`                      | servers, enabled, disabledTools                                     |
| `POST`         | `/api/settings/mcp/tools`                | Discover tools satu server                                          |
| `GET`/`POST`   | `/api/llm`                               | List / create provider                                              |
| `PUT`/`DELETE` | `/api/llm/:id`                           | Update / hapus                                                      |
| `POST`         | `/api/llm/cli/models`                    | Daftar model dari CLI Cursor / Antigravity                          |
| `GET`          | `/api/cli-sessions?scope=&projectId=&q=` | Sesi Cursor/Antigravity di disk (`workspace` \| `project` \| `all`) |
| `GET`          | `/api/cli-sessions/:agent/:id`           | Detail + transkrip sesi CLI                                         |
| `POST`         | `/api/cli-sessions/resume`               | Impor/lanjutkan sesi CLI ke chat Lullaby                            |
| `GET`          | `/api/llm/catalog/sources`               | Daftar sumber katalog + pilihan tersimpan                           |
| `POST`         | `/api/llm/catalog/source`                | `{ source }` simpan pilihan sumber                                  |
| `GET`          | `/api/llm/catalog?source=&refresh=`      | Index provider katalog                                              |
| `GET`          | `/api/llm/catalog/:providerId?source=`   | Provider + daftar model                                             |
| `GET`/`POST`   | `/api/roles`                             | List / create role                                                  |
| `PUT`/`DELETE` | `/api/roles/:id`                         | Update / hapus                                                      |
| `POST`         | `/api/integrations/test`                 | Health-check config                                                 |

### Katalog LLM (sumber bisa dipilih)

Implementasi: `src/llm/catalog.ts` (registry sumber) + `src/llm/models-dev.ts` (loader generik) +
`src/llm/openrouter.ts` + `src/server/routes/llm-catalog.ts` (didaftarkan dari `main.ts` sebelum
router inti, jadi `router.ts` tidak berubah). Auth `app_token`.

| Method | Path                                     | Keterangan                                                                                                    |
| ------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/llm/catalog/sources`               | `{ selected, default, sources: [{ id, label, url, docs, default }] }`                                         |
| `POST` | `/api/llm/catalog/source`                | Body `{ source }` → `{ selected }`; disimpan di `app_settings.llm_catalog_source`                             |
| `GET`  | `/api/llm/catalog[?source=&refresh=1]`   | `{ providers[], fetchedAt, source, stale, sourceId, sourceLabel, sourceUrl, cacheHours }` (index tanpa model) |
| `GET`  | `/api/llm/catalog/:providerId[?source=]` | `{ provider, models[], …meta }`                                                                               |

- `source` (query) memilih **sumber katalog**:

  | id                     | Endpoint                              | Bentuk                                                         |
  | ---------------------- | ------------------------------------- | -------------------------------------------------------------- |
  | `openrouter` (default) | `https://openrouter.ai/api/v1/models` | satu provider `openrouter` berisi ratusan model `vendor/model` |
  | `modelsdev`            | `https://models.dev/api.json`         | banyak provider, masing-masing `baseUrl` sendiri               |

  Tanpa `?source=` dipakai pilihan tersimpan (`app_settings.llm_catalog_source`, default
  `openrouter`). Nilai tak dikenal → default; `models.dev` / `models-dev` diterima sebagai alias.
- `source` (field respons, nama lama) = **asal data**: `network` (baru diambil), `snapshot`
  (snapshot tersimpan per sumber), `seed` (daftar bawaan; OpenRouter sengaja kosong). `stale: true`
  = katalog kedaluwarsa/offline. `sourceId`/`sourceLabel` = sumber katalog yang dipakai.
- `?refresh=1` memaksa fetch ulang (tombol **Muat ulang** di UI).
- `provider.dialect`: `openai` | `anthropic` | `unsupported`. Provider `unsupported` tidak bisa
  dipilih di UI (wire format belum didukung).
- `provider.defaultModel`: model awal untuk alur **zero-config**. Form tambah provider cukup memilih
  sumber + provider + menempel API key; model ini yang dipakai sampai user menggantinya dari daftar
  model katalog. Snapshot lama tanpa field ini tetap dipakai (diisi dari model pertama).
- Cache: memori + snapshot, TTL 24 jam **per sumber**; timeout 10 s; payload > 8 MB ditolak.
- Katalog OpenRouter tidak menyimpan harga (`pricing.*` berupa string per-token) dan membuang model
  non-chat (embedding).
- Tidak ada secret di respons. Detail: [features/llm-catalog.md](features/llm-catalog.md).

### Chat tools (`/api/settings/chat-tools`)

`GET`/`PUT`
`{ autoApproveWrites, disabledTools, autoApproveTools, maxSteps, writeReviewMode,
reviewKeepHours, keepRunningOnClose, chatBackgroundMode }`
(`null` `maxSteps` = unlimited). `writeReviewMode`:

- `end` (default) — tool tulis file (`write_file`/`edit_file`/`delete_file`) langsung diterapkan;
  review dilakukan setelah run selesai (respons `done` membawa `runId` + `pendingChanges` +
  `reviewDeferred: true`).
- `before` — run berhenti dengan `status: "approval_required"` sampai hunk diputuskan.

`reviewKeepHours` (1–168, default 24) mengatur berapa lama run dengan hunk Keep/Revert tetap di
memori setelah selesai. Field yang tidak dikirim saat `PUT` mempertahankan nilai tersimpan.

`keepRunningOnClose` / `chatBackgroundMode` mengatur apa yang terjadi saat window ditutup sementara
ada run chat berjalan (berlaku langsung, tanpa restart):

- `chatBackgroundMode`: `off` (keluar) | `park` (default: window di-minimize) | `background` (window
  disembunyikan ke tray). `off` juga mematikan `keepRunningOnClose`; `park`/`background`
  menyalakannya.
- `keepRunningOnClose: false` tetap berlaku sebagai master switch (`off`).
- Env `LULLABY_KEEP_RUNNING_ON_CLOSE=0` selalu menang atas keduanya.
- Detail: `docs/features/background-runs.md`.

## Projects

| Method               | Path                                     | Keterangan                                                              |
| -------------------- | ---------------------------------------- | ----------------------------------------------------------------------- |
| `GET`/`POST`         | `/api/projects`                          | List / create                                                           |
| `GET`/`PUT`/`DELETE` | `/api/projects/:id`                      | Detail / update (termasuk `name`) / hapus (CASCADE data lokal)          |
| `PUT`/`POST`         | `/api/projects/:id/integrations/:kind`   | Upsert integrasi                                                        |
| `GET`/`PUT`          | `/api/projects/:id/project-context`      | Sakelar Project rules/memory + file aturan terdeteksi + memori (NEXT-2) |
| `POST`               | `/api/projects/:id/project-memories`     | Tambah memori project (`{ content }`, maks 500 karakter)                |
| `DELETE`             | `/api/projects/:id/project-memories/:id` | Hapus satu memori project                                               |

Modul `src/server/routes/project-context.ts` (didaftarkan dari `main.ts` sebelum router inti).
`PUT /api/projects/:id/project-context` menerima `{ rulesEnabled?, memoryEnabled? }` dan
mengembalikan payload yang sama dengan `GET` (`rulesEnabled`, `memoryEnabled`, `rules.files[]`,
`rules.truncated`, `memories[]`, `limits`). Detail:
[features/chat-agent.md](features/chat-agent.md#aturan-repo--memori-project-next-2-local-78b1cf).

## Files (workspace)

| Method   | Path                                           | Keterangan                                                  |
| -------- | ---------------------------------------------- | ----------------------------------------------------------- |
| `GET`    | `/api/projects/:id/files?path=`                | List directory                                              |
| `POST`   | `/api/projects/:id/files`                      | Buat file/folder `{ type, parent?, name }`                  |
| `DELETE` | `/api/projects/:id/files`                      | Hapus file/folder `{ path }`                                |
| `POST`   | `/api/projects/:id/files/move`                 | Pindah/rename `{ from, parent?, name? }`                    |
| `POST`   | `/api/projects/:id/files/copy`                 | Salin `{ from, parent?, name? }`                            |
| `GET`    | `/api/projects/:id/files/index`                | Indeks semua file workspace (untuk Quick Open)              |
| `GET`    | `/api/projects/:id/files/find?q=&case=&regex=` | Cari teks di file workspace                                 |
| `POST`   | `/api/projects/:id/files/replace`              | Replace teks `{ q, replace, case?, regex?, paths?, skip? }` |
| `GET`    | `/api/projects/:id/files/content?path=`        | Baca file                                                   |
| `PUT`    | `/api/projects/:id/files/content`              | Tulis langsung (tanpa Review)                               |

## Git

Prefix: `/api/projects/:id/git/`

| Path                      | Method | Keterangan                                                                                                                                                          |
| ------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`                  | `GET`  | Working tree                                                                                                                                                        |
| `branches`                | `GET`  | `{ branches, remotes, stashes }`                                                                                                                                    |
| `log`                     | `GET`  | Commits                                                                                                                                                             |
| `diff`                    | `GET`  | Diff path (+ staged)                                                                                                                                                |
| `show`                    | `GET`  | Detail + patch commit (`?hash=`)                                                                                                                                    |
| `stage` / `unstage`       | `POST` | `{ paths }`                                                                                                                                                         |
| `commit`                  | `POST` | `{ message }`                                                                                                                                                       |
| `checkout`                | `POST` | `{ branch }` (lokal atau `remote/name`)                                                                                                                             |
| `clone`                   | `POST` | `{ url, protocol? }` → clone ke `workspace_path` (`https`\|`ssh`)                                                                                                   |
| `fetch` / `pull` / `push` | `POST` | Sinkron remote                                                                                                                                                      |
| `branch`                  | `POST` | `{ name, checkout? }` buat branch                                                                                                                                   |
| `merge`                   | `POST` | `{ branch }` merge ke HEAD                                                                                                                                          |
| `stash`                   | `POST` | `{ message?, includeUntracked? }` buat stash                                                                                                                        |
| `stash/apply`             | `POST` | `{ index, pop? }`                                                                                                                                                   |
| `commit-message`          | `POST` | `{ providerId?, variant? }` → `{ ok, message, staged }`; saran pesan commit dari diff via LLM (`400 no_changes`, `400 llm_not_configured`, `502 suggestion_failed`) |

## Terminal

| Method | Path                         | Keterangan              |
| ------ | ---------------------------- | ----------------------- |
| `GET`  | `/api/projects/:id/terminal` | Upgrade WebSocket + PTY |

## Documents (remote)

| Method | Path                                          | Keterangan                                              |
| ------ | --------------------------------------------- | ------------------------------------------------------- |
| `GET`  | `/api/projects/:id/documents?source=&pageId=` | Tree / children (`source`: docmost\|notion\|confluence) |
| `POST` | `/api/projects/:id/documents`                 | Create (Docmost)                                        |
| `GET`  | `/api/projects/:id/documents/:pageId?source=` | Konten halaman                                          |
| `PUT`  | `/api/projects/:id/documents/:pageId`         | Update (Docmost)                                        |

## Documents (local)

| Method             | Path                                              | Keterangan             |
| ------------------ | ------------------------------------------------- | ---------------------- |
| `GET`/`POST`/`PUT` | `/api/projects/:id/local-documents`               | List / create / update |
| `GET`              | `/api/projects/:id/local-documents/content?path=` | Baca                   |
| `POST`             | `/api/projects/:id/local-documents/sync`          | Sync ke Docmost        |

## Tickets

| Method                 | Path                                        | Keterangan                       |
| ---------------------- | ------------------------------------------- | -------------------------------- |
| `GET`                  | `/api/projects/:id/tickets`                 | Lokal + Jira + ClickUp           |
| `GET`                  | `/api/projects/:id/tickets/:key`            | Detail Jira/ClickUp (`?source=`) |
| `POST`                 | `/api/projects/:id/tickets/:key/transition` | `{ status, source? }`            |
| `POST`                 | `/api/projects/:id/local-tickets`           | Buat lokal                       |
| `GET`/`PATCH`/`DELETE` | `/api/projects/:id/local-tickets/:id`       | Detail / edit / hapus (unsynced) |
| `POST`                 | `/api/projects/:id/local-tickets/:id/sync`  | `{ provider?: jira\|clickup }`   |
| `POST`                 | `/api/projects/:id/generate-tickets`        | AI dari dokumen                  |

## Workflows

| Method               | Path                                               | Keterangan                                 |
| -------------------- | -------------------------------------------------- | ------------------------------------------ |
| `GET`/`POST`         | `/api/projects/:id/workflows`                      | Daftar (file + last run + schedule) / buat |
| `GET`/`PUT`/`DELETE` | `/api/projects/:id/workflows/:slug`                | Detail + YAML / simpan / hapus             |
| `PATCH`              | `/api/projects/:id/workflows/:slug/schedule`       | `{ enabled }` toggle schedule/event        |
| `POST`               | `/api/projects/:id/workflows/:slug/run`            | Mulai run (`202 { runId }`)                |
| `GET`                | `/api/projects/:id/workflow-runs?workflow=&limit=` | Riwayat run                                |
| `GET`                | `/api/projects/:id/workflow-runs/:runId`           | Detail run + step/log                      |
| `POST`               | `/api/projects/:id/workflow-runs/:runId/cancel`    | Cancel run aktif                           |

## Chat

| Method         | Path                                                            | Keterangan                                                                                            |
| -------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `POST`         | `/api/projects/:id/chat`                                        | Start / lanjut agent (NDJSON stream)                                                                  |
| `POST`         | `/api/projects/:id/autoskills`                                  | Jalankan `npx autoskills` di workspace (`{ dryRun? }`)                                                |
| `POST`         | `/api/chat/change`                                              | Keep/revert satu hunk (`{ runId, callId, hunk, accept }`)                                             |
| `POST`         | `/api/chat/change-all`                                          | Keep/revert semua                                                                                     |
| `GET`          | `/api/projects/:id/chat/sessions`                               | List sesi                                                                                             |
| `GET`/`DELETE` | `/api/projects/:id/chat/sessions/:sid`                          | Detail / hapus                                                                                        |
| `POST`         | `/api/projects/:id/chat/sessions/bulk-delete`                   | Hapus banyak sesi chat sekaligus (`{ sessionIds }`)                                                   |
| `GET`/`PUT`    | `/api/projects/:id/chat/sessions/:sid/terminal-access`          | Isolate terminal (LOCAL-9E4116): baca / ubah keputusan `allow` ⇄ `not-allow` (`{ decision }`) + audit |
| `GET`          | `/api/projects/:id/chat/sessions/:sid/terminal-commands?limit=` | Riwayat perintah isolate: output, exit code, durasi, status                                           |
| `DELETE`       | `/api/projects/:id/chat/sessions/:sid/terminal-isolate`         | Hentikan isolate sesi (perintah berjalan dibunuh; perintah berikutnya membuat isolate baru)           |
| `GET`          | `/api/chat/runs/active`                                         | Semua run chat aktif (ringkasan)                                                                      |
| `GET`          | `/api/projects/:id/chat/runs`                                   | Run aktif milik project + run `resumable` (BG-6, dari `chat_runs`)                                    |
| `GET`          | `/api/projects/:id/chat/runs/:runId`                            | Snapshot run: status, `lastSeq`, langkah, `result`                                                    |
| `GET`          | `/api/projects/:id/chat/runs/:runId/stream?fromSeq=N`           | Reattach: NDJSON `hello` → replay → live → `end`                                                      |
| `POST`         | `/api/projects/:id/chat/runs/:runId/cancel`                     | Hentikan run (sama seperti `/chat/cancel`)                                                            |
| `POST`         | `/api/projects/:id/chat/runs/:runId/resume`                     | Lanjutkan run `resumable` dari journal (BG-6)                                                         |

Response chat: `done` | `approval_required` | `error` | `cancelled`.

- `done` dengan mode review `end` dapat membawa `runId`, `pendingChanges`, dan
  `reviewDeferred: true`. `pendingChanges[].applied = true` berarti perubahan sudah ditulis ke disk;
  `POST /api/chat/change(-all)` dengan `accept: false` akan me-revert hunk/file tersebut (file baru
  yang seluruhnya di-revert dihapus). Run disimpan 10 menit sejak `finishedAt` agar review masih
  bisa dilakukan.
- `approval_required` dipakai mode review `before` (agent menunggu keputusan sebelum menulis).
- Klien menempel ulang lewat `/chat/runs/:runId/stream` (`web/src/lib/useChatRunStream.ts`); banner
  - tombol Cancel/Quit ada di `ChatBackgroundRunBanner`.
- `POST /api/projects/:id/chat/runs/:runId/resume` (BG-6) melanjutkan run berstatus `resumable` dari
  journal langkah (`chat_run_steps`): step yang sudah punya `tool_result` di-skip, tool
  non-idempoten (`write_terminal`, `create_ticket`, `sync_ticket`, `create_api_request` dll)
  ditandai `needs_review`, dan tool tulis file (`write_file`/`edit_file`/`delete_file`) diulang
  hanya bila hash isi file di disk belum berubah. Jawabannya `ChatResponse` yang sama dengan
  `POST /chat` (`done` | `approval_required` | `error` | `cancelled`); `404 run_not_found` bila run
  tidak ada, `409 run_already_running` bila run itu masih berjalan. Detail:
  `docs/features/background-runs.md`.
- Status run: `running` (sedang bekerja), `awaiting_review`/`review` (menunggu keputusan hunk),
  `done`/`cancelled`/`error` (selesai), dan `resumable` (BG-6: proses mati di tengah run dan run
  masih bisa dilanjutkan lewat `/resume`). `GET /api/projects/:id/chat/runs` kini menyertakan run
  `resumable` — dibaca dari tabel `chat_runs`, bukan dari memory, jadi tetap terdaftar setelah
  proses restart (banner "Lanjutkan run" di `ChatBackgroundRunBanner`).
- `POST /api/projects/:id/chat/sessions/bulk-delete` menghapus beberapa sesi chat dalam satu
  transaksi (`{ sessionIds: string[] }`, maks 200). Sesi milik project lain diabaikan; jawabannya
  `{ ok, deleted, sessionIds }`. `chat_messages`, `chat_runs` + journal `chat_run_steps`, dan
  `chat_sessions` milik sesi tersebut ikut dihapus (trigger `chat_sessions_hide_cursor_agent`
  mencatat tombstone agent Cursor). UI: dialog "Kelola sesi" (`ChatSessionsManager`, dipasang dari
  `ChatBackgroundRunBanner` di footer composer chat).

## Worktree agent (NEXT-6)

Build paralel di git worktree terisolasi (_Dream Mode_). Implementasi
`src/server/chat/worktree.ts` + `src/server/routes/worktrees.ts` (didaftarkan dari `main.ts` sebelum
router inti), auth `app_token`. Detail: [features/agent-worktree.md](features/agent-worktree.md).

| Method | Path                                     | Keterangan                                                                                             |
| ------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/projects/:id/worktrees`            | `{ workspace, worktrees: [{ path, branch, head, baseBranch, baseRef, commits, dirty, active, run }] }` |
| `GET`  | `/api/projects/:id/worktrees/diff?path=` | `{ worktree: { path, branch, baseBranch, baseRef, stat, diff, files, commits, truncated } }`           |
| `POST` | `/api/projects/:id/worktrees/merge`      | `{ path, mode?: "merge" \| "cherry-pick" }` → `{ ok, output, branch, mode, commit }`                   |
| `POST` | `/api/projects/:id/worktrees/discard`    | `{ path }` → `{ ok, path, branch, branchDeleted }` (worktree remove + prune + hapus branch)            |

- Semua aksi git gagal (mis. konflik merge, path bukan worktree agent) dijawab `400 { error }`;
  penghapusan hanya diizinkan untuk path di bawah `{appDataDir}/agent-worktrees` dan ditolak bila
  worktree masih dipakai run aktif.
- `POST /api/projects/:id/chat` menerima field opsional `isolatedWorktree: true` (hanya berlaku
  untuk mode `build`): run dibuat di branch + worktree sementara, lalu `worktree_path` /
  `worktree_branch` disimpan di `chat_runs`.

## Tray (menu native)

Didaftarkan dari `main.ts` sebelum router inti (`src/server/routes/tray-workflows.ts`), auth
`app_token`.

| Method | Path                                | Keterangan                                                                             |
| ------ | ----------------------------------- | -------------------------------------------------------------------------------------- |
| `GET`  | `/api/tray/workflows`               | Daftar workflow per project untuk menu tray (`{ groups: [...] }`)                      |
| `POST` | `/api/tray/workflow-dialog`         | `{ projectId, slug }` → `{ ok, reqId, delivered }` + event SSE `workflow.dialog`       |
| `GET`  | `/api/tray/workflow-dialog/pending` | `{ requests: [{ reqId, projectId, slug, createdAt }] }` (belum dikonsumsi, TTL 30 dtk) |
| `POST` | `/api/tray/workflow-dialog/consume` | `{ reqId }` → `{ ok, consumed }` (consume-once)                                        |

- `delivered` = jumlah klien SSE saat event `workflow.dialog` dikirim. `delivered > 0` berarti
  window aplikasi yang sudah terbuka menampilkan dialog konfirmasi workflow (tanpa window/proses
  baru); `0` berarti tidak ada window hidup sehingga pemanggil
  (`src/desktop/tray-workflow-actions.ts`) memakai fallback window frameless / thin client.
- Detail: `docs/features/tray-workflows.md`.

## Static

`GET /*` → aset embedded; SPA fallback `index.html`. Cookie sesi diset pada respons HTML.

## Preview (HTML di tab)

`GET /api/projects/:id/files/content?path=` membalas JSON teks, bukan aset, jadi tidak bisa dipakai
`<iframe>` untuk HTML yang butuh aset relatif (`./style.css`, `<script src="app.js">`). Untuk itu
ada route terpisah yang menyajikan file workspace apa adanya dengan Content-Type yang benar
(`src/server/preview-mime.ts`). Didaftarkan di `main.ts` **sebelum** router utama dan **di luar**
prefix `/api`, jadi tidak melewati gate `app_token` (hanya dapat diakses dari loopback).

| Method       | Path                                  | Keterangan                                    |
| ------------ | ------------------------------------- | --------------------------------------------- |
| `GET`/`HEAD` | `/preview/:projectId/<path-relative>` | File workspace apa adanya (method lain → 405) |

- Path di-resolve di dalam root workspace (`resolveWithinRoot`): `..` dan symlink yang keluar root
  ditolak; direktori dilayani sebagai `index.html`.
- Dotfile (`.env`, `.git/**`) dan `node_modules` ditolak; backslash/karakter kontrol → 400/403.
- Tanpa gate `app_token`, tetapi server hanya listen loopback. Header:
  `x-content-type-options:
  nosniff`, `cache-control: no-store`, `referrer-policy: no-referrer`,
  CSP `frame-ancestors` hanya origin aplikasi (± loopback).
- Batas ukuran file 25 MB → 413.

## Menu API (api-collections)

Semua endpoint di belakang gate auth `/api/*`, didaftarkan lewat `matchApiClientRoute()` di
`src/server/router.ts` (sebelum fallthrough `not_found`).

| Method         | Path                                                          |
| -------------- | ------------------------------------------------------------- |
| GET/POST       | `/api/projects/:id/api-collections`                           |
| POST           | `/api/projects/:id/api-collections/import`                    |
| GET/PUT/DELETE | `/api/projects/:id/api-collections/:cid`                      |
| GET            | `…/:cid/preflight?branch=&worktreePath=`                      |
| POST           | `…/:cid/setup-git` · `…/:cid/migrate`                         |
| GET/POST/PUT   | `…/:cid/requests` (PUT = reorder)                             |
| GET/PUT/DELETE | `…/:cid/requests/:slug`                                       |
| GET/PUT        | `…/:cid/environments`                                         |
| POST           | `…/:cid/send`                                                 |
| GET            | `…/:cid/git-status`                                           |
| POST           | `…/:cid/git-commit` · `…/:cid/git-push` · `…/:cid/git-repair` |
| POST           | `…/:cid/import/postman` (`mode: "preview" \| "apply"`)        |

Error: `{ error, message, details? }` — `not_found`, `invalid_input`, `conflict` (mode git: `rev`
beda), `git_error`, `url_not_allowed`, `timeout` (504), `send_failed`, `storage_mismatch`.
