# AGENTS.md

Product/engineering docs for humans: [`docs/README.md`](docs/README.md).

## Commands

- **Verify all (single command): `deno task verify`** — `build` → `check` → `lint` → `fmt --check` →
  `test:coverage` → `typecheck:web` → `test:web`. CI runs this same task.
- Build client + assets: `deno task build` (`build:web` + `assets`)
- Type check (backend): `deno task check` (`deno check --desktop main.ts`)
- Type check (client): `deno task typecheck:web` (`cd web && npx tsc --noEmit`)
- Lint: `deno task lint` (`deno lint`)
- Format: `deno task fmt` (`deno fmt`)
- Test (backend): `deno task test` (`deno test -A test/`)
- Test (client): `deno task test:web` (`npm --prefix web run test`, vitest)
- Install client deps: `deno task web:install` (`npm --prefix web ci`)
- Dev (desktop + HMR): `deno task dev`
- Client-only dev server: `deno task web:dev`
- Build desktop app: `deno task desktop`
- Run without desktop shell: `deno task start`

Before finishing a change run `deno task verify` (needs `deno task web:install` once so
`web/node_modules` exists). It rebuilds `src/ui/assets.generated.ts` from `web/`, so it also covers
the "`deno task build` first" rule. `.github/workflows/ci.yml` runs exactly this task, so a green
local run means a green PR.

## Conventions

- Runtime: Deno 2.9+ (backend). No `package.json` at repo root; the UI lives in `web/` (Node/npm).
- TypeScript strict; no comments in code unless necessary.
- **UI**: React 19 + Vite + Tailwind v4 + shadcn/ui in `web/`. Components in `web/src/components/ui`
  are shadcn (copy-in); feature components sit in `web/src/components`. Use the `@/` alias. Never
  edit `src/ui/assets.generated.ts` by hand.
- **Monaco**: configured in `web/src/lib/monaco.ts` (local bundle + workers via Vite `?worker`);
  editor theme comes from `ThemeProvider` (`web/src/components/ThemeProvider.tsx`). Monaco and the
  markdown viewer are **lazy-loaded** (`MonacoViewer`, `MarkdownView`) to keep the main chunk small.
- **Markdown**: `MarkdownView` uses `react-markdown` + `remark-gfm`, renders ```mermaid blocks via
  `Mermaid` (mermaid lib, theme follows `ThemeProvider`), and styles with the Tailwind `prose`
  plugin.
- **i18n**: preferensi bahasa global (`app_settings.ui_preferences.language`, `id` | `en`)
  dibaca/ditulis `web/src/lib/i18n/` (`I18nProvider` + `useI18n()` → `{ t, locale, setLocale }`,
  dipasang di `web/src/main.tsx`). Kamus datar per domain di
  `web/src/lib/i18n/messages/{id,en}/<domain>.ts` (common, nav, language, app, chat, explorer,
  documents, tickets, git, workflow, terminal, review, settings, settingsAdvanced); konstanta modul
  menyimpan `labelKey`, helper non-komponen menerima `t: Translator`. Set key `id`/`en` harus
  identik — dijaga `web/src/lib/i18n.test.ts`. UI: Global Settings → Appearance → Bahasa
  (`LanguageSettings.tsx`). Alur & aturan lengkap: `docs/features/i18n.md`. `App.tsx` dan
  `ChatSidebar.tsx` belum tercakup (batas baca tool, lihat `LOCAL-8A9A58`).
- **Tabs**: the main area is tabbed (`TabsBar`); each activity-bar menu is a **singleton tab** whose
  content embeds its own side panel (Workspace/Explorer/Document/Settings/Ticket use a two-pane
  layout; Ticket keeps create/filter/refresh in its sidebar; Global = one page). State lives in
  `App.tsx` (tab list, and file/doc selection). All activity-bar menus use the outer `<aside>`;
  Global Settings keeps its section nav in that panel instead of inside the tab. Right-clicking a
  tab opens a VS Code-style context menu (close / close others / close to the right / close to the
  left / close all; middle click closes). `TabsBar` holds no tab state: it dispatches `rnd:tab-menu`
  requests via `web/src/lib/tab-menu.ts`, handled in `useEditorTabs` by `closeOtherTabs` /
  `closeTabsAfter` / `closeTabsBefore` / `closeAllTabs`.
- **Layout (deep work)**: `web/src/lib/layout-mode.ts` stores `standard` | `focus` in localStorage
  (`rnd.layout:v1`) and sets `data-layout` on `<html>`; `web/src/focus-layout.css` hides the
  activity bar, left panel, `TabsBar`, and status bar so only the tab area + chat remain. Read it
  through `web/src/hooks/useLayoutMode.ts` (mounted from `WindowToolbar`; also opens chat and
  focuses the ticket board). Toggle: toolbar button or `Cmd/Ctrl+Shift+D` (registry keybinding
  `view.toggleFocusMode` di `web/src/lib/keybindings.ts`, dipasang dari `web/src/main.tsx`).
  Settings UI: Global Settings → Appearance → **Layout** (`LayoutSettings.tsx`).
- **Documents**: `DocumentPanel` switches between **Local** (`.md` files under
  `projects.document_path`), **Docmost**, **Notion**, and **Confluence Cloud**. Remote sources use
  `GET /documents?source=` / `GET /documents/:pageId?source=` (`docmost` default). Notion auth is
  Internal Integration Token (+ optional `parentPageId`); Confluence is baseUrl + email + API token
  (+ optional `spaceKey`). Create/update remote pages are supported for Docmost, Notion, and
  Confluence. Local docs are renamed/saved on disk; manual sync (`POST /local-documents/sync` with
  `target` docmost|notion|confluence) creates/updates the remote page and stores `page_id` +
  `sync_target` in `local_documents`. `Generate ticket` in the document tab calls
  `POST /generate-tickets` (`generateTicketsFromDocument`) which uses the first LLM provider and
  only the `create_ticket` tool.
- **Tickets**: `local_tickets` (SQLite) are created locally (UI `TicketCreateDialog` + AI tool
  `create_ticket`); `GET /tickets` merges unsynced local tickets with Jira and/or ClickUp. Local
  tickets are editable from `TicketDetailDialog` (`PATCH /local-tickets/:id`, rich text description)
  and can be deleted only while unsynced (`DELETE` rejects tickets with `jira_key`). Syncing is
  manual (`POST /local-tickets/:id/sync` with optional `{ provider: "jira"|"clickup" }`) and sets
  `jira_key` / `sync_provider` / `sync_status`. ClickUp needs `apiToken` + `listId` in project
  integrations. Global Automation (`auto_build_on_in_progress`, default off) starts a new Build chat
  when a Kanban card moves To Do → In Progress; see `docs/automation.md`. Card drag to the chat
  sidebar uses the grip in `TicketKanban` (`web/src/lib/chat-drag.ts`).
- **Skills**: `src/server/skills.ts` discovers `SKILL.md` folders (frontmatter `name`/`description`)
  from `<workspace>/.agents/skills` (highest), `appDataDir()/<project-slug>/skills` (auto from Build
  chats), `appDataDir()/skills` (global), and embedded builtins from
  `src/skills/builtin.generated.ts` (built by `scripts/embed-builtin-skills.ts` from
  `src/skills/builtin/`, lowest priority — required so packaged desktop binaries still expose
  `/create-workflow`, `/code-review`, etc.). On first launch `installDefaultSkills()` copies
  `docmost-api`, `jira-api`, `confluence-api`, and `clickup-api` into the global skills dir (guarded
  by `app_settings.skills_defaults_installed`). Chat injects the skill list into the system prompt
  and exposes a read-only `use_skill` tool (progressive disclosure; allowed in Plan mode).
  Interactive chat also exposes `spawn_agent` for depth-1 child agents
  (`src/server/chat/subagent.ts`); child writes merge into the parent Review queue;
  headless/workflow agents do not get this tool. After each successful Build run that used tools,
  `src/server/chat/skill-learn.ts` writes a deterministic project skill. Chat composer supports
  `/skill-name` (autocomplete + `skillName` on `POST .../chat`) which injects the skill body into
  the system prompt. Builtin `/code-review` forces Plan mode and prepends git status/diff context
  (`src/server/code-review.ts`). Reserved slash `/autoskill` runs `npx autoskills -y -a cursor` in
  the project workspace (`POST /api/projects/:id/autoskills`) and installs into `.agents/skills`
  (needs Node >= 22.6, network, `--allow-run`). Enabled state lives in `app_settings`
  (`skills_enabled`, `skills_disabled`); UI is Global Settings → Skills.
- **Git**: `src/integrations/git.ts` runs the `git` CLI inside `projects.workspace_path` (status,
  branches, remotes, stashes, log, diff, show, stage/unstage, commit, checkout, fetch, pull, push,
  create branch, merge, stash with `--` path guards). UI is SourceTree-like: `GitPanel` (workspace,
  local/remotes/stashes) in the aside and `GitTab` (toolbar + File Status / History with file list |
  diff splitter + commit form) in the tab; routes under `/api/projects/:id/git/*`. Expects a git
  repository; returns a clear error otherwise. Klik kanan pada file di tab Git membuka menu
  SourceTree-like (stage/unstage + reset perubahan: untracked = hapus file, tracked =
  `git restore --source=HEAD`), dan hunk pada diff bisa di-stage/unstage/dibuang per bagian (partial
  staging). Keduanya dilayani `src/server/routes/git-actions.ts` (`POST …/git/discard`,
  `POST …/git/apply-patch`) yang dimount dari `main.ts`, dengan guard path di
  `src/server/git-patch.ts`. Tombol **Saran pesan** di form commit tab Git memanggil
  `POST …/git/commit-message` (`src/server/routes/git-commit-message.ts` +
  `src/server/commit-message.ts`, dimount dari `main.ts`): konteks diambil dari `git diff --cached`
  (fallback working tree), prompt bisa dioverride lewat `app_settings.commit_message_prompt`, dan
  provider mengikuti default Global Settings.

  **Alur PR (PROD-4 · LOCAL-82B8E0)**: `src/server/routes/github-pr.ts` melayani
  `POST/GET /api/projects/:id/github/pull-request` (dimount dari `main.ts`) memakai token integrasi
  GitHub project lewat `src/integrations/github.ts` (`createPullRequest`, `getPullRequest`,
  `listPullRequests`). Tombol **Buat PR** ada di toolbar tab Git dan di tab Review setelah semua
  perubahan chat Build diterima (`web/src/components/git/GitPrButton.tsx`). Judul/body bisa dibuat
  LLM dari `git diff` (`generate: true`), `ticketId` menulis tautan PR ke deskripsi tiket lokal, dan
  `?secrets=1` ikut mengirim konfigurasi integrasi ter-masking. Lihat `docs/features/github-pr.md`.
- **Terminal**: `src/server/terminal.ts` upgrades `/api/projects/:id/terminal` to a WebSocket and
  runs an interactive shell (`zsh`/`bash`, query `shell=` or global `terminal_shell` in
  `app_settings`) in the project workspace via a real PTY (`@sigma/pty-ffi`) with resize support.
  Output is batched binary WebSocket frames; control messages stay JSON. Needs `--allow-ffi`. The
  Terminal activity item toggles a VS Code-like **bottom panel** (`TerminalPanel`) with multiple
  `TerminalSession` instances (xterm.js + fit addon); sessions stay mounted while the panel is
  hidden, and the panel height persists. Shell default: Global Settings → Terminal. WebSocket auth
  uses the same session cookie as the HTTP API.
- **LSP**: Global Settings → Language Servers stores `app_settings.lsp_settings` (master switch +
  servers: Monaco `languages`, `command`, `args`, `env`, `mode` local/npx, optional
  `initializationOptions`). `src/server/lsp.ts` spawns the configured server in
  `projects.workspace_path` and bridges stdio LSP frames to `/api/projects/:id/lsp?language=`
  WebSocket. Client `web/src/lib/lsp.ts` uses `monaco-lsp-bridge` (dynamic import); `MonacoViewer`
  reconnects when LSP config arrives/changes. File tabs show an LSP badge; StatusBar shows
  Ready/Connecting/Error. Saving settings dispatches `rnd:lsp-settings-changed`. Servers are **not
  bundled** (install manually or use npx presets); no arbitrary command from query strings; max 3
  connections/project. Tests: `test/lsp.test.ts`.
- **Prompts**: global overrides for the Build system prompt and Plan prompt live in `app_settings`
  (`system_prompt`, `plan_prompt`) and are read per chat run (`src/server/prompts.ts`); empty values
  fall back to the built-in defaults. CRUD via `GET/PUT /api/settings/prompts`; UI is Global
  Settings → Prompts.
- **Project rules & memory (NEXT-2)**: chat/workflow/subagent agent menyuntikkan
  `buildProjectContextPrompt()` (`src/server/chat/project-context.ts`) ke system prompt di setiap
  run: aturan repo dari `workspace_path` (`AGENTS.md`, `CLAUDE.md`, `.lullaby/rules.md`,
  `.lullaby/rules/*.md`; 6.000 kar/file, 12.000 kar total — dipotong + catatan) dan memori project
  dari tabel `project_memories` (maks 12 memori / 2.000 kar teratas, dipilih berdasarkan relevansi
  terhadap pesan terakhir). Sakelar per project (`project_context_settings.rules_enabled` /
  `memory_enabled`) diatur di Project Settings → **Aturan & memori**
  (`web/src/components/ProjectContextSettings.tsx`), API
  `GET/PUT
  /api/projects/:id/project-context` +
  `POST/DELETE /api/projects/:id/project-memories[/:id]` (`src/server/routes/project-context.ts`,
  didaftarkan dari `main.ts`). Tabel dibuat `ensureProjectContextTables()`
  (`src/db/project-memories.ts`) dan ikut backup project. Tests: `test/project-context.test.ts`;
  docs: `docs/features/chat-agent.md`.
- **Roles**: global `roles` table (`name`, `description`, `persona`, `provider_id`), CRUD via
  `/api/roles`. Chat sends `roleId`; `chatHandler` uses the role's provider (falling back to the
  request/first provider) and prepends the persona to the system prompt. UI: Global Settings → Roles
  and a role selector in the chat composer (model select locks when the role has a provider).
- **LLM providers are global**: `llm_providers` has no `project_id` (existing per-project rows are
  migrated into the global table at startup). HTTP providers stay OpenAI-compatible or Anthropic
  (the former Cursor SDK type `cursor` remains rejected). CLI providers `cursor-cli` and
  `antigravity-cli` (`mode: cli`) run the local Cursor Agent CLI (`cursor-agent` / `agent`) or
  Antigravity CLI (`agy`) via `src/server/chat/cli-provider.ts`: Plan / `complete()` /
  `completeStream()` are read-only (`--mode plan` or `ask`); Chat Build, workflow `agent`, and
  `spawn_agent` are CLI-native in the run workspace/worktree, with git snapshot → Review. Chat
  sessions store `cli_session_id` / `cli_provider_id` for `--resume` / `--conversation`. Optional
  CLI settings live in `llm_providers.config`. API key lives in `llm_providers.api_key` (optional
  for CLI if the local login session is used). Project Settings no longer manages them; Global
  Settings → LLM Providers does, via `GET/POST /api/llm`, `PUT/DELETE /api/llm/:id`, and
  `POST /api/llm/cli/models`. Chat and `generateTicketsFromDocument` resolve providers from the
  global list.
- **Workflows**: definitions are YAML files in `<workspace>/.workflows/<slug>.yaml` (fallback
  `appDataDir()/<project-slug>/workflows`), parsed with `@std/yaml` + Zod
  (`src/server/workflow/parse.ts`), stored/validated via `store.ts`, and executed by `runner.ts`
  (topological layers, shell / `chat.completion` / `agent` steps, parallel batches,
  retry/timeout/cancel, capped step logs). Agent steps use `src/server/chat/headless.ts` (tool loop,
  writes auto-applied). Runs live in `workflow_runs` / `workflow_run_steps`;
  `src/server/routes/workflows.ts` exposes CRUD + run/history/cancel. UI: `WorkflowPanel` (sidebar)
  - `WorkflowTab` (Monaco YAML + React Flow + logs); menu **Cron** (`CronPanel` + `CronTab`) lists
    schedules and toggles enable; wiki in-app `web/src/docs/wiki-cron.md` (`cron-docs` tab). Runs:
    manual UI, optional YAML `schedule.cron` (in-process ticker) and `on` event triggers
    (`src/server/workflow/scheduler.ts`); AI must not auto-run workflows. Failed/canceled runs can
    **Continue** from cached step outputs under `.workflows/cache/<slug>/<runId>.json` (TTL:
    `app_settings.workflow_cache_keep_hours`, Global Settings → Workflow, default 72h). Docs:
    `docs/features/workflows.md`, `docs/features/workflow-cron.md`.
- **MCP**: global server config (`McpSettings`) in `app_settings` (`mcp_servers` JSON; stdio/http)
  plus `mcp_enabled`, `mcp_inject_chat` (default off = progressive), and `mcp_disabled_tools`.
  Progressive chat exposes `list_mcp_tools` + `call_mcp_tool` and lists server names in the system
  prompt; inject-on exposes every tool as `mcp_<server>_<tool>` (`src/server/chat/mcp-tools.ts`).
  `POST /api/settings/mcp/tools` runs `initialize` + `tools/list` (`src/server/mcp.ts`).
- **Automation**: global `auto_build_on_in_progress` in `app_settings` (GET/PUT
  `/api/settings/automation`). UI: Global Settings → Automation. When on, Kanban To Do → In Progress
  opens Chat Build with a ticket prompt (`docs/automation.md`).
- **Notifications**: global channel registry in `app_settings.notifications` (`{ channels }` — Slack
  / Google Chat / Discord / webhook URL). GET/PUT `/api/settings/notifications`, test via
  `POST .../notifications/test`. Workflows send via step `action: notification` with
  `with.channel` + `with.message` (`src/server/workflow/runner.ts` →
  `src/server/notifications/send.ts`). UI: Global Settings → Notifications
  (`docs/features/notifications.md`).
- **CLI sessions**: the right chat sidebar has **Chat** / **Sesi** tabs. The Sesi tab
  (`ChatSessionsMenu`) lists local chat sessions plus Cursor (`~/.cursor/chats`,
  `~/.cursor/projects/.../agent-transcripts`) and Antigravity (`~/.gemini/antigravity-cli`) stores.
  Chat sessions group by Today / Yesterday / Older in collapsible `<details>`; agent sessions group
  by workspace the same way. Scope toggle Workspace / Project / All is one segmented control.
  Clicking a session resumes it (`POST /api/cli-sessions/resume`) into Lullaby chat and sets
  `cli_session_id` when a matching CLI provider exists. Title bar Chat only toggles the sidebar.
  Docs: `docs/features/cli-sessions.md`. Tests: `test/cli-sessions.test.ts`.
- **List/menus**: `ActivityBar` (left rail) opens tabs in the main area (`TabsBar`).
  Workspace/Explorer/Document/Project Settings/Ticket/Workflows/Cron keep a **separate** side panel
  in `<aside>` (`WorkspacePanel`, `FileTreePanel`, `DocumentPanel`, `SettingsPanel`, `TicketPanel`,
  `WorkflowPanel`, `CronPanel`); files/documents open as their own tabs. Global Settings has no
  outer panel — its `GlobalSettingsPanel` lives inside the tab. In Project Settings each
  form/section is a **`Collapsible`** (`CollapsibleSection`).
- **Search**: `Cmd/Ctrl+P` opens `QuickOpen` (fuzzy file-name palette) backed by
  `GET /api/projects/:id/files/index`; the **Find** activity item opens a `FindTab` for workspace
  text search (`GET .../files/find?q=&case=&regex=`) and opens results at the matching line.
  `Cmd/Ctrl+Shift+F` opens Find; `Cmd/Ctrl+F` keeps Monaco's in-file find. Backend helpers live in
  `src/fs/workspace.ts`; tests in `test/files.test.ts`.
- **Command Palette & keybindings (NEXT-13)**: `Cmd/Ctrl+Shift+P` membuka Command Palette (host lazy
  `web/src/components/CommandPalette.tsx` yang dipasang di `web/src/main.tsx` sebagai sibling `App`,
  implementasi `web/src/components/commands/CommandPalette.tsx`). Semua pintasan didaftarkan di satu
  tempat: `web/src/lib/keybindings.ts` (`COMMANDS` = id + `titleKey` + kategori + chord default;
  chord kanonik `Mod+Shift+P`, `Mod` = Cmd/Ctrl) dan dieksekusi lewat `runCommand(id, args)`
  (`web/src/lib/commands.ts`). Handler aksi tanpa state shell ada di
  `web/src/lib/command-actions.ts` (buka menu lewat klik `nav button[data-menu="…"]`, Focus Mode,
  panel Problems, Reports, zoom, preset chat `rnd:chat-preset`); aksi yang butuh state shell
  didaftarkan `App.tsx` lewat `registerCommandHandler` di dalam `useEffect` (jangan tambah listener
  `keydown` baru di komponen). Override pengguna disimpan di
  `app_settings.ui_preferences.keybindings` (cache localStorage `rnd.keybindings:v1`), konflik
  dideteksi `findKeybindingConflicts()`; UI: Global Settings → Keybindings
  (`web/src/components/KeybindingsSettings.tsx`). Docs: `docs/features/command-palette.md`; test:
  `web/src/lib/keybindings.test.ts` + `web/src/lib/command-palette.test.ts`.
- UI build outputs are embedded (`scripts/build-assets.ts` -> `src/ui/assets.generated.ts`) so the
  desktop binary is self-contained; never read UI files from disk at runtime.
- Integration credentials (API token/key) are entered as normal text and stored **encrypted at
  rest** in integration `config`, `llm_providers.api_key`, MCP `env`/`headers`, and notification
  `webhookUrl` (`enc:v1:` AES-256-GCM via `src/secrets/`; master key in macOS Keychain or
  `{appDataDir}/.master.key` preferred over Keychain for startup speed, override `RND_SECRETS_KEY`).
  Decrypt at the DB/settings boundary; mask for the renderer. Do not log secrets.
- Validate all API inputs and integration configs with Zod (`src/config/schema.ts`).
- Desktop-only globals: `deno check --desktop main.ts` loads `lib.deno.desktop.d.ts`; prefer that
  over casts. `src/desktop/window.ts` guards `Deno.BrowserWindow` at runtime so `deno run` still
  works (returns null window).
- Local API is guarded by a per-session token cookie (`src/server/session.ts`); `/api/health` is
  open, everything else requires the cookie (set when the HTML shell is served) or the `x-app-token`
  header.
- **Filesystem reads must go through `src/fs/workspace.ts`** (path-traversal guarded, capped size).
  Writes (chat `write_file`) are governed by Global Settings → Tools: `auto_approve_writes` on =
  apply immediately; off + `chat_write_review_mode: "end"` (default) = apply during the run and
  review/revert everything at the end (no blocking, no per-tool permission prompt); off + `"before"`
  = pause and accept/reject hunks before writing. Deferred-review runs stay in memory for
  `chat_review_keep_hours` (1–168, default 24; Global Settings → Tools).
  `src/server/chat/approval.ts` decides the per-call permission prompt and never prompts for write
  tools (`write_file`/`edit_file`/`delete_file`) or read-only tools. Chat file tools live in
  `src/server/chat/file-tools.ts` (`find_files`, `search_files`, `edit_file`, `delete_file`) and
  `src/server/chat/git-tools.ts` (read-only `git_status`/`git_diff`/`git_log`, also allowed in Plan
  mode); tests: `test/agent-file-tools.test.ts`. Chat agent steps default to unlimited
  (OpenCode-style); optional `chat_max_steps` in Global Settings → Tools forces a text-only summary
  on the final step. Chat/workflow agent also has document tools
  (`src/server/chat/document-tools.ts`: local + Docmost/Notion/Confluence) and ticket tools
  (`ticket-tools.ts`: local + Jira list/get/update/sync/transition); those mutations apply
  immediately (no Review). Chat tools can be disabled via `chat_disabled_tools` (same Tools
  section). Chat only shows a notice and dispatches events (`web/src/lib/review-events.ts`). Direct
  editor saves use `PUT /api/projects/:id/files/content` (also `writeWorkspaceFile`, no approval;
  user is editing). The Explorer Monaco editor is editable; tabs track a `dirty` flag and save via
  button or `Cmd/Ctrl+S` (`web/src/lib/dirty-paths.ts` drives the bold file names in the Explorer).
- Persistence uses `node:sqlite` (`src/db/db.ts`); keep queries parameterized and add columns via
  `ensureColumn` migrations.

## Layout

- `main.ts` — entry: bootstrap, window, server.
- `web/` — Vite + React + shadcn/ui client (built to `web/dist`).
  - `web/src/App.tsx` — shell (VSCode-like activity bar + panel + tabs + main + `StatusBar`).
  - `web/src/components/` — feature components (ActivityBar, `TabsBar`, Workspace/FileTree/Document/
    Ticket/Settings panels, `TicketKanban`, `TicketDetailDialog`, `MonacoViewer`,
    `MarkdownView`/`Mermaid`, `SettingsView` + `IntegrationForm`/`LlmProviderForm`,
    `GlobalSettingsView`, `ChatSidebar`, `ThemeProvider`, `LayoutSettings`).
  - `web/src/components/reui/` — vendored ReUI components (`kanban.tsx`, from `@reui/kanban`; needs
    `@base-ui/react` + `@dnd-kit/*`).
  - `web/src/components/ui/` — shadcn components (button, card, input, label, select, badge,
    dropdown-menu, dialog, …).
  - `web/src/lib/` — `api.ts`, `integrations.ts`, `monaco.ts`, `bindings.ts`, `utils.ts`,
    `layout-mode.ts`.
  - `web/src/focus-layout.css` — deep-work chrome hiding (imported from `web/src/main.tsx`).
- `scripts/build-assets.ts` — embeds `web/dist` into `src/ui/assets.generated.ts`.
- `src/core` — paths, logger, bootstrap.
- `src/config` — Zod schemas (`schema.ts`).
- `src/db` — SQLite access.
- `src/fs` — workspace file tree + file reader.
- `src/secrets` — master key + AES-GCM encrypt/decrypt + one-shot plaintext migration.
- `src/integrations` — docmost/jira/github/llm clients + health-check.
- `src/server` — router, SSE, event bus, static asset serving, chat agent engine (`chat.ts`:
  tool-calling, plan/build modes, per-hunk write review, chat sessions, diff tracking, image/text
  attachments; `diff.ts`: line diff).
- `src/desktop` — window, bindings, native dialogs.
- `src/ui/assets.generated.ts` — generated embedded client bundle.
