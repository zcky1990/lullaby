# Rencana Implementasi: AI Multi-Agent SDLC Orchestrator di Lullaby (`deno-app`)

> Plan implementasi PRD **AI Multi-Agent SDLC Orchestrator v1.0** sebagai evolusi langsung di atas
> arsitektur Lullaby (`deno-app`: Deno + React 19 + SQLite + Workflow DAG + Git Worktree). Disusun:
> 22 Desember 2026.

---

## 1. Ringkasan Eksekutif & Gap Analysis

Alih-alih membangun ulang platform dari nol (Rails + Vue + Dagu + PostgreSQL + Redis seperti pada
rekomendasi generik PRD §16), Lullaby (`deno-app`) **sudah memiliki ~60% fondasi infrastruktur**
yang dibutuhkan PRD: workflow DAG engine, isolasi Git worktree per agent run, isolate terminal,
integrasi Jira/Docmost/GitHub PR, PRD→task breakdown, automated test runner, dan release checklist.

Fokus implementasi adalah membangun **lapisan orkestrasi multi-agent** yang provider-agnostic di
atas fondasi tersebut:

| Modul PRD                            | Fondasi Lullaby yang Sudah Ada                                                                                                                     | Gap yang Perlu Dibangun                                                                                                                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5.1 Centralized Agent Management** | `llm_providers`, `roles`, built-in `runHeadlessAgent` (`src/server/chat/headless.ts`)                                                              | Registry coding agents eksternal (`coding_agents`), interface `AgentAdapter` standar, adapter **Cursor CLI**, **OpenHands**, **Antigravity**, **Built-in**, health check, lifecycle session |
| **5.2 Coordinator Agent**            | PRD→Epic/Task breakdown JSON + validasi DAG (`src/tickets/breakdown.ts`, `src/tickets/graph.ts`), `buildProjectContextPrompt`                      | Coordinator yang menganalisis repo + tiket/PRD, menghasilkan DAG subtask lengkap dengan `owned_paths`, kapabilitas target, & validasi konflik file                                          |
| **5.3 Task Dependency Management**   | Workflow layers paralel, router/loop, retry, timeout, cancel (`src/server/workflow/runner.ts`)                                                     | Engine state machine `orchestrator_runs` + `orchestrator_tasks`, **Human Approval Gate (HITL)**, pause/resume, conditional branching per hasil test/review                                  |
| **5.4 Agent Scheduler**              | —                                                                                                                                                  | Scheduler berbasis kapabilitas, bahasa/tool, availability, beban aktif, biaya/model, file-ownership serialization, & manual override                                                        |
| **5.5 Workspace Manager**            | Git worktree per run (`src/server/chat/worktree.ts`, `src/integrations/git-worktree.ts`), isolate terminal (`src/server/chat/terminal-isolate.ts`) | Lifecycle worktree terikat ke `task_id` + integration branch, **Docker sandbox runtime opsional** (resource limits, network policy, auto cleanup)                                           |
| **5.6 Agent Communication**          | SSE event bus (`src/server/bus.ts`), tabel `events` (`src/db/db.ts`)                                                                               | Skema `NormalizedAgentEvent` lintas provider, tabel `agent_events` persisten, bus feedback antar-task (test failure / review findings → coding agent)                                       |
| **5.7 Automated Testing**            | Auto-detect & run tests (`src/server/tests/detect.ts`, `src/server/routes/tests.ts`)                                                               | Konfigurasi `test_pipeline` per project (lint/typecheck/unit/security/custom shell), **loop otomatis test-fail → feedback ke agent → retry dengan cap & eskalasi**                          |
| **5.8 Code Review Agent**            | `/code-review` (`src/server/code-review.ts`) + `ReviewTab`                                                                                         | Independent Review Agent terstruktur (output JSON `approved` / `changes_requested` + `issues[]`), aturan **anti self-approval** (reviewer ≠ author), loop perbaikan otomatis                |
| **5.9 GitHub Integration & Merge**   | `src/integrations/github.ts`, `src/server/routes/github-pr.ts`, `src/integrations/git.ts`                                                          | Multi-branch **Code Integrator** (merge N task branches ke integration branch, deteksi konflik via `git merge-tree`/`--no-commit`, re-run test pasca-merge, PR create/update/monitor)       |
| **5.10 Jira Integration**            | `src/integrations/jira.ts`, `src/server/automation.ts`, `src/tickets/status.ts`                                                                    | Mapping status Jira ↔ stage orchestrator yang configurable, auto-comment ringkasan eksekusi, tautan PR, baca linked issues & acceptance criteria                                            |
| **5.11 Docmost Integration**         | `src/integrations/docmost.ts`, `DocumentPanel`                                                                                                     | Filter status **Approved PRD** sebagai gerbang default eksekusi otonom, ekstraksi acceptance criteria, traceability link PRD ↔ Jira ↔ Orchestrator Run ↔ PR                                 |
| **5.12 Release Preparation**         | `src/server/workflow/release.ts`, `.workflows/release-checklist.yaml`                                                                              | Generator release artifact pasca-review (release notes, deteksi migrasi DB & perubahan env var, deployment checklist, release candidate PR/tag, approval wajib sebelum deploy)              |
| **6. Dashboard (6.1–6.4)**           | `WorkflowTab` (React Flow), `WorktreePanel`, `ReportsDialog`, `GitPrInbox`                                                                         | Modul UI **Orchestrator** terpusat: Overview KPI, Agent Monitoring detail page, Interactive DAG Workflow Visualization (pause/resume/retry/approve), Task Detail Drawer                     |
| **8 & 9. Security & Self-Hosted**    | `src/secrets/` (AES-256-GCM), session token cookie, `--daemon` mode                                                                                | Docker sandbox isolation, RBAC ringan untuk mode multi-user self-hosted, Docker Compose deployment, OpenTelemetry (OTLP) exporter opsional                                                  |

---

## 2. Keputusan Arsitektur Kunci (Menjawab PRD §15)

| #  | Pertanyaan PRD §15                                  | Keputusan Arsitektur di `deno-app`                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | Coordinator memakai LLM dedikasi atau coding agent? | **LLM global terkonfigurasi** (`llm_providers` + optional `roleId`) lewat `complete()` dengan structured JSON output + validasi DAG ketat (mengikuti pola `src/tickets/breakdown.ts`). Sebelum decompose, Coordinator boleh menjalankan fase _Read-Only Repo Exploration_ lewat agent read-only (`find_files`/`search_files`/`read_file`) agar tidak menebak struktur repo.                                                                                                               |
| 2  | Dagu atau workflow engine internal?                 | **Workflow & Orchestrator Engine internal di Deno** (`src/server/orchestrator/engine.ts`) yang berbagi primitives dengan `src/server/workflow/runner.ts` (topological layers, retry, timeout, SSE). Ini menghilangkan kebutuhan deploy Dagu + Redis + PostgreSQL untuk MVP self-hosted, sambil tetap mempertahankan kontrak DAG YAML yang mudah di-export ke Dagu bila dibutuhkan di masa depan.                                                                                          |
| 3  | Protokol komunikasi adapter (HTTP / CLI / stream)?  | **Hybrid per kapabilitas resmi tiap agent**, dibungkus satu interface `AgentAdapter`:<br>• **Built-in Lullaby Agent**: in-process (`runHeadlessAgent`)<br>• **Cursor Agent / Claude Code / Antigravity**: CLI subprocess dengan streaming JSON/NDJSON stdout + exit code + cancel via `SIGTERM`/`SIGKILL`<br>• **OpenHands**: HTTP REST API + SSE/event polling terhadap server/container OpenHands.                                                                                      |
| 4  | Bagaimana sesi bertahan saat worker/app restart?    | Seluruh state (`orchestrator_runs`, `orchestrator_tasks`, `agent_sessions`, `approval_requests`) disimpan di **SQLite WAL**. Saat `bootstrapBackground()` berjalan, `reconcileInterruptedOrchestratorRuns()` memeriksa sesi `running`: jika adapter mendukung `getStatus(externalSessionId)` (mis. OpenHands HTTP), re-attach; jika subprocess lokal mati, tandai task `interrupted` dengan tombol **Resume / Retry** otomatis atau manual (tanpa mengulang task yang sudah `completed`). |
| 5  | Sinkronisasi & integrasi Git worktree?              | Setiap `orchestrator_run` membuat **integration branch** (`orch/<ticket-or-slug>-<shortId>`) dari `default_branch`. Setiap subtask mendapat worktree sendiri (`{appDataDir}/agent-worktrees/<project>/orch-<runId>-<taskId>`) bercabang dari integration branch / commit dependency terakhir. Setelah layer selesai, `integrator.ts` me-merge branch task secara berurutan ke integration branch dan menjalankan ulang test pipeline.                                                     |
| 6  | Resolusi file ownership & konflik paralel?          | Coordinator wajib mengisi `owned_paths: string[]` (file/direktori perkiraan) pada setiap subtask. `scheduler.ts` memeriksa irisan path: jika dua task siap paralel tetapi `owned_paths`-nya tumpang tindih, scheduler otomatis men-**serialize** keduanya (task berprioritas lebih tinggi jalan lebih dulu, task kedua re-branch dari hasil merge pertama).                                                                                                                               |
| 7  | Manajemen autentikasi provider?                     | Semua API key / token adapter disimpan terenkripsi `enc:v1:` lewat `src/secrets/fields.ts` (sama seperti `llm_providers.api_key` dan `project_integrations.config`), di-mask untuk frontend, dan disuntikkan via env proses/container hanya saat sesi berjalan — tidak pernah ditulis ke workspace repo.                                                                                                                                                                                  |
| 8  | Pengumpulan usage & biaya?                          | Setiap `AgentAdapter` menormalisasi `usage` (`inputTokens`, `outputTokens`, `costUsd`, `model`) dalam event `usage_reported`. Untuk provider yang tidak melaporkan `costUsd`, dihitung memakai tabel harga `src/llm/catalog.ts`. Agregasi per task, per agent, dan per workflow ditampilkan di dashboard.                                                                                                                                                                                 |
| 9  | Enforcing Docker isolation?                         | `WorkspaceManager` mendukung dua runtime profile per project: `local-worktree` (default ringan untuk desktop dev, memakai `terminal-isolate.ts`) dan `docker` (container ephemeral: `--rm`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--cpus`, `--memory`, `--pids-limit`, `--network=none` atau proxy allowlist, bind-mount **hanya** direktori worktree task).                                                                                                             |
| 10 | Pencegahan infinite retry loop?                     | Guard berlapis yang tidak bisa dilewati agent:<br>• `maxTaskRetries` (default `2`)<br>• `maxTestFixIterations` (default `3`)<br>• `maxReviewIterations` (default `2`)<br>• `taskTimeoutSec` (default `900`) & `runTimeoutSec` (default `7200`)<br>• Opsional `maxBudgetUsd` per run.<br>Melewati batas mana pun otomatis memindahkan run ke `blocked` / `needs_human_review` + kirim notifikasi.                                                                                          |

---

## 3. Arsitektur Sistem & Struktur Modul

### 3.1 Diagram Alur Arsitektur

```mermaid
flowchart TB
  UI[Web Dashboard - React 19\nOrchestrator / Agents / DAG / Approvals] -->|HTTP + SSE| API[Deno Routes\nroutes/agents.ts & routes/orchestrator.ts]
  API --> ENG[Orchestrator Engine\nsrc/server/orchestrator/engine.ts]

  subgraph Context[Context & Planning]
    DOC[Docmost / Local PRD] --> COORD[Coordinator Agent]
    JIRA[Jira / Local Ticket] --> COORD
    REPO[Repo Context & Rules] --> COORD
  end

  ENG --> COORD
  COORD -->|Validated Task DAG| SCHED[Agent Scheduler\nCapability + Workload + File Ownership]

  subgraph Adapters[Provider-Agnostic Agent Adapters]
    A0[Built-in Lullaby Adapter]
    A1[Cursor CLI Adapter]
    A2[OpenHands Adapter]
    A3[Antigravity Adapter]
  end

  SCHED --> Adapters
  Adapters --> WS[Workspace Manager\nGit Worktree + Optional Docker Sandbox]
  Adapters -->|NormalizedAgentEvent| BUS[Event Store + SSE Bus]

  WS --> INT[Code Integrator\nMerge + Conflict Check]
  INT --> TEST[Automated Test Pipeline\nTest -> Fail Feedback -> Fix Loop]
  TEST --> REV[Independent Review Agent\nNon-Self-Approval + Fix Loop]
  REV --> GATE[Human Approval Gate]
  GATE --> PR[GitHub PR + Jira Sync]
  PR --> REL[Release Preparation\nNotes, Migration/Env Diff, Tag/RC]
```

### 3.2 Struktur File Baru di Repo

Mengikuti pola modul mandiri di `main.ts` (seperti `routes/tests.ts`, `routes/worktrees.ts`,
`routes/github-pr.ts`) agar `src/server/router.ts` tetap ramping:

- **Database & Schema**
  - `src/db/orchestrator.ts` — DDL + migrasi + query terparameterisasi untuk semua entitas
    orchestrator
  - `src/config/schema_orchestrator.ts` — Zod schemas untuk agent config, DAG plan, test pipeline,
    approval, review output, status mapping Jira
- **Backend Orchestrator Core (`src/server/orchestrator/`)**
  - `types.ts` — kontrak domain (`AgentAdapter`, `NormalizedAgentEvent`, `TaskPlan`,
    `OrchestratorState`)
  - `events.ts` — normalizer event + persistensi ke `agent_events` + publish SSE
  - `adapters/registry.ts` — factory & registry adapter berdasarkan `adapter_type`
  - `adapters/builtin.ts` — adapter memakai `runHeadlessAgent` Lullaby
  - `adapters/cursor.ts` — adapter Cursor Agent CLI (resmi/headless)
  - `adapters/openhands.ts` — adapter OpenHands HTTP/CLI
  - `adapters/antigravity.ts` — adapter Google Antigravity CLI/API
  - `coordinator.ts` — pengumpulan konteks (Jira + Docmost + `AGENTS.md` + repo tree) & dekomposisi
    task DAG
  - `scheduler.ts` — pemilihan agent, pelacakan kapasitas, deteksi overlap `owned_paths`, manual
    override
  - `workspace.ts` — ekstensi di atas `src/server/chat/worktree.ts` untuk `task_workspaces` +
    integration branch
  - `docker-runtime.ts` — runner Docker terisolasi dengan resource/network limits & cleanup
  - `integrator.ts` — merge branch task secara topologis, deteksi & laporan konflik, re-test
    pasca-merge
  - `test-loop.ts` — eksekusi `test_pipeline` per project + loop umpan balik ke coding agent
  - `review-agent.ts` — review independen terstruktur (aturan reviewer ≠ author) + loop perbaikan
  - `release-prep.ts` — ekstensi di atas `src/server/workflow/release.ts` (deteksi migrasi, diff
    `.env`, checklist, RC PR/tag)
  - `jira-sync.ts` — sinkronisasi status stage ↔ Jira, komentar progres, tautan PR
  - `docmost-context.ts` — ambil PRD berstatus approved & ekstrak acceptance criteria
  - `engine.ts` — state machine lengkap lifecycle PRD §7 + startup reconciliation
  - `otel.ts` — exporter OpenTelemetry (OTLP HTTP) opsional untuk span/metric eksekusi
- **HTTP Routes (dimount di `main.ts`)**
  - `src/server/routes/agents.ts` — CRUD `/api/agents`, test/health check, daftar sesi & event per
    agent
  - `src/server/routes/orchestrator.ts` — `/api/projects/:id/orchestrator/*` (start run, list/detail
    runs, pause/resume/cancel, retry task, reassign agent, approve/reject gate, logs/events, diff,
    PR, release prep, project orchestrator config)
- **Frontend (`web/src/`)**
  - `web/src/lib/orchestrator-api.ts` — typed API client + SSE subscriber
  - `web/src/lib/i18n/messages/{id,en}/orchestrator.ts` — kamus i18n identik `id`/`en`
  - `web/src/components/orchestrator/OrchestratorPanel.tsx` — side panel `<aside>` (daftar run
    aktif/riwayat, filter status, tombol **New Autonomous Run**)
  - `web/src/components/orchestrator/OrchestratorDashboardTab.tsx` — tab utama dengan sub-view:
    **Overview**, **Workflow DAG**, **Agents**, **Approvals**
  - `web/src/components/orchestrator/WorkflowGraphView.tsx` — grafik DAG interaktif memakai
    `@xyflow/react` (sudah terpasang untuk `WorkflowTab`) dengan node status real-time, klik node →
    Task Detail
  - `web/src/components/orchestrator/TaskDetailDrawer.tsx` — detail tiket asal, agent, workspace,
    logs streaming, Git diff, hasil test, review findings, tautan PR, aksi retry/reassign
  - `web/src/components/orchestrator/AgentMonitorView.tsx` — daftar & halaman detail per agent
    (status, sesi aktif, tool history, logs, usage/cost, error history)
  - `web/src/components/orchestrator/StartRunDialog.tsx` — pilih sumber (Jira ticket / Local ticket
    / Docmost Approved PRD), mode approval, override agent
  - `web/src/components/OrchestratorSettings.tsx` — Project Settings collapsible: `test_pipeline`,
    runtime (`local-worktree` vs `docker`), Jira status mapping, approval gates, budget & retry
    limits
  - `web/src/components/AgentRegistrySettings.tsx` — Global Settings → **Coding Agents** (registrasi
    Cursor / OpenHands / Antigravity / Built-in, kredensial terenkripsi, capabilities, concurrency
    limit, test connection)

---

## 4. Desain Data Model (SQLite `src/db/orchestrator.ts`)

Seluruh tabel dibuat lewat `ensureOrchestratorTables()` saat startup, memakai
`FOREIGN KEY ... ON DELETE CASCADE`, dan ikut di-export/import oleh `src/server/backup.ts`:

```sql
-- 1. Centralized Agent Registry (Global)
CREATE TABLE IF NOT EXISTS coding_agents (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  provider        TEXT NOT NULL,          -- 'builtin' | 'cursor' | 'openhands' | 'antigravity' | 'claude_code'
  adapter_type    TEXT NOT NULL,          -- 'in_process' | 'cli' | 'http'
  capabilities    TEXT NOT NULL DEFAULT '[]', -- JSON array: ['explore','backend','frontend','refactor','test','review']
  languages       TEXT NOT NULL DEFAULT '[]', -- JSON array opsional
  max_concurrency INTEGER NOT NULL DEFAULT 2,
  status          TEXT NOT NULL DEFAULT 'idle', -- 'idle' | 'busy' | 'offline' | 'error'
  enabled         INTEGER NOT NULL DEFAULT 1,
  config          TEXT NOT NULL DEFAULT '{}',   -- terenkripsi untuk apiKey/token via encryptConfigSecrets
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Orchestrator Runs (1 run = 1 SDLC lifecycle dari Jira/PRD -> PR/Release)
CREATE TABLE IF NOT EXISTS orchestrator_runs (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_type         TEXT NOT NULL,      -- 'jira' | 'local_ticket' | 'docmost' | 'manual'
  source_ref          TEXT,               -- mis. 'PROJ-123' atau docmost pageId
  docmost_page_id     TEXT,
  jira_issue_key      TEXT,
  title               TEXT NOT NULL,
  requirement_text    TEXT NOT NULL,
  status              TEXT NOT NULL,      -- 'pending' | 'analyzing' | 'decomposing' | 'awaiting_approval'
                                          -- | 'executing' | 'integrating' | 'testing' | 'reviewing'
                                          -- | 'pr_open' | 'preparing_release' | 'completed'
                                          -- | 'paused' | 'blocked' | 'failed' | 'canceled'
  current_stage       TEXT NOT NULL DEFAULT 'requirement_received',
  base_branch         TEXT,
  integration_branch  TEXT,
  plan_json           TEXT,               -- output tervalidasi Coordinator
  config_json         TEXT NOT NULL DEFAULT '{}', -- snapshot approval/retry/runtime policy
  total_input_tokens  INTEGER NOT NULL DEFAULT 0,
  total_output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd  REAL NOT NULL DEFAULT 0,
  error               TEXT,
  started_at          TEXT,
  completed_at        TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. Subtasks dalam DAG
CREATE TABLE IF NOT EXISTS orchestrator_tasks (
  id                 TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  task_key           TEXT NOT NULL,       -- mis. 'TASK-001'
  parent_task_id     TEXT REFERENCES orchestrator_tasks(id) ON DELETE SET NULL,
  name               TEXT NOT NULL,
  description        TEXT NOT NULL,
  task_kind          TEXT NOT NULL DEFAULT 'implement', -- 'explore'|'implement'|'test'|'review'|'integrate'|'release'
  assigned_agent_id  TEXT REFERENCES coding_agents(id) ON DELETE SET NULL,
  preferred_provider TEXT,
  priority           TEXT NOT NULL DEFAULT 'medium', -- 'low'|'medium'|'high'|'urgent'
  status             TEXT NOT NULL DEFAULT 'pending', -- 'pending'|'queued'|'running'|'awaiting_approval'
                                                      -- |'completed'|'failed'|'blocked'|'canceled'|'interrupted'
  dependencies_json  TEXT NOT NULL DEFAULT '[]',      -- JSON array of task_key
  owned_paths_json   TEXT NOT NULL DEFAULT '[]',      -- JSON array of glob/dir untuk cegah konflik
  modified_files_json TEXT NOT NULL DEFAULT '[]',
  attempt            INTEGER NOT NULL DEFAULT 0,
  max_attempts       INTEGER NOT NULL DEFAULT 2,
  summary            TEXT,
  error              TEXT,
  started_at         TEXT,
  completed_at       TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (run_id, task_key)
);

-- 4. Isolated Workspaces per Task
CREATE TABLE IF NOT EXISTS task_workspaces (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id          TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  task_id         TEXT NOT NULL REFERENCES orchestrator_tasks(id) ON DELETE CASCADE,
  runtime_mode    TEXT NOT NULL DEFAULT 'local-worktree', -- 'local-worktree' | 'docker'
  repository_path TEXT NOT NULL,
  branch_name     TEXT NOT NULL,
  base_ref        TEXT,
  head_ref        TEXT,
  container_id    TEXT,
  status          TEXT NOT NULL DEFAULT 'creating', -- 'creating'|'ready'|'in_use'|'merged'|'conflict'|'cleaned'|'failed'
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  cleaned_at      TEXT
);

-- 5. Agent Sessions (1 task bisa punya >1 session akibat retry / test-fix / review-fix)
CREATE TABLE IF NOT EXISTS agent_sessions (
  id                  TEXT PRIMARY KEY,
  run_id              TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  task_id             TEXT NOT NULL REFERENCES orchestrator_tasks(id) ON DELETE CASCADE,
  agent_id            TEXT NOT NULL REFERENCES coding_agents(id) ON DELETE RESTRICT,
  workspace_id        TEXT REFERENCES task_workspaces(id) ON DELETE SET NULL,
  external_session_id TEXT,
  status              TEXT NOT NULL DEFAULT 'starting', -- 'starting'|'running'|'completed'|'failed'|'canceled'|'timeout'|'interrupted'
  input_tokens        INTEGER NOT NULL DEFAULT 0,
  output_tokens       INTEGER NOT NULL DEFAULT 0,
  cost_usd            REAL NOT NULL DEFAULT 0,
  exit_code           INTEGER,
  error               TEXT,
  started_at          TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at            TEXT
);

-- 6. Normalized Agent Events (audit log & live stream)
CREATE TABLE IF NOT EXISTS agent_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    TEXT NOT NULL UNIQUE,
  run_id      TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  task_id     TEXT REFERENCES orchestrator_tasks(id) ON DELETE CASCADE,
  session_id  TEXT REFERENCES agent_sessions(id) ON DELETE CASCADE,
  agent_id    TEXT,
  agent_name  TEXT,
  event_type  TEXT NOT NULL, -- 'session_started'|'reasoning_summary'|'tool_started'|'tool_completed'
                             -- |'file_changed'|'command_output'|'question'|'approval_requested'
                             -- |'usage_reported'|'test_result'|'review_result'|'error'|'session_completed'
  payload     TEXT NOT NULL DEFAULT '{}',
  timestamp   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 7. Code Review Records
CREATE TABLE IF NOT EXISTS task_reviews (
  id                TEXT PRIMARY KEY,
  run_id            TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  task_id           TEXT REFERENCES orchestrator_tasks(id) ON DELETE CASCADE,
  iteration         INTEGER NOT NULL DEFAULT 1,
  reviewer_agent_id TEXT REFERENCES coding_agents(id) ON DELETE SET NULL,
  author_agent_ids  TEXT NOT NULL DEFAULT '[]', -- guard anti self-approval
  status            TEXT NOT NULL,              -- 'approved' | 'changes_requested' | 'failed'
  findings_json     TEXT NOT NULL DEFAULT '[]', -- [{ severity, file, line?, description, suggestion? }]
  summary           TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 8. Pull Requests & Release Artifacts
CREATE TABLE IF NOT EXISTS orchestrator_prs (
  id                   TEXT PRIMARY KEY,
  run_id               TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  repository           TEXT NOT NULL,
  pr_number            INTEGER,
  url                  TEXT,
  head_branch          TEXT NOT NULL,
  base_branch          TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'open', -- 'open'|'merged'|'closed'|'draft'
  release_notes_md     TEXT,
  release_checklist_json TEXT,
  release_tag          TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 9. Human Approval Gates (HITL)
CREATE TABLE IF NOT EXISTS approval_requests (
  id          TEXT PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  task_id     TEXT REFERENCES orchestrator_tasks(id) ON DELETE CASCADE,
  stage       TEXT NOT NULL, -- 'plan' | 'sensitive_command' | 'integration' | 'pr_create' | 'release'
  title       TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected' | 'expired'
  decided_by  TEXT,
  comment     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at  TEXT
);
```

Indeks wajib: `(run_id, status)` pada `orchestrator_tasks`, `(run_id, id)` & `(session_id, id)` pada
`agent_events`, `(run_id, status)` pada `approval_requests`, serta `(agent_id, status)` pada
`agent_sessions`.

---

## 5. Kontrak `AgentAdapter` & Normalized Event Protocol

### 5.1 Interface TypeScript (`src/server/orchestrator/types.ts`)

Padanan langsung dari PRD §5.1 dengan dukungan streaming event & cancellation:

```ts
export type AgentProvider = "builtin" | "cursor" | "openhands" | "antigravity" | "claude_code";

export interface AgentSessionHandle {
  sessionId: string;
  externalSessionId?: string;
}

export interface StartSessionInput {
  runId: string;
  taskId: string;
  taskKey: string;
  instruction: string;
  contextMarkdown: string;
  workspacePath: string;
  branchName: string;
  runtimeMode: "local-worktree" | "docker";
  containerId?: string;
  timeoutSec: number;
  env?: Record<string, string>;
  onEvent: (event: NormalizedAgentEvent) => Promise<void> | void;
  signal: AbortSignal;
}

export interface AgentAdapter {
  readonly provider: AgentProvider;
  healthCheck(
    config: Record<string, unknown>,
  ): Promise<{ ok: boolean; version?: string; error?: string }>;
  startSession(
    input: StartSessionInput,
    config: Record<string, unknown>,
  ): Promise<AgentSessionHandle>;
  sendMessage(sessionId: string, message: string): Promise<void>;
  getStatus(
    sessionId: string,
  ): Promise<{ status: SessionStatus; summary?: string; error?: string }>;
  getEvents(sessionId: string, afterEventId?: string): Promise<NormalizedAgentEvent[]>;
  stopSession(sessionId: string, reason?: string): Promise<void>;
}
```

### 5.2 Strategi Integrasi Tiap Coding Agent (Tanpa Scraping UI)

1. **`BuiltinAgentAdapter` (Phase 1 — Zero External Setup)**
   - Membungkus `runHeadlessAgent` (`src/server/chat/headless.ts`) dengan workspace diarahkan ke
     `task_workspaces.repository_path`.
   - Memastikan seluruh end-to-end orchestrator langsung bisa diuji dan dipakai meski user belum
     menginstal agent eksternal.
2. **`CursorCliAdapter` (Phase 1)**
   - Menjalankan Cursor Agent CLI resmi dalam mode non-interaktif/headless dengan output JSON stream
     (`cwd = workspacePath`), memetakan event tool/assistant ke `NormalizedAgentEvent`.
   - Konfigurasi: path binary (default deteksi `cursor-agent` / `agent`), API key terenkripsi, model
     default, flag mode (plan/read-only vs edit).
3. **`OpenHandsAdapter` (Phase 1)**
   - Terhubung ke OpenHands headless CLI atau OpenHands REST API (`baseUrl`, `apiKey`, `runtime`).
   - Cocok untuk tugas automated testing & eksekusi terisolasi; mendukung `external_session_id`
     untuk status polling pasca-restart.
4. **`AntigravityAdapter` (Phase 2)**
   - Menggunakan CLI/API resmi Google Antigravity dengan parser event yang memetakan output ke
     `NormalizedAgentEvent`, mendukung peran refactoring kompleks dan independent code review.
5. **Ekstensibilitas (`ClaudeCodeAdapter` & Adapter Masa Depan)**
   - Cukup mendaftarkan implementasi `AgentAdapter` baru di `adapters/registry.ts` + Zod config
     schema tanpa menyentuh `engine.ts`, `coordinator.ts`, atau `scheduler.ts`.

### 5.3 Normalized Event Protocol (PRD §5.6)

```ts
export interface NormalizedAgentEvent {
  event_id: string;
  run_id: string;
  task_id: string;
  session_id: string;
  agent: string;
  event_type:
    | "session_started"
    | "reasoning_summary"
    | "tool_started"
    | "tool_completed"
    | "file_changed"
    | "command_output"
    | "question"
    | "approval_requested"
    | "usage_reported"
    | "test_result"
    | "review_result"
    | "error"
    | "session_completed";
  timestamp: string; // ISO-8601 UTC
  payload: Record<string, unknown>;
}
```

---

## 6. Kontrak API HTTP & SSE

### 6.1 Global Agent Registry (`src/server/routes/agents.ts`)

| Method & Path                  | Fungsi                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `GET /api/agents`              | Daftar seluruh coding agents + status & active session count (secret ter-mask) |
| `POST /api/agents`             | Registrasi agent baru (validasi Zod + enkripsi secret)                         |
| `PUT /api/agents/:id`          | Update konfigurasi, capabilities, max concurrency, enable/disable              |
| `DELETE /api/agents/:id`       | Hapus agent (tolak jika masih ada sesi `running`)                              |
| `POST /api/agents/:id/health`  | Uji koneksi / deteksi versi CLI atau API                                       |
| `GET /api/agents/:id/sessions` | Riwayat & sesi aktif agent beserta usage/error summary                         |

### 6.2 Project Orchestrator (`src/server/routes/orchestrator.ts`)

| Method & Path                                                            | Fungsi                                                                                                                                 |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects/:id/orchestrator/overview`                            | Metrik KPI dashboard §6.1 (active runs, running agents, task counts, utilization, avg duration)                                        |
| `GET /api/projects/:id/orchestrator/config` / `PUT`                      | Konfigurasi project: `test_pipeline`, runtime (`local-worktree`/`docker`), Jira status mapping, approval stages, retry & budget policy |
| `GET /api/projects/:id/orchestrator/runs`                                | Daftar runs (filter status, source, pagination)                                                                                        |
| `POST /api/projects/:id/orchestrator/runs`                               | Mulai autonomous run dari `jiraIssueKey`, `localTicketId`, `docmostPageId`, atau prompt manual                                         |
| `GET /api/projects/:id/orchestrator/runs/:runId`                         | Detail run lengkap: tasks, workspaces, sessions, reviews, PR, pending approvals                                                        |
| `POST /api/projects/:id/orchestrator/runs/:runId/pause`                  | Pause scheduler (task berjalan boleh finish, layer berikutnya ditahan)                                                                 |
| `POST /api/projects/:id/orchestrator/runs/:runId/resume`                 | Lanjutkan run yang paused/interrupted                                                                                                  |
| `POST /api/projects/:id/orchestrator/runs/:runId/cancel`                 | Batalkan run & hentikan seluruh sesi aktif + bersihkan worktree/container                                                              |
| `POST /api/projects/:id/orchestrator/runs/:runId/tasks/:taskId/retry`    | Retry manual task yang gagal/interrupted                                                                                               |
| `POST /api/projects/:id/orchestrator/runs/:runId/tasks/:taskId/reassign` | Manual override agent untuk task tertentu                                                                                              |
| `GET /api/projects/:id/orchestrator/runs/:runId/tasks/:taskId/diff`      | Git diff dari worktree task vs base commit                                                                                             |
| `GET /api/projects/:id/orchestrator/runs/:runId/events`                  | Query event persisten (filter `taskId`, `sessionId`, `afterId`)                                                                        |
| `POST /api/projects/:id/orchestrator/approvals/:approvalId/decide`       | Approve / Reject gate (`{ decision: "approved"                                                                                         |
| `POST /api/projects/:id/orchestrator/runs/:runId/release-prep`           | Jalankan/re-generate artefak release preparation (notes, migration/env diff, checklist, RC PR/tag)                                     |

Live update ke dashboard memakai endpoint SSE global yang sudah ada (`src/server/bus.ts`) dengan
event prefix `orchestrator.*` (`orchestrator.run.updated`, `orchestrator.task.updated`,
`orchestrator.event`, `orchestrator.approval.requested`).

---

## 7. Rencana Implementasi Bertahap (4 Fase)

### Phase 1 — Foundation: Agent Registry, Adapter Interface & Session Monitoring

**Target:** User bisa mendaftarkan beberapa coding agents (Built-in, Cursor CLI, OpenHands),
menjalankan sesi task tunggal di worktree terisolasi, melihat normalized events & log real-time di
dashboard, dan menghentikan/memantau sesi.

1. **DB & Schema (`src/db/orchestrator.ts`, `src/config/schema_orchestrator.ts`)**
   - Buat tabel `coding_agents`, `orchestrator_runs`, `orchestrator_tasks`, `task_workspaces`,
     `agent_sessions`, `agent_events`, `approval_requests`.
   - Pasang `ensureOrchestratorTables()` di `src/core/bootstrap.ts` dan daftarkan di backup/restore.
2. **Agent Adapter Architecture (`src/server/orchestrator/adapters/`)**
   - Definisikan `AgentAdapter` & `NormalizedAgentEvent`.
   - Implementasikan `BuiltinAgentAdapter`, `CursorCliAdapter`, dan `OpenHandsAdapter`.
   - Implementasikan `healthCheck()`, timeout guard, graceful `SIGTERM` → `SIGKILL`, dan redaksi
     secret dari log.
3. **Workspace Manager v1 (`src/server/orchestrator/workspace.ts`)**
   - Reuse helper `src/integrations/git-worktree.ts` & guard `isAgentWorktreePath` dari
     `src/server/chat/worktree.ts`.
   - Provisioning branch + worktree per task, collect diff/modified files, cleanup otomatis/manual.
4. **Routes & Global Settings UI**
   - Mount `routes/agents.ts` & subset awal `routes/orchestrator.ts` di `main.ts`.
   - Tambah menu **Coding Agents** di `GlobalSettingsPanel` (`AgentRegistrySettings.tsx`).
   - Tambah item `orchestrator` di `ActivityBar` + `OrchestratorPanel.tsx` + `AgentMonitorView.tsx`
     (PRD §6.1 & §6.2 versi dasar) + i18n `id`/`en`.
5. **Testing Phase 1**
   - Unit test `test/orchestrator-adapters.test.ts` (mock CLI & mock HTTP OpenHands, normalisasi
     event, timeout & cancel).
   - Unit test `test/orchestrator-db.test.ts` (CRUD agent, enkripsi secret, event pagination).

**Exit Criteria Phase 1:** Registrasi ≥ 2 agent, health check hijau, sesi tunggal jalan di worktree
terisolasi, normalized events muncul live di dashboard, dan dapat di-stop dengan bersih.

---

### Phase 2 — Multi-Agent Orchestration: Coordinator, DAG Scheduler & Parallel Execution

**Target:** Satu requirement (dari Jira/Local Ticket/prompt) dianalisis Coordinator menjadi DAG
subtask tervalidasi, dijadwalkan ke beberapa agent (termasuk Antigravity) secara paralel tanpa
konflik file, dengan human approval gate opsional dan visualisasi DAG interaktif.

1. **Coordinator Agent (`src/server/orchestrator/coordinator.ts`)**
   - Koleksi konteks otomatis: deskripsi tiket + `buildProjectContextPrompt()` (`AGENTS.md` +
     `project_memories`) + struktur repo terbatas (dari `src/fs/workspace.ts`).
   - Prompt structured JSON → hasilkan `tasks[]` (`task_key`, `name`, `description`, `task_kind`,
     `preferred_provider`, `priority`, `depends_on`, `owned_paths`).
   - Validasi ketat: tidak ada siklus DAG (reuse `validateDependencies` dari
     `src/tickets/graph.ts`), semua dependency valid, max task cap, repair turn 1× bila JSON tidak
     rapi.
2. **Agent Scheduler (`src/server/orchestrator/scheduler.ts`)**
   - Scoring & assignment berdasarkan: `enabled`, `status`, `max_concurrency`, `capabilities`,
     `languages`, `preferred_provider`, dan manual override.
   - **File-Ownership Guard**: deteksi overlap `owned_paths` di antara task yang ready; serialize
     otomatis bila tumpang tindih.
3. **Orchestrator State Machine (`src/server/orchestrator/engine.ts`)**
   - Eksekusi paralel berdasar topological layers (dibatasi concurrency global & per agent).
   - Dukungan **Human Approval Gate** (`approval_requests`) pada stage `plan` (configurable per
     project).
   - Pause, Resume, Cancel, Retry task, dan **startup reconciliation** saat restart.
4. **Antigravity Adapter (`src/server/orchestrator/adapters/antigravity.ts`)**
   - Implementasi adapter resmi Antigravity + normalisasi event + registrasi di UI.
5. **Interactive Workflow Visualization & Task Detail (`WorkflowGraphView.tsx`,
   `TaskDetailDrawer.tsx`)**
   - Grafik DAG interaktif (React Flow) dengan warna status live, edge dependensi, tombol
     Pause/Resume/Cancel/Approve, klik node membuka drawer detail (logs, diff, agent,
     retry/reassign).
6. **Testing Phase 2**
   - `test/orchestrator-coordinator.test.ts` (cycle rejection, owned_paths conflict detection,
     repair turn).
   - `test/orchestrator-engine.test.ts` (parallel execution, dependency ordering, pause/resume,
     restart recovery).

**Exit Criteria Phase 2:** Satu tiket didekomposisi menjadi ≥ 3 subtask; task independen berjalan
paralel di worktree berbeda; task dengan dependency menunggu prasyarat; state bertahan setelah
restart.

---

### Phase 3 — Autonomous Development: Testing Loop, Review Agent, Integration, PR & Jira Sync

**Target:** Siklus otonom penuh dari kode selesai → integrasi branch → automated test + auto-fix →
independent code review + auto-fix → GitHub PR → sinkronisasi Jira.

1. **Code Integrator (`src/server/orchestrator/integrator.ts`)**
   - Merge seluruh branch task selesai ke `integration_branch` sesuai urutan topologis.
   - Deteksi konflik sebelum commit (`git merge --no-commit --no-ff`), catat daftar file konflik.
   - Jika konflik terjadi: laporkan ke dashboard, opsional tugaskan integration task ke agent untuk
     resolusi, lalu wajib jalankan ulang test suite; jika tetap gagal → eskalasi ke `blocked` /
     human.
   - Aturan keras: **tidak pernah** menimpa perubahan agent lain secara diam-diam.
2. **Automated Testing & Feedback Loop (`src/server/orchestrator/test-loop.ts`)**
   - Konfigurasi `test_pipeline` per project (YAML/JSON di Project Settings, fallback ke auto-detect
     `src/server/tests/detect.ts` untuk Deno/Vitest/RSpec/RuboCop/ESLint/Typecheck/Security).
   - Saat gagal: ambil tail log + ringkasan error → kirim sebagai feedback terstruktur ke coding
     agent penanggung jawab → jalankan ulang pipeline hingga lulus atau mencapai
     `maxTestFixIterations` → eskalasi ke human approval/review.
3. **Independent Code Review Agent (`src/server/orchestrator/review-agent.ts`)**
   - Bangun konteks diff dari `integration_branch` vs `base_branch` (reuse helper
     `src/server/code-review.ts`)
     - requirement & acceptance criteria awal.
   - **Anti Self-Approval Guard**: scheduler memilih `reviewer_agent_id` yang berbeda dari
     `author_agent_ids` (atau minimal provider/session berbeda + role reviewer jika hanya 1 agent
     aktif, dengan flag peringatan eksplisit; reviewer **tidak boleh** auto-approve implementasinya
     sendiri).
   - Output JSON tervalidasi `{ status: "approved" | "changes_requested", summary, issues[] }`,
     disimpan ke `task_reviews`. Jika `changes_requested`, kirim temuan ke coding agent (dibatasi
     `maxReviewIterations`), lalu ulangi test & review.
4. **GitHub PR & Jira Sync (`src/server/orchestrator/jira-sync.ts`)**
   - Approval gate opsional sebelum pembuatan PR (`stage: "pr_create"`).
   - Reuse `createPullRequest` / `getPullRequest` (`src/integrations/github.ts`), simpan ke
     `orchestrator_prs`, isi deskripsi PR dengan ringkasan subtask, hasil test, dan review summary.
   - Sinkronisasi status Jira configurable (`To Do → Pending`, `In Progress → Executing`,
     `In Review → Reviewing`, `Blocked → Blocked`, `Done → Completed`), tambahkan komentar laporan
     eksekusi & link PR di Jira.
5. **Testing Phase 3**
   - `test/orchestrator-integrator.test.ts` (clean merge multi-branch & deteksi merge conflict pada
     temp git repo).
   - `test/orchestrator-test-review-loop.test.ts` (test fail → fix → pass, retry cap escalation,
     anti self-approval guard).
   - `test/orchestrator-jira-pr.test.ts` (mock GitHub & Jira HTTP, status mapping & PR link sync).

**Exit Criteria Phase 3:** End-to-end dari Jira ticket → multi-agent parallel build → branch merge →
automated tests pass → independent review approved → GitHub PR dibuat → Jira ter-update otomatis.

---

### Phase 4 — Full SDLC Automation, Docker Isolation & Production Hardening

**Target:** Integrasi Docmost Approved PRD, Release Preparation otomatis, Docker Sandbox isolation,
observability/cost monitoring, kebijakan keamanan lanjutan, dan paket deployment Docker Compose.

1. **Docmost PRD Integration (`src/server/orchestrator/docmost-context.ts`)**
   - Ambil dokumen PRD dari `src/integrations/docmost.ts`, periksa metadata/label **Approved**
     (default tolak eksekusi otonom bila belum approved, dengan override manual eksplisit).
   - Ekstrak acceptance criteria & simpan traceability link
     `Docmost PRD ↔ Jira Issue ↔ Orchestrator Run ↔ GitHub PR`.
2. **Release Preparation (`src/server/orchestrator/release-prep.ts`)**
   - Bangun di atas `src/server/workflow/release.ts`:
     - Generate release notes dari merged commits/PRs & Jira tickets.
     - Deteksi otomatis file migrasi DB (`migrations/`, `schema`, `db/migrate`) & perubahan
       environment variables (`.env.example`, `Deno.env.get`, `process.env`).
     - Susun deployment checklist & validasi release dependencies.
     - Buat release candidate PR atau Git tag (`dry_run` default aman; push/deploy **wajib** human
       approval).
3. **Docker Sandbox Runtime (`src/server/orchestrator/docker-runtime.ts`)**
   - Implementasi isolasi container untuk task workspace:
     - Image configurable per project (mis. `deno`, `node`, `ruby`, custom Dockerfile).
     - Hardening: `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--cpus`, `--memory`,
       `--pids-limit`, non-root user, `--network=none` (atau mode allowlist), bind-mount hanya
       worktree task + volume cache read-only bila diizinkan.
     - Guaranteed cleanup container saat task selesai/gagal/timeout/cancel/app shutdown.
4. **Observability, Cost Monitoring & Security Policies**
   - Dashboard analitik di `Overview`: agent success rate, retry rate, avg completion time, merge
     conflict rate, test failure rate, review findings per PR, serta token & cost per task/run.
   - Exporter OpenTelemetry OTLP/HTTP opsional (`src/server/orchestrator/otel.ts`, kompatibel
     SigNoz/Jaeger).
   - Kebijakan keamanan per project: daftar command sensitif yang memicu `approval_requests`, RBAC
     ringan (role `admin` / `operator` / `viewer`) ketika berjalan sebagai self-hosted multi-user
     web server.
   - Tambah `Dockerfile` + `docker-compose.yml` untuk mode self-hosted server (`deno task start`
     tanpa desktop shell, volume persisten untuk SQLite & worktrees).
5. **Testing Phase 4**
   - `test/orchestrator-release-prep.test.ts` (deteksi migrasi, diff env var, checklist, approval
     guard).
   - `test/orchestrator-docker.test.ts` (arg builder hardening flags, resource limits, cleanup).
   - `test/orchestrator-docmost.test.ts` (approved PRD gate).

**Exit Criteria Phase 4:** Semua 18 Acceptance Criteria PRD §13 terpenuhi, dapat dideploy
self-hosted via Docker Compose maupun desktop app Lullaby, dan `deno task verify` hijau penuh.

---

## 8. Desain UI Dashboard & Integrasi Shell Lullaby

Mengikuti konvensi `AGENTS.md` (React 19 + Vite + Tailwind v4 + shadcn/ui, singleton tab per menu di
`ActivityBar`, panel kiri di `<aside>`, i18n `id`/`en`, dan Command Palette):

1. **Activity Bar Menu: `Orchestrator`**
   - Side panel (`OrchestratorPanel.tsx`): daftar project runs (Running, Awaiting Approval,
     Completed, Failed), tombol **New Autonomous Run**, ringkasan jumlah approval menunggu.
2. **Main Tab (`OrchestratorDashboardTab.tsx`) — 4 Sub-Tab Terpadu**
   - **Overview (PRD §6.1)**: KPI cards (Active Runs, Running Agents,
     Pending/Completed/Failed/Blocked Tasks, Avg Duration, Cost & Agent Utilization) + antrean
     approval prioritas.
   - **Workflow Graph (PRD §6.3)**: React Flow DAG interaktif — tiap node menampilkan `task_key`,
     judul, badge agent, status live, durasi; toolbar atas menyediakan **Pause**, **Resume**,
     **Cancel**, **Approve/Reject**, dan toggle auto-follow.
   - **Agents (PRD §6.2)**: daftar agent + detail view per agent (provider, status, current task &
     workspace, session ID, current activity, tool execution history, live logs, token/cost usage,
     duration, error history).
   - **Release & PR**: ringkasan PR terbuka, status CI/merge, release notes preview, migration/env
     diff, dan tombol approve release candidate.
3. **Task Detail Drawer (PRD §6.4)**
   - Dibuka saat mengklik node di DAG atau baris task: menampilkan Jira issue asal, deskripsi &
     acceptance criteria, assigned agent (dengan tombol **Reassign**), workspace & branch,
     dependencies, streaming execution logs, Git diff viewer (lazy `MonacoViewer`), hasil test
     pipeline, review findings, dan tombol **Retry**.
4. **Command Palette & Keybindings**
   - Daftarkan command di `web/src/lib/keybindings.ts` (`orchestrator.open`, `orchestrator.newRun`,
     `orchestrator.openApprovals`) dan pastikan semua teks memakai `useI18n()`.

---

## 9. Checklist Keamanan & Governance (PRD §8)

- **Secret Hygiene**: kredensial agent & integrasi terenkripsi `enc:v1:` (`src/secrets/`), masked di
  API response, dan disaring (redacted) dari `agent_events` / log terminal.
- **Filesystem Guard**: seluruh akses file tetap melewati `src/fs/workspace.ts` &
  `checkWorktreeTarget` sehingga agent tidak bisa keluar dari direktori worktree task-nya.
- **Container Hardening (mode Docker)**: non-root, drop capabilities, batas CPU/RAM/PID, timeout
  eksekusi, dan network isolation by default.
- **Human-in-the-Loop (HITL) Wajib**: tidak ada production deployment, migrasi DB produksi, atau
  auto-approval rilis produksi tanpa persetujuan manusia eksplisit (PRD §12).
- **Anti Self-Approval**: Review Agent tidak diizinkan menyetujui kode yang dihasilkan oleh agent
  penulis yang sama.
- **Audit Trail**: seluruh event tool, perintah shell, keputusan approval, dan perubahan status
  tercatat permanen di `agent_events` & `approval_requests`.

---

## 10. Pemetaan 18 Acceptance Criteria (PRD §13) & Verifikasi

| AC #  | Kriteria PRD §13                                            | Fase      | Verifikasi Utama                                                             |
| ----- | ----------------------------------------------------------- | --------- | ---------------------------------------------------------------------------- |
| 1–2   | Registrasi multi-agent, start & monitor sessions            | Phase 1   | `test/orchestrator-adapters.test.ts` + UI `AgentMonitorView`                 |
| 3–5   | Workflow dari Jira, Coordinator decompose & assign subtasks | Phase 2   | `test/orchestrator-coordinator.test.ts`                                      |
| 6–7   | Eksekusi paralel task independen & isolated workspace       | Phase 2   | `test/orchestrator-engine.test.ts` + git worktree assertion                  |
| 8–9   | Normalized events & live output/logs di dashboard           | Phase 1–2 | `test/orchestrator-db.test.ts` + SSE stream test                             |
| 10–11 | Deteksi failure & retry dalam batas konfigurasi             | Phase 2–3 | `test/orchestrator-engine.test.ts`                                           |
| 12–13 | Automated tests + independent Review Agent                  | Phase 3   | `test/orchestrator-test-review-loop.test.ts`                                 |
| 14–16 | Integrasi branch, GitHub PR creation, Jira update           | Phase 3   | `test/orchestrator-integrator.test.ts` & `test/orchestrator-jira-pr.test.ts` |
| 17    | State bertahan setelah restart app/worker                   | Phase 2   | Restart reconciliation test di `test/orchestrator-engine.test.ts`            |
| 18    | Human approval wajib untuk operasi sensitif terkonfigurasi  | Phase 2–4 | Approval gate blocking & resume test                                         |

Sebelum setiap PR/fase selesai, jalankan:

- `deno task verify` (mencakup `build`, `check`, `lint`, `fmt --check`, `test:coverage`,
  `typecheck:web`, `test:web`)
- `web/src/lib/i18n.test.ts` otomatis menjaga kesetaraan key `id`/`en`.

---

## 11. Risiko Utama & Mitigasi

| Risiko                                                               | Dampak                            | Mitigasi                                                                                                                                        |
| -------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Perubahan format CLI/output pada Cursor, Antigravity, atau OpenHands | Adapter gagal parse event/status  | Isolasi parser di tiap adapter + contract test berbasis fixture output + `healthCheck` yang memverifikasi versi CLI/API                         |
| Konflik merge berat antar-task paralel                               | Pipeline macet di tahap integrasi | Wajib `owned_paths` + auto-serialization di Scheduler; batasi scope task agar kecil; eskalasi cepat ke human dengan diff konflik jelas          |
| Lonjakan biaya token pada loop test-fix / review-fix                 | Biaya LLM membengkak              | Batas keras `maxTestFixIterations`, `maxReviewIterations`, `maxBudgetUsd`, dan tampilkan estimasi biaya real-time di Overview                   |
| Risiko keamanan menjalankan kode/script untrusted di host lokal      | Eksekusi merusak host             | Sediakan peringatan jelas untuk mode `local-worktree`, jadikan mode `docker` rekomendasi utama untuk repo untrusted atau deployment self-hosted |
| Pertumbuhan ukuran tabel `agent_events` di SQLite                    | DB membesar dan query melambat    | Indeks komposit, pemangkasan output perintah panjang (cap karakter), dan kebijakan retensi/pruning otomatis untuk run lama                      |
