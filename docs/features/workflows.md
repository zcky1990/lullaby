# Workflow (DAG)

Workflow engine lokal bergaya [Dagu](https://docs.dagu.sh): definisi YAML, dependency graph, eksekusi
shell paralel, retry/timeout, log per step, dan riwayat run. Run bisa **manual** dari UI,
**cron** (`schedule`), atau **event** bus (`on`).

## Penyimpanan definisi

- Workspace project: `<workspace>/.workflows/<slug>.yaml`
- Fallback tanpa workspace: `{appDataDir}/<project-slug>/workflows/<slug>.yaml`
- Slug = nama file tanpa `.yaml` (`^[a-zA-Z0-9_.-]+$`), tidak boleh diawali titik.

## YAML (subset Dagu)

```yaml
name: build-test
description: Build lalu test
env:
  NODE_ENV: test
working_dir: .
defaults:
  retry_policy:
    limit: 2
    interval_sec: 5
  timeout_sec: 600
steps:
  - id: install
    run: npm ci
  - id: build
    run: npm run build
    depends: install
  - id: unit
    run: npm test
    depends: install
  - id: package
    run: echo "package"
    depends: [build, unit]
    continue_on: failure
```

Field yang didukung: `name`, `description`, `type`, `trigger`, `params`, `env`, `working_dir`,
`timeout_sec`, `llm`, `defaults` (`env`, `working_dir`, `retry_policy`, `timeout_sec`),
`schedule`, `on`, dan per step: `id`, `run`, `action`, `with`, `output` / `outputs`, `depends`,
`env` (map atau list map), `working_dir`, `retry_policy`, `timeout_sec`, `continue_on`. Field
lain ditolak.

`trigger` menerima `manual` (default) atau `webhook` (membuka route webhook — lihat
[Webhook trigger](#webhook-trigger)).

## Continue dari run failed

Jika run berstatus `failed` / `canceled`, output step yang sudah `success` disimpan ke
`<workspace>/.workflows/cache/<slug>/<runId>.json` agar bisa dilanjutkan tanpa mengulang
step sukses.

- UI: tombol **Continue** di toolbar Workflow tab (hanya jika cache masih ada), dan tombol
  **Play** per step di sidebar untuk mengulang dari step itu (cache success di ancestor /
  cabang lain tetap dipakai).
- API: `POST /api/projects/:id/workflow-runs/:runId/continue` dengan body opsional
  `{ "fromStep": "<step-id>" }` → run **baru** (`trigger: continue`) yang me-seed output dari
  cache lalu menjalankan ulang frontier gagal (atau dari `fromStep` + descendant-nya).
- Retensi: Global Settings → **Workflow** → `cacheKeepHours` (1–168, default 72). File kedaluwarsa
  di-prune saat bootstrap dan sebelum continue. Setting: `GET/PUT /api/settings/workflow`.

## Schedule & event

Panduan penuh (menu Cron, contoh, troubleshooting): [workflow-cron.md](workflow-cron.md).

```yaml
name: nightly-test
schedule:
  cron: "0 2 * * *"          # 5 field: minute hour dom month dow
  enabled: true                # default true
  timezone: Asia/Jakarta       # opsional; default zona lokal mesin
on:
  - ticket.transitioned        # shorthand
  - event: ticket.transitioned # bentuk objek
    status: In Progress        # filter opsional pada payload.status
steps:
  - id: test
    run: npm test
```

- Cron dijalankan oleh ticker in-process (±30s) setelah bootstrap; `trigger` run = `cron`.
- Event memakai bus internal (`record` / `publish`); `trigger` = `event:<nama>`.
  Contoh: `ticket.transitioned` (payload `projectId`, `key`, `status`).
- Satu run aktif per slug tetap berlaku; jika bentrok, schedule dilewati (next cron tetap maju).
- Toggle enable tanpa edit YAML: menu **Cron** atau `PATCH .../workflows/:slug/schedule`.
- AI/chat **tidak** boleh auto-run workflow; hanya tombol Run, cron, atau event terdaftar.

Step `action: notification` mengirim pesan ke channel yang didaftarkan di Global Settings →
Notifications — lihat [notifications.md](notifications.md).

Subset Dagu tambahan:
- `params` → default masuk env / `${params.NAME}`; saat **Run**, UI menampilkan dialog isi param
  (dikirim sebagai body `POST .../run` `{ params }`). Tipe: `string` | `integer` | `number` |
  `boolean` | `agent`. Param `type: agent` membuka composer seperti chat (teks + lampiran file +
  pilih provider/model); nilai prompt masuk `${params.NAME}`, plus companion
  `${params.NAME__provider}` / `${params.NAME__model}` (dan lampiran gambar via payload internal).
  Step `agent` / `chat.completion` yang tidak set `with.provider`/`with.model` memakai companion
  itu otomatis jika param agent direferensikan di prompt (atau hanya ada satu param agent).
- `outputs: [{ name }]` + `DAGU_OUTPUT_FILE` (key=value) → `${steps.<id>.outputs.<name>}`
- `action: router.route` dengan `with.value` + `with.routes` (if/else; di graph berbentuk
  belah ketupat). Target maju mendapat `routeGate`; target yang kembali ke step sebelumnya
  dianggap **loop-back** (garis putus-putus). `with.max_loops` (default 10) membatasi berapa kali
  entry loop boleh dijalankan.
- `next: <step>` setelah sukses me-reset dan menjalankan ulang step tersebut (pola
  failed→fix→`next: rubocop`).

- Step **tanpa `depends`** berjalan paralel.
- Step dengan dependency menunggu semua dependency `success` (atau `failed` yang `continue_on`
  failure/exit_code).
- Cycle / dependency tidak dikenal / id duplikat → error validasi.
- `working_dir` wajib berada di dalam workspace.

## Webhook trigger

Workflow dengan `trigger: webhook` bisa dipicu dari luar (git hook, script lokal, tunnel):

```yaml
name: pr-quality-gate
trigger: webhook
params:
  - name: PR_NUMBER   # diisi dari payload JSON; hanya param yang dideklarasikan diterima
  - name: PAYLOAD     # opsional: alias untuk body mentah
steps:
  - id: lint
    run: echo "PR ${params.PR_NUMBER}"
```

```bash
curl -X POST "http://127.0.0.1:$PORT/api/hooks/workflows/$PROJECT_ID/pr-quality-gate" \
  -H "X-Lullaby-Token: $SECRET" \
  -H "content-type: application/json" \
  -d '{"PR_NUMBER":"42"}'
# → 202 { "ok": true, "runId": "…" }      | tanpa token → 401
```

- Endpoint: `POST /api/hooks/workflows/:projectId/:slug`. `trigger` run = `webhook`.
- **Token per workflow**: dibuat otomatis saat workflow ber-`trigger: webhook` dibuat/disimpan,
  disimpan terenkripsi (`enc:v1:` lewat `src/secrets/`) di tabel `workflow_webhook_secrets`.
  Kirim di header `X-Lullaby-Token` (atau `Authorization: Bearer <token>`). Rotate dari tab
  Workflow (**Rotate secret**) — token baru tampil sekali, token lama langsung mati.
- **HMAC opsional**: `X-Lullaby-Signature: sha256=<hex>` = HMAC-SHA256 atas
  `${X-Lullaby-Timestamp}.${X-Lullaby-Nonce}.<body mentah>`. Bila header signature dikirim,
  `X-Lullaby-Timestamp` wajib segar (±5 menit) dan `X-Lullaby-Nonce` sekali pakai (anti-replay,
  TTL 10 menit) — replay/kedaluwarsa → 401.
- **Payload** JSON objek masuk sebagai `params` run (hanya nama yang dideklarasikan di `params`
  workflow; nilai non-string di-`JSON.stringify`). Body > 1 MB → 413, JSON rusak → 400.
- **Guard `SEC-1`**: endpoint tidak memakai cookie sesi aplikasi, tidak memancarkan header CORS,
  dan menolak request ber-`Origin` (403) — hanya untuk pemanggil non-browser.
- **Rate limit**: 60 request/menit per workflow → 429 + `Retry-After`.
- Status lain: `404` project/workflow tidak ada, `409 webhook_not_enabled` (YAML belum
  `trigger: webhook` atau secret tidak ada di UI), `409 run_in_progress` (masih ada run aktif).

## Galeri template

Klik **Workflow baru** membuka galeri template (preview YAML sebelum dibuat, satu klik membuat
workflow):

| Template | Isi |
| --- | --- |
| _PR Quality Gate_ | `trigger: webhook` + install → lint → test → review AI → notifikasi |
| _Nightly Bug Triage_ | `schedule` harian: pindai TODO/FIXME → agent membuat tiket → notifikasi |
| _Auto Backup + Notify_ | arsip `tar.gz` workspace ke `~/.lullaby-backups` → notifikasi |
| _Docs-to-Tickets Sync_ | baca dokumen lokal → agent memecah jadi tiket lokal |
| _Dependency Audit_ | audit dependensi mingguan → ringkasan AI → notifikasi |

YAML template ada di `web/src/lib/workflow-templates.ts` dan diuji (`parseWorkflow`) oleh
`test/workflow-webhook.test.ts`. Nama workflow dibuat unik otomatis (`… 2`, `… 3`) bila slug
sudah dipakai. Step notifikasi memakai `channel: default` — ganti ke channel yang terdaftar di
Global Settings → Notifications.

## AI step (`action: chat.completion`)

Satu completion tanpa tools. Pakai provider LLM **global** (Global Settings → LLM Providers) atau
**role** (persona + provider).

```yaml
name: ai-review
llm:
  provider: My Provider      # id atau nama provider (opsional; default provider pertama)
  model: gpt-4.1-mini        # opsional
  role: Backend              # opsional; memakai persona + provider role
steps:
  - id: review
    action: chat.completion
    with:
      system: "Kamu reviewer senior."
      prompt: |
        Ringkas risiko perubahan ini:
        ${steps.diff.output}
      temperature: 0.3
      max_tokens: 800
    output: REVIEW
  - id: post
    depends: review
    run: echo "${REVIEW}"
```

## Agent step (`action: agent`)

Loop tool-calling penuh (seperti chat Build/Plan): skills, file tools, document tools
(local/Docmost/Notion/Confluence), dan ticket tools (local + Jira/ClickUp). Write file/doc/ticket di
workflow **langsung diterapkan** (tanpa Review tab).

```yaml
name: implement-ticket
llm:
  provider: My Provider
  role: Backend
steps:
  - id: implement
    action: agent
    with:
      mode: build            # default build; opsional plan (skills only)
      skill: code-review     # opsional; alias skill_name
      prompt: |
        Implementasikan ticket berikut:
        ${steps.ticket.output}
      max_steps: 8           # 1–200, opsional; default unlimited
      variant: medium        # short | medium | long (temperature preset)
    output: RESULT
  - id: done
    depends: implement
    run: echo "${RESULT}"
```

Prompt + model dari dialog Run (param `agent`):

```yaml
name: agent-from-params
params:
  - name: TASK
    type: agent
    description: Prompt, lampiran, dan model untuk agent
steps:
  - id: run
    action: agent
    with:
      mode: build
      prompt: "${params.TASK}"
      # provider/model opsional — diisi otomatis dari pilihan di dialog
    output: RESULT
```

- `with`: sama seperti completion (`prompt`/`messages`, `system`, `provider`, `role`, `session`,
  `model`, `temperature`, `max_tokens`) plus `mode`, `skill`/`skill_name`, `variant`, `max_steps`.
- Output step = teks assistant akhir; tool calls masuk log step (`[tool] …`).
- Cancel run menghentikan loop antar round (panggilan LLM yang sedang berjalan mungkin selesai dulu).

### Sesi AI

AI/agent step bisa memilih sesi percakapan lewat `session` (top-level `llm.session` atau
`with.session`):

```yaml
llm:
  provider: My Provider
  session: review-thread
steps:
  - id: first
    action: chat.completion
    with:
      prompt: "Buat checklist review."
  - id: second
    depends: first
    action: chat.completion
    with:
      prompt: "Lanjutkan dengan risiko keamanan."
      session: review-thread
```

- Sesi disimpan per project di `workflow_sessions` + `workflow_session_messages`.
- Step dengan nama sesi yang sama akan **melanjutkan riwayat** (user/assistant), termasuk antar-run.
- `with.session` menimpa `llm.session`; tanpa `session` step bersifat stateless.
- Riwayat yang dikirim dibatasi 50 pesan terakhir; persona/system tidak disimpan di sesi.

- `output` menyimpan jawaban ke variabel; dependents bisa memakai `${NAMA}` atau
  `${steps.<id>.output}`. Shell step juga menyimpan stdout sebagai `${steps.<id>.output}`.
- Persona role dipakai sebagai system prompt default; provider role dipakai otomatis.
- Timeout mengikuti `timeout_sec` (mencakup seluruh loop agent).
- Jika provider/role/skill tidak ditemukan, step gagal dengan log yang jelas.

## Eksekusi (`src/server/workflow/runner.ts`)

- `Deno.Command` via `/bin/sh -lc` (POSIX; bukan zsh login shell), cwd workspace/step, env proses +
  workflow + step.
- Layer topologis dijalankan paralel (maks 8 per batch); retry `limit`/`interval_sec`; timeout
  `SIGTERM` → `SIGKILL` (exit 124).
- Log stdout/stderr disimpan per step (cap ±200 KB, penanda dipotong) dan di-poll UI tiap detik
  saat run berjalan.
- Cancel menghentikan child aktif; step tersisa ditandai `canceled`.
- Satu run aktif per workflow (run kedua → HTTP 409).
- Run yang masih `running` saat app restart ditandai `interrupted` (bootstrap).

## Tabel

- `workflow_runs`: snapshot YAML, path, status (`running|success|failed|canceled|interrupted`),
  trigger (`manual` | `cron` | `event:…` | `webhook`), error, timestamp.
- `workflow_run_steps`: status per step, command, exit code, log, timestamp.
- `workflow_schedules`: cron/timezone/enabled/events JSON, `next_run_at`, last run (sync dari YAML
  saat create/save).
- `workflow_webhook_secrets`: secret token webhook per workflow (ciphertext `enc:v1:`), created/
  rotated timestamp (DDL lazy di `src/db/workflow-webhooks.ts`).

## API

| Method | Path | Keterangan |
| --- | --- | --- |
| `GET`/`POST` | `/api/projects/:id/workflows` | List (file + last run + schedule) / create |
| `GET`/`PUT`/`DELETE` | `/api/projects/:id/workflows/:slug` | Detail / simpan YAML / hapus |
| `PATCH` | `/api/projects/:id/workflows/:slug/schedule` | `{ enabled }` toggle tanpa edit YAML |
| `POST` | `/api/projects/:id/workflows/:slug/run` | Mulai run → `{ runId }` (202) |
| `GET` | `/api/projects/:id/workflows/:slug/webhook` | URL webhook + status secret |
| `POST` | `/api/projects/:id/workflows/:slug/webhook-secret` | Rotate secret → `{ token, webhook }` |
| `POST` | `/api/hooks/workflows/:id/:slug` | Webhook masuk (auth token workflow) → `{ runId }` (202) |
| `GET` | `/api/projects/:id/workflow-runs?workflow=&limit=` | Riwayat run |
| `GET` | `/api/projects/:id/workflow-runs/:runId` | Detail run + steps/log |
| `POST` | `/api/projects/:id/workflow-runs/:runId/cancel` | Batalkan run aktif |

## UI

- Menu **Workflows** (activity bar) → `WorkflowPanel` di sidebar: daftar file, status run terakhir,
  recent runs, tombol **Workflow baru** (membuka galeri template `WorkflowTemplateGallery`), dan
  **Dokumentasi** (ikon buku / link) yang membuka tab **Workflow Docs** berisi panduan YAML lengkap
  di dalam aplikasi.
- Menu **Cron** → `CronPanel` + tab `Cron`: daftar jadwal, toggle enable, next/last run;
  **Dokumentasi** membuka wiki cron in-app (`wiki-cron.md`). Lihat [workflow-cron.md](workflow-cron.md).
- Tab `WorkflowTab`:
  - Editor YAML Monaco (dirty, Save)
  - Graph React Flow (node per step, edge dependency, warna status)
  - Run / Cancel, riwayat run (badge trigger cron/event), daftar step, log per step
  - Bar schedule: cron / on / next run + Switch enable
  - Bar **Webhook** (hanya bila `trigger: webhook`): URL endpoint + **Copy URL** + **Rotate secret**
    (token baru ditampilkan sekali)
- Chat/aktivitas menyaring event `workflow.step.*` agar tidak membanjiri Activity feed.

## Kode

- `src/server/workflow/parse.ts`, `store.ts`, `runner.ts`, `cron.ts`, `scheduler.ts`,
  `schedule-sync.ts`, `types.ts`
- `src/server/workflow/webhook.ts` (token/HMAC/nonce/rate-limit), `webhook-secrets.ts`
- `src/db/workflow-webhooks.ts`, `src/secrets/workflow-webhook.ts`
- `src/server/routes/workflows.ts`, `src/server/routes/workflow-hooks.ts`
- `web/src/components/WorkflowPanel.tsx`, `WorkflowTab.tsx`, `WorkflowTemplateGallery.tsx`
- `web/src/lib/workflow-status.ts`, `web/src/lib/workflow-templates.ts`
- Test: `test/workflow.test.ts`, `test/workflow-webhook.test.ts`
- Release checklist (PROD-9): `.workflows/release-checklist.yaml` + `src/server/workflow/release.ts` — lihat [release-checklist.md](release-checklist.md).

## Belum termasuk

Queue/workers, sub-DAG, human approval, step `http`/`backup`/`workflow` (`NEXT-10`), container/SSH/SQL,
retry backoff eksponensial, dan eksekusi otomatis oleh AI (chat tidak memanggil `run`).
