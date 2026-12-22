---
name: CLI LLM Providers Cursor & Antigravity
overview: Menambahkan dukungan provider CLI untuk Cursor (`cursor-agent`/`agent`) dan Google Antigravity (`agy`) langsung di konfigurasi `llm_providers` tanpa mengubah atau menghapus kapabilitas provider HTTP (OpenAI/Anthropic/Catalog/Custom) yang sudah ada, lengkap dengan eksekusi CLI-native di mode Build, mode read-only di Plan & fitur teks, serta kelanjutan sesi CLI per chat session.
todos:
  - id: schema-db-config
    content: Perluas schema Zod (IntegrationMode + LlmCliConfig), CRUD config di src/db/db.ts, kolom cli_session_id/cli_provider_id pada chat_sessions, dan serializeLlm()
    status: completed
  - id: cli-runner-module
    content: "Bangun src/server/chat/cli-provider.ts untuk Cursor CLI (cursor-agent/agent) dan Antigravity CLI (agy): argv builder, NDJSON stream-json parser, AbortSignal/timeout, testCliProvider, dan listCliProviderModels"
    status: completed
  - id: integrate-llm-and-routes
    content: Integrasikan provider CLI ke complete()/completeStream() (llm.ts), routes/llm.ts + router.ts (/api/llm/cli/models), dan testLlm() di integrations/index.ts tanpa mengubah jalur HTTP
    status: completed
  - id: integrate-chat-and-headless
    content: Tambahkan jalur CLI-native Build + git diff capture + session resume (--resume/--conversation) di agent.ts, headless.ts, dan subagent.ts
    status: completed
  - id: frontend-cli-provider-ui
    content: Bangun UI LlmCliProviderForm.tsx, tab CLI Agent di LlmCatalogCreateForm.tsx, integrasi di LlmProvidersSettings.tsx & LlmProviderModelSelect.tsx, serta kamus i18n id/en
    status: completed
  - id: tests-and-verify
    content: Tulis unit & integration test di test/llm-cli-provider.test.ts dan verifikasi penuh dengan deno task verify
    status: completed
isProject: false
---

# Integrasi Provider CLI (Cursor & Antigravity) di Konfigurasi LLM Provider

## Tujuan & Prinsip Non-Breaking

Menambahkan dua tipe provider CLI baru (`cursor-cli` dan `antigravity-cli`) ke `llm_providers` sehingga pengguna bisa memilih **Cursor CLI** (`cursor-agent` / `agent`) atau **Google Antigravity CLI** (`agy`) langsung dari **Global Settings -> LLM Providers**, Chat composer, Roles, Workflow, Doc Studio, dan fitur AI lain — **tanpa menghapus atau mengubah perilaku provider HTTP** (OpenAI, Anthropic, OpenRouter, models.dev, Custom) yang sudah ada.

## Arsitektur & Alur Eksekusi

```mermaid
flowchart TB
  UI["Global Settings & Chat Composer"] --> API["Routes: /api/llm & /api/llm/cli/models"]
  API --> DB["SQLite: llm_providers (config JSON) & chat_sessions (cli_session_id)"]

  subgraph consumers [Existing AI Consumers]
    ChatBuild["Chat Build & Workflow Agent"]
    ChatPlan["Chat Plan, Doc Studio, Breakdown, Commit, Inline Edit"]
  end

  ChatPlan --> LlmFacade["src/server/chat/llm.ts (complete & completeStream)"]
  ChatBuild --> AgentEngine["src/server/chat/agent.ts & headless.ts"]

  LlmFacade -->|"openai / anthropic"| HttpClient["Existing HTTP Providers (Unchanged)"]
  LlmFacade -->|"cursor-cli / antigravity-cli"| CliReadOnly["cli-provider.ts (Read-Only: --mode plan)"]

  AgentEngine -->|"openai / anthropic"| HttpLoop["Existing Tool Loop (Unchanged)"]
  AgentEngine -->|"cursor-cli / antigravity-cli"| CliNative["cli-provider.ts (CLI-Native Build in Workspace/Worktree)"]

  CliReadOnly --> Binaries["Local Binaries: cursor-agent / agy"]
  CliNative --> Binaries
  CliNative --> DiffCapture["Git Diff Snapshot -> ChatChange & ReviewTab & Automation"]
```

## 1. Skema, Database & Serialisasi (Backward-Compatible)

- **[src/config/schema.ts](src/config/schema.ts)**:
  - Perluas `IntegrationMode` dari `z.enum(["api", "mcp"])` menjadi `z.enum(["api", "mcp", "cli"])`.
  - Tambah `LlmCliConfig` (Zod) untuk konfigurasi opsional provider CLI: `command` (override path binary), `extraArgs` (`string[]`), `sandbox` (`"default" | "enabled" | "disabled"`), `allowEdits` (`boolean`, default `true` di mode Build), `autoApprove` (`boolean`), `timeoutSec` (default `300`, max `1800`).
  - Perluas `LlmProviderInput` agar menerima `config: LlmCliConfig.optional()`. Provider HTTP lama yang tidak mengirim `config` tetap valid seperti semula.
- **[src/db/db.ts](src/db/db.ts)**:
  - Manfaatkan kolom `llm_providers.config` yang **sudah ada** di skema (saat ini di-hardcode `'{}'` di `createLlmProvider` dan belum ikut di `updateLlmProvider`). Simpan `JSON.stringify(input.config ?? {})` pada create & update.
  - Tambah dua kolom baru di `chat_sessions` lewat `ensureColumn`: `cli_session_id TEXT` dan `cli_provider_id TEXT` (kolom legacy `cursor_agent_id` dibiarkan utuh), plus helper `updateChatSessionCliRef(sessionId, providerId, cliSessionId)`.
- **[src/server/serializers.ts](src/server/serializers.ts)**:
  - Sertakan `config` (hasil `JSON.parse(row.config)` yang sudah melewati `maskConfigSecrets`) di `serializeLlm()`.
- **[src/server/routes/llm.ts](src/server/routes/llm.ts)**:
  - Izinkan `provider: "cursor-cli"` dan `provider: "antigravity-cli"` (tetap pertahankan pesan jelas untuk nilai legacy `"cursor"` yang mengarahkan ke `"cursor-cli"`).
  - Teruskan `config` ke `createLlmProvider` / `updateLlmProvider`.
  - Tambah handler `listCliModelsHandler` (`POST /api/llm/cli/models`) untuk mengambil daftar model aktual langsung dari CLI lokal (`cursor-agent models` / `agy models`).
- **[src/server/router.ts](src/server/router.ts)**:
  - Daftarkan route `POST /api/llm/cli/models` (terjaga autentikasi sesi yang sama).

## 2. Modul Runner CLI Terpadu

- **File baru [src/server/chat/cli-provider.ts](src/server/chat/cli-provider.ts)**:
  - Helper `isCliLlmProvider(provider)`: mengenali `cursor-cli`, `antigravity-cli`, atau `mode === "cli"`.
  - Resolusi binary aman (`Deno.Command` dengan array `args` langsung, tanpa shell interpolation):
    - `cursor-cli`: `config.command` -> deteksi `cursor-agent` -> fallback `agent`.
    - `antigravity-cli`: `config.command` -> deteksi `agy` -> fallback `antigravity`.
  - Pemetaan argumen resmi hasil verifikasi CLI lokal:
    - **Cursor CLI (`cursor-agent`)**:
      - Base: `["-p", "--output-format", "stream-json", "--stream-partial-output"]`.
      - Model: `--model <provider.model>` bila diisi.
      - Workspace: `--workspace <cwd> --trust` bila ada workspace.
      - Mode: read-only (`plan` / `complete` / `completeStream`) memakai `--mode plan` (atau `--mode ask` bila tanpa workspace); Build mode mengizinkan edit dengan `--force` atau `--auto-review` sesuai `config`, plus `--sandbox enabled|disabled` bila dikonfigurasi.
      - Session resume: `--resume <cliSessionId>`.
      - Auth: injeksi env `CURSOR_API_KEY` hanya jika `provider.api_key` diisi; jika kosong, CLI memakai sesi login lokal (`agent login`). Optional `--endpoint <baseUrl>` bila diisi.
    - **Antigravity CLI (`agy`)**:
      - Base: `["-p", "--output-format", "stream-json"]`, `--print-timeout <timeoutSec>s`.
      - Model: `--model <provider.model>` bila diisi.
      - Effort: `--effort low|medium|high` dipetakan dari `ChatVariant` / temperature.
      - Mode: read-only memakai `--mode plan`; Build mode memakai `--mode accept-edits` (+ optional `--dangerously-skip-permissions` & `--sandbox` sesuai `config`).
      - Structured output: `--json-schema` bila pemanggil menyertakan skema / `jsonMode`.
      - Session resume: `--conversation <cliSessionId>`.
      - Workspace: `cwd = workspace`.
  - Parser NDJSON `stream-json` toleran:
    - Mengekstrak potongan teks (`delta` -> `onDelta`), teks akhir, ringkasan tool/aktivitas (`onToolStep`), `sessionId`/`conversationId` untuk resume, dan `usage` bila tersedia; fallback aman ke teks biasa jika format baris non-JSON.
  - Lifecycle & keamanan:
    - Dukungan `AbortSignal` (`SIGTERM` lalu `SIGKILL` setelah grace period), timeout per eksekusi, batas ukuran output, dan redaksi API key dari error log.
  - Health check & model discovery:
    - `testCliProvider(cfg)`: cek keberadaan binary + `--version` / `cursor-agent status` (Cursor) atau `agy models` (Antigravity), mengembalikan `TestResult` dengan versi & status login.
    - `listCliProviderModels(cfg)`: parse output `cursor-agent models` / `agy models` menjadi daftar `{ id, label }`.

## 3. Integrasi ke Seluruh Fitur AI yang Sudah Ada

- **[src/server/chat/llm.ts](src/server/chat/llm.ts)**:
  - Di `complete()` dan `completeStream()`: jika `isCliLlmProvider(provider)`, delegasikan ke `completeCli()` / `completeCliStream()` (mode read-only).
  - Fitur yang otomatis langsung mendukung Cursor CLI & Antigravity CLI tanpa modifikasi pemanggil: **Doc Studio** (streaming), **PRD -> Epic Breakdown**, **Git Commit Message**, **PR Title/Body**, **Inline AI Edit**, **Workflow `chat.completion`**.
  - Perluas `CompleteOptions` dengan field opsional `effort?: "low" | "medium" | "high"` dan `cliSessionId?: string`.
- **[src/server/chat/agent.ts](src/server/chat/agent.ts)**:
  - Tambah jalur `runCliChatTurn(run)` di dalam `advance()` khusus saat `isCliLlmProvider(run.provider)` (jalur provider HTTP sama sekali tidak disentuh):
    - Ambil `cli_session_id` dari `chat_sessions` jika `cli_provider_id === run.provider.id`; jika sesi sudah ada, kirim pesan user terakhir + konteks baru (mention/skill) dengan `--resume`/`--conversation`. Jika resume gagal (sesi kedaluwarsa/hilang), reset `cli_session_id` dan fallback otomatis 1x dengan riwayat percakapan Lullaby.
    - **Mode Plan**: jalankan CLI read-only (`--mode plan`), stream langkah & output ke `emitChatStep()`, simpan `cli_session_id` baru.
    - **Mode Build (CLI-native)**: jalankan CLI di `run.workspace` (otomatis mendukung **isolated Git worktree** saat aktif), ambil snapshot status/diff Git sebelum eksekusi dan hitung perubahan setelah eksekusi (`captureCliWorkspaceChanges`) untuk mengisi `run.changes` dan deferred `pendingChanges` sehingga **Chat changes**, **ReviewTab**, `scheduleSkillLearn()`, dan **Automation** (`notifyAutomationAfterRun`) tetap bekerja konsisten.
- **[src/server/chat/headless.ts](src/server/chat/headless.ts)** & **[src/server/chat/subagent.ts](src/server/chat/subagent.ts)**:
  - Jika `isCliLlmProvider(input.provider)`, jalankan via `runCliAgent()` di workspace/worktree target dan kembalikan `HeadlessAgentResult` (`message`, `toolLog`, `filesTouched`, `canceled`). Dengan ini **Workflow `agent` step**, **Role** yang diikat ke Cursor/Antigravity, dan **`spawn_agent`** langsung kompatibel.
- **[src/integrations/index.ts](src/integrations/index.ts)**:
  - Di `testLlm()`: delegasikan `cursor-cli` / `antigravity-cli` ke `testCliProvider()` (tidak mewajibkan `baseUrl`).

## 4. Antarmuka Pengguna (Global Settings & Chat)

- **[web/src/lib/api.ts](web/src/lib/api.ts)**:
  - Tambah `config?: LlmCliConfig` pada `LlmProvider` & `LlmProviderPayload`, plus fungsi `fetchCliProviderModels(payload)`.
- **File baru [web/src/components/llm/LlmCliProviderForm.tsx](web/src/components/llm/LlmCliProviderForm.tsx)**:
  - Form khusus provider CLI untuk create & edit:
    - Preset pilihan: **Cursor CLI (`cursor-agent`)** dan **Antigravity CLI (`agy`)**.
    - Field: Name, Model (input + tombol **Ambil model dari CLI**), API Key opsional (dengan catatan bisa pakai sesi login CLI lokal), Binary Path override (default auto-detect), opsi Build mode (izin edit & sandbox), timeout, tombol **Save**, **Test Connection**, dan **Delete**.
- **[web/src/components/llm/LlmCatalogCreateForm.tsx](web/src/components/llm/LlmCatalogCreateForm.tsx)**:
  - Tambah tab ke-3 **`CLI Agent`** di sebelah tab **`Catalog`** dan **`Custom`** yang sudah ada (tab lama tidak diubah).
- **[web/src/components/LlmProvidersSettings.tsx](web/src/components/LlmProvidersSettings.tsx)**:
  - Untuk provider bertipe `cursor-cli` / `antigravity-cli`: tampilkan badge `CLI` di header collapsible dan render `LlmCliProviderForm` (skip `ProviderModelPicker` katalog HTTP). Provider HTTP tetap memakai `ProviderModelPicker` + `LlmProviderForm` seperti sebelumnya.
- **[web/src/components/LlmProviderModelSelect.tsx](web/src/components/LlmProviderModelSelect.tsx)**:
  - Tampilkan label/indikator ringan `(CLI)` pada item provider CLI agar mudah dibedakan dari provider HTTP di composer Chat dan dropdown Role.
- **[web/src/lib/i18n/messages/id/settings.ts](web/src/lib/i18n/messages/id/settings.ts)** & **[web/src/lib/i18n/messages/en/settings.ts](web/src/lib/i18n/messages/en/settings.ts)**:
  - Tambah key i18n identik untuk kedua bahasa (dijaga otomatis oleh `web/src/lib/i18n.test.ts`).

## 5. Pengujian & Verifikasi

- **File baru [test/llm-cli-provider.test.ts](test/llm-cli-provider.test.ts)**:
  - Uji pembangun argumen `cursor-cli` dan `antigravity-cli` (Plan vs Build, effort, sandbox, resume, env `CURSOR_API_KEY` tanpa membocorkan secret).
  - Uji parser `stream-json` NDJSON (delta teks, tool steps, session ID, usage, fallback non-JSON).
  - Uji end-to-end dengan stub CLI executable (mock script): `complete()`, `completeStream()`, `testCliProvider()`, `listCliProviderModels()`, cancellation `AbortSignal`, dan fallback otomatis saat `--resume` gagal.
  - Uji regresi `createLlmProvider` / `updateLlmProvider` / `serializeLlm` memastikan provider OpenAI & Anthropic eksisting tetap berjalan identik.
- **Verifikasi penuh**: jalankan `deno task verify` (`build`, `check`, `lint`, `fmt --check`, `test:coverage`, `typecheck:web`, `test:web`).
