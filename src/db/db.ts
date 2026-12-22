import { DatabaseSync } from "node:sqlite";
import { sanitizeHtml } from "../core/html.ts";
import type { IntegrationKind, IntegrationMode } from "../config/schema.ts";
import { dbPath, ensureAppDataDir } from "../core/paths.ts";
import {
  decryptConfigSecrets,
  decryptSecretValue,
  encryptConfigSecrets,
  encryptSecretValue,
} from "../secrets/fields.ts";

export interface ProjectRow {
  id: string;
  name: string;
  workspace_path: string | null;
  document_path: string | null;
  docmost_space_id: string | null;
  jira_project_key: string | null;
  github_repo: string | null;
  created_at: string;
  updated_at: string;
}

export interface IntegrationRow {
  id: string;
  project_id: string;
  kind: IntegrationKind;
  mode: IntegrationMode;
  config: string;
  secret_ref: string | null;
  updated_at: string;
}

export interface EventRow {
  id: number;
  type: string;
  payload: string | null;
  created_at: string;
}

export interface LlmProviderRow {
  id: string;
  name: string;
  provider: string;
  model: string | null;
  base_url: string | null;
  api_key: string | null;
  mode: IntegrationMode;
  config: string;
  created_at: string;
  updated_at: string;
}

let instance: DatabaseSync | null = null;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  workspace_path   TEXT,
  document_path    TEXT,
  docmost_space_id TEXT,
  jira_project_key TEXT,
  github_repo      TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS project_integrations (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  mode       TEXT NOT NULL DEFAULT 'api',
  config     TEXT NOT NULL DEFAULT '{}',
  secret_ref TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, kind)
);

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL,
  payload    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS llm_providers (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  provider   TEXT NOT NULL DEFAULT 'openai',
  model      TEXT,
  base_url   TEXT,
  api_key    TEXT,
  mode       TEXT NOT NULL DEFAULT 'api',
  config     TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS roles (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  persona     TEXT NOT NULL DEFAULT '',
  provider_id TEXT REFERENCES llm_providers(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title           TEXT NOT NULL DEFAULT 'Chat',
  source          TEXT NOT NULL DEFAULT 'app',
  cursor_agent_id TEXT,
  cli_session_id  TEXT,
  cli_provider_id TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_runs (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL,
  session_id      TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'running',
  pending_changes TEXT NOT NULL DEFAULT '[]',
  error           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at     TEXT
);

CREATE TABLE IF NOT EXISTS chat_run_steps (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  type         TEXT NOT NULL,
  tool_call_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (run_id, tool_call_id)
);

CREATE TABLE IF NOT EXISTS workflow_sessions (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS workflow_session_messages (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES workflow_sessions(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workflow_slug TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  workflow_path TEXT NOT NULL,
  yaml          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'running',
  trigger       TEXT NOT NULL DEFAULT 'manual',
  error         TEXT,
  started_at    TEXT,
  finished_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workflow_run_steps (
  id          TEXT PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_id     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  command     TEXT NOT NULL,
  exit_code   INTEGER,
  log         TEXT NOT NULL DEFAULT '',
  started_at  TEXT,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS workflow_schedules (
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workflow_slug TEXT NOT NULL,
  cron          TEXT,
  timezone      TEXT,
  enabled       INTEGER NOT NULL DEFAULT 1,
  events        TEXT NOT NULL DEFAULT '[]',
  next_run_at   TEXT,
  last_run_at   TEXT,
  last_run_id   TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, workflow_slug)
);

CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS local_documents (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  page_id     TEXT,
  sync_status TEXT NOT NULL DEFAULT 'local',
  sync_error  TEXT,
  synced_at   TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, path)
);

CREATE TABLE IF NOT EXISTS local_tickets (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'Backlog',
  priority    TEXT,
  type        TEXT NOT NULL DEFAULT 'Task',
  assignee    TEXT,
  labels      TEXT NOT NULL DEFAULT '[]',
  parent_id   TEXT,
  depends_on  TEXT NOT NULL DEFAULT '[]',
  related_to  TEXT NOT NULL DEFAULT '[]',
  jira_key    TEXT,
  sync_status TEXT NOT NULL DEFAULT 'local',
  sync_error  TEXT,
  synced_at   TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_usage (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  project_id    TEXT NOT NULL,
  provider_id   TEXT,
  model         TEXT,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd      REAL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_compactions (
  id                 TEXT PRIMARY KEY,
  session_id         TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  summary            TEXT NOT NULL,
  summary_json       TEXT NOT NULL DEFAULT '{}',
  messages_compacted INTEGER NOT NULL DEFAULT 0,
  tokens_before      INTEGER NOT NULL DEFAULT 0,
  tokens_after       INTEGER NOT NULL DEFAULT 0,
  trigger            TEXT NOT NULL DEFAULT 'manual',
  compacted_until    TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

const ENSURE_COLUMN_TABLES = new Set([
  "projects",
  "llm_providers",
  "chat_messages",
  "chat_sessions",
  "chat_runs",
  "local_documents",
  "local_tickets",
]);

function ensureColumn(db: DatabaseSync, table: string, column: string, ddl: string): void {
  if (!ENSURE_COLUMN_TABLES.has(table) || !/^[a-z_][a-z0-9_]*$/i.test(column)) {
    throw new Error(`ensureColumn: invalid table/column (${table}.${column})`);
  }
  const info = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!info.some((row) => row.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

function withTransaction(db: DatabaseSync, fn: () => void): void {
  db.exec("BEGIN");
  try {
    fn();
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}

function migrate(db: DatabaseSync): void {
  ensureColumn(db, "projects", "workspace_path", "workspace_path TEXT");
  ensureColumn(db, "projects", "document_path", "document_path TEXT");
  ensureColumn(db, "llm_providers", "api_key", "api_key TEXT");
  ensureColumn(db, "chat_messages", "changes", "changes TEXT");
  ensureColumn(db, "chat_sessions", "cursor_agent_id", "cursor_agent_id TEXT");
  ensureColumn(db, "chat_sessions", "cli_session_id", "cli_session_id TEXT");
  ensureColumn(db, "chat_sessions", "cli_provider_id", "cli_provider_id TEXT");
  ensureColumn(db, "chat_sessions", "source", "source TEXT NOT NULL DEFAULT 'app'");
  ensureColumn(
    db,
    "local_documents",
    "sync_target",
    "sync_target TEXT NOT NULL DEFAULT 'docmost'",
  );
  ensureColumn(db, "local_tickets", "sync_provider", "sync_provider TEXT");
  ensureColumn(db, "local_tickets", "parent_id", "parent_id TEXT");
  ensureColumn(db, "local_tickets", "depends_on", "depends_on TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "local_tickets", "related_to", "related_to TEXT NOT NULL DEFAULT '[]'");

  // BG-6: konfigurasi run supaya run yang terputus bisa dilanjutkan
  // (`resumeChatRun`) tanpa menebak provider/model/mode yang dipakai.
  ensureColumn(db, "chat_runs", "provider_id", "provider_id TEXT");
  ensureColumn(db, "chat_runs", "model", "model TEXT");
  ensureColumn(db, "chat_runs", "mode", "mode TEXT NOT NULL DEFAULT 'build'");
  ensureColumn(db, "chat_runs", "skill_id", "skill_id TEXT");
  ensureColumn(db, "chat_runs", "max_steps", "max_steps INTEGER");
  ensureColumn(db, "chat_runs", "temperature", "temperature REAL");

  // NEXT-6: worktree git terisolasi milik run (Build paralel / "Dream Mode").
  // `worktree_path` = root worktree yang dipakai agent, `NULL` = working tree utama.
  ensureColumn(db, "chat_runs", "worktree_path", "worktree_path TEXT");
  ensureColumn(db, "chat_runs", "worktree_branch", "worktree_branch TEXT");

  try {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_chat_sessions_project ON chat_sessions(project_id);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id);
      CREATE INDEX IF NOT EXISTS idx_chat_runs_project ON chat_runs(project_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_chat_runs_status ON chat_runs(status);
      CREATE INDEX IF NOT EXISTS idx_chat_run_steps_run ON chat_run_steps(run_id, seq);
      CREATE INDEX IF NOT EXISTS idx_local_tickets_project ON local_tickets(project_id);
      CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at);
      CREATE INDEX IF NOT EXISTS idx_roles_provider ON roles(provider_id);
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_project ON workflow_runs(project_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow ON workflow_runs(project_id, workflow_slug, created_at);
      CREATE INDEX IF NOT EXISTS idx_workflow_steps_run ON workflow_run_steps(run_id);
      CREATE INDEX IF NOT EXISTS idx_workflow_schedules_next ON workflow_schedules(enabled, next_run_at);
      CREATE INDEX IF NOT EXISTS idx_workflow_sessions_project ON workflow_sessions(project_id);
      CREATE INDEX IF NOT EXISTS idx_workflow_session_messages ON workflow_session_messages(session_id);
    `);
    db.prepare(
      "UPDATE roles SET provider_id = NULL WHERE provider_id IS NOT NULL " +
        "AND provider_id NOT IN (SELECT id FROM llm_providers)",
    ).run();
  } catch {
    // DB may be locked/readonly when another process holds it (e.g. desktop + tests).
  }

  const llmInfo = db.prepare("PRAGMA table_info(llm_providers)").all() as Array<{ name: string }>;
  if (llmInfo.some((row) => row.name === "project_id")) {
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec(`
      CREATE TABLE llm_providers_global (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        provider   TEXT NOT NULL DEFAULT 'openai',
        model      TEXT,
        base_url   TEXT,
        api_key    TEXT,
        mode       TEXT NOT NULL DEFAULT 'api',
        config     TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT OR IGNORE INTO llm_providers_global
        (id, name, provider, model, base_url, api_key, mode, config, created_at, updated_at)
      SELECT id, name, provider, model, base_url, api_key, mode, config, created_at, updated_at
      FROM llm_providers;
      DROP TABLE llm_providers;
      ALTER TABLE llm_providers_global RENAME TO llm_providers;
      PRAGMA foreign_keys = ON;
    `);
  }

  const legacy = db
    .prepare(
      "SELECT id, project_id, mode, config, secret_ref FROM project_integrations WHERE kind = 'llm'",
    )
    .all() as Array<{
      id: string;
      project_id: string;
      mode: string;
      config: string;
      secret_ref: string | null;
    }>;

  for (const row of legacy) {
    let cfg: Record<string, unknown> = {};
    try {
      cfg = JSON.parse(row.config) as Record<string, unknown>;
    } catch {
      cfg = {};
    }
    db.prepare(
      `INSERT OR IGNORE INTO llm_providers
        (id, name, provider, model, base_url, mode, config)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id,
      "Default",
      typeof cfg.provider === "string" ? cfg.provider : "openai",
      typeof cfg.model === "string" ? cfg.model : null,
      typeof cfg.baseUrl === "string" ? cfg.baseUrl : null,
      row.mode,
      row.config,
    );
    db.prepare("DELETE FROM project_integrations WHERE id = ?").run(row.id);
  }
}

export async function getDb(): Promise<DatabaseSync> {
  if (instance) return instance;
  await ensureAppDataDir();
  const db = new DatabaseSync(dbPath());
  db.exec(SCHEMA);
  migrate(db);
  instance = db;
  return db;
}

export function closeDb(): void {
  instance?.close();
  instance = null;
}

function rows<T>(result: unknown): T[] {
  return (result as T[]) ?? [];
}

export async function listProjects(): Promise<ProjectRow[]> {
  const db = await getDb();
  return rows<ProjectRow>(db.prepare("SELECT * FROM projects ORDER BY created_at DESC").all());
}

export async function getProject(id: string): Promise<ProjectRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
  return (row as ProjectRow | undefined) ?? null;
}

export interface CreateProjectInput {
  id: string;
  name: string;
  workspacePath?: string;
  documentPath?: string;
  docmostSpaceId?: string;
  jiraProjectKey?: string;
  githubRepo?: string;
}

export async function createProject(input: CreateProjectInput): Promise<ProjectRow> {
  const db = await getDb();
  db.prepare(
    `INSERT INTO projects (id, name, workspace_path, document_path, docmost_space_id, jira_project_key, github_repo)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.name,
    input.workspacePath ?? null,
    input.documentPath ?? null,
    input.docmostSpaceId ?? null,
    input.jiraProjectKey ?? null,
    input.githubRepo ?? null,
  );
  const created = await getProject(input.id);
  return created!;
}

export interface UpdateProjectInput {
  name?: string;
  workspacePath?: string | null;
  documentPath?: string | null;
  docmostSpaceId?: string | null;
  jiraProjectKey?: string | null;
  githubRepo?: string | null;
}

export async function updateProject(
  id: string,
  input: UpdateProjectInput,
): Promise<ProjectRow | null> {
  const existing = await getProject(id);
  if (!existing) return null;
  const db = await getDb();
  db.prepare(
    `UPDATE projects SET
       name = ?, workspace_path = ?, document_path = ?, docmost_space_id = ?,
       jira_project_key = ?, github_repo = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    input.name ?? existing.name,
    input.workspacePath !== undefined ? input.workspacePath : existing.workspace_path,
    input.documentPath !== undefined ? input.documentPath : existing.document_path,
    input.docmostSpaceId !== undefined ? input.docmostSpaceId : existing.docmost_space_id,
    input.jiraProjectKey !== undefined ? input.jiraProjectKey : existing.jira_project_key,
    input.githubRepo !== undefined ? input.githubRepo : existing.github_repo,
    id,
  );
  return await getProject(id);
}

export async function deleteProject(id: string): Promise<boolean> {
  const existing = await getProject(id);
  if (!existing) return false;
  const db = await getDb();
  db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  return true;
}

async function decodeIntegrationRow(
  row: IntegrationRow | null | undefined,
): Promise<IntegrationRow | null> {
  if (!row) return null;
  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(row.config) as Record<string, unknown>;
  } catch {
    return row;
  }
  const decrypted = await decryptConfigSecrets(config);
  return { ...row, config: JSON.stringify(decrypted) };
}

export async function listIntegrations(projectId: string): Promise<IntegrationRow[]> {
  const db = await getDb();
  const list = rows<IntegrationRow>(
    db.prepare("SELECT * FROM project_integrations WHERE project_id = ? ORDER BY kind").all(
      projectId,
    ),
  );
  const out: IntegrationRow[] = [];
  for (const row of list) {
    const decoded = await decodeIntegrationRow(row);
    if (decoded) out.push(decoded);
  }
  return out;
}

export async function getIntegration(
  projectId: string,
  kind: IntegrationKind,
): Promise<IntegrationRow | null> {
  const db = await getDb();
  const row = db.prepare(
    "SELECT * FROM project_integrations WHERE project_id = ? AND kind = ?",
  ).get(projectId, kind);
  return await decodeIntegrationRow(row as IntegrationRow | undefined);
}

export interface UpsertIntegrationInput {
  id: string;
  projectId: string;
  kind: IntegrationKind;
  mode: IntegrationMode;
  config: Record<string, unknown>;
}

export async function upsertIntegration(
  input: UpsertIntegrationInput,
): Promise<IntegrationRow> {
  const db = await getDb();
  const encryptedConfig = await encryptConfigSecrets(input.config);
  db.prepare(
    `INSERT INTO project_integrations (id, project_id, kind, mode, config, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (project_id, kind) DO UPDATE SET
       mode = excluded.mode,
       config = excluded.config,
       updated_at = datetime('now')`,
  ).run(
    input.id,
    input.projectId,
    input.kind,
    input.mode,
    JSON.stringify(encryptedConfig),
  );
  const saved = await getIntegration(input.projectId, input.kind);
  return saved!;
}

export async function appendEvent(type: string, payload: unknown): Promise<void> {
  const db = await getDb();
  db.prepare("INSERT INTO events (type, payload) VALUES (?, ?)").run(
    type,
    JSON.stringify(payload ?? null),
  );
}

export async function recentEvents(limit = 50): Promise<EventRow[]> {
  const db = await getDb();
  return rows<EventRow>(
    db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT ?").all(limit),
  );
}

export async function pruneEvents(keep = 1000): Promise<void> {
  const db = await getDb();
  db.prepare(
    "DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)",
  ).run(keep);
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

async function decodeLlmRow(
  row: LlmProviderRow | null | undefined,
): Promise<LlmProviderRow | null> {
  if (!row) return null;
  const decryptedConfig = await decryptConfigSecrets(parseJsonObject(row.config));
  return {
    ...row,
    api_key: await decryptSecretValue(row.api_key),
    config: JSON.stringify(decryptedConfig),
  };
}

export async function listLlmProviders(): Promise<LlmProviderRow[]> {
  const db = await getDb();
  const list = rows<LlmProviderRow>(
    db.prepare("SELECT * FROM llm_providers ORDER BY created_at").all(),
  );
  const out: LlmProviderRow[] = [];
  for (const row of list) {
    const decoded = await decodeLlmRow(row);
    if (decoded) out.push(decoded);
  }
  return out;
}

export async function getLlmProvider(id: string): Promise<LlmProviderRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM llm_providers WHERE id = ?").get(id);
  return await decodeLlmRow(row as LlmProviderRow | undefined);
}

export interface LlmProviderInputRow {
  id: string;
  name: string;
  provider: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  mode: IntegrationMode;
  config?: Record<string, unknown>;
}

export async function createLlmProvider(input: LlmProviderInputRow): Promise<LlmProviderRow> {
  const db = await getDb();
  const apiKey = await encryptSecretValue(input.apiKey ?? null);
  const config = await encryptConfigSecrets(input.config ?? {});
  db.prepare(
    `INSERT INTO llm_providers
       (id, name, provider, model, base_url, api_key, mode, config)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.name,
    input.provider,
    input.model ?? null,
    input.baseUrl ?? null,
    apiKey,
    input.mode,
    JSON.stringify(config),
  );
  return (await getLlmProvider(input.id))!;
}

export async function updateLlmProvider(
  id: string,
  input: Omit<LlmProviderInputRow, "id">,
): Promise<LlmProviderRow | null> {
  const db = await getDb();
  const existing = db.prepare("SELECT config FROM llm_providers WHERE id = ?").get(id) as
    | { config: string }
    | undefined;
  if (!existing) return null;
  const apiKey = await encryptSecretValue(input.apiKey ?? null);
  const config = input.config !== undefined
    ? await encryptConfigSecrets(input.config)
    : parseJsonObject(existing.config);
  db.prepare(
    `UPDATE llm_providers SET
       name = ?, provider = ?, model = ?, base_url = ?, api_key = ?, mode = ?,
       config = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    input.name,
    input.provider,
    input.model ?? null,
    input.baseUrl ?? null,
    apiKey,
    input.mode,
    JSON.stringify(config),
    id,
  );
  return await getLlmProvider(id);
}

export async function updateLlmProviderConfig(
  id: string,
  config: Record<string, unknown>,
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE llm_providers SET config = ?, updated_at = datetime('now') WHERE id = ?",
  ).run(JSON.stringify(config), id);
}

export async function deleteLlmProvider(id: string): Promise<void> {
  const db = await getDb();
  withTransaction(db, () => {
    db.prepare("UPDATE roles SET provider_id = NULL WHERE provider_id = ?").run(id);
    db.prepare("DELETE FROM llm_providers WHERE id = ?").run(id);
  });
}

export interface ChatSessionRow {
  id: string;
  project_id: string;
  title: string;
  cursor_agent_id: string | null;
  cli_session_id: string | null;
  cli_provider_id: string | null;
  source: string;
  created_at: string;
  updated_at: string;
}

export interface ChatChange {
  path: string;
  action: "create" | "update";
  diff: string;
  added: number;
  removed: number;
}

export interface ChatMessageRow {
  id: string;
  session_id: string;
  role: string;
  content: string;
  changes: string | null;
  created_at: string;
}

export async function createChatSession(
  projectId: string,
  title: string,
  options: { source?: string; cursorAgentId?: string | null } = {},
): Promise<ChatSessionRow> {
  const db = await getDb();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO chat_sessions (id, project_id, title, source, cursor_agent_id) VALUES (?, ?, ?, ?, ?)",
  ).run(
    id,
    projectId,
    title,
    options.source ?? "app",
    options.cursorAgentId ?? null,
  );
  return (await getChatSession(id))!;
}

export async function getChatSession(id: string): Promise<ChatSessionRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM chat_sessions WHERE id = ?").get(id);
  return (row as ChatSessionRow | undefined) ?? null;
}

export async function listChatSessions(projectId: string): Promise<ChatSessionRow[]> {
  const db = await getDb();
  return rows<ChatSessionRow>(
    db
      .prepare("SELECT * FROM chat_sessions WHERE project_id = ? ORDER BY updated_at DESC")
      .all(projectId),
  );
}

export async function findChatSessionByCursorAgentId(
  projectId: string,
  cursorAgentId: string,
): Promise<ChatSessionRow | null> {
  const db = await getDb();
  const row = db
    .prepare(
      "SELECT * FROM chat_sessions WHERE project_id = ? AND cursor_agent_id = ? LIMIT 1",
    )
    .get(projectId, cursorAgentId);
  return (row as ChatSessionRow | undefined) ?? null;
}

export async function setChatSessionCursorAgentId(
  sessionId: string,
  cursorAgentId: string,
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE chat_sessions SET cursor_agent_id = ?, updated_at = datetime('now') WHERE id = ?",
  ).run(cursorAgentId, sessionId);
}

/** Simpan / hapus referensi sesi CLI native (`--resume` / `--conversation`). */
export async function updateChatSessionCliRef(
  sessionId: string,
  providerId: string | null,
  cliSessionId: string | null,
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE chat_sessions SET cli_provider_id = ?, cli_session_id = ?, updated_at = datetime('now') " +
      "WHERE id = ?",
  ).run(providerId, cliSessionId, sessionId);
}

export async function upsertImportedCursorSession(input: {
  projectId: string;
  cursorAgentId: string;
  title: string;
  updatedAtMs?: number;
}): Promise<ChatSessionRow> {
  const existing = await findChatSessionByCursorAgentId(input.projectId, input.cursorAgentId);
  const db = await getDb();
  const title = input.title.trim().slice(0, 120) || "Cursor chat";
  const updatedAt = input.updatedAtMs
    ? new Date(input.updatedAtMs).toISOString().replace("T", " ").slice(0, 19)
    : undefined;

  if (existing) {
    if (updatedAt) {
      db.prepare(
        "UPDATE chat_sessions SET title = ?, source = 'cursor', updated_at = ?, cursor_agent_id = ? " +
          "WHERE id = ?",
      ).run(title, updatedAt, input.cursorAgentId, existing.id);
    } else {
      db.prepare(
        "UPDATE chat_sessions SET title = ?, source = 'cursor', cursor_agent_id = ?, " +
          "updated_at = datetime('now') WHERE id = ?",
      ).run(title, input.cursorAgentId, existing.id);
    }
    return (await getChatSession(existing.id))!;
  }

  const id = crypto.randomUUID();
  if (updatedAt) {
    db.prepare(
      "INSERT INTO chat_sessions (id, project_id, title, source, cursor_agent_id, updated_at) " +
        "VALUES (?, ?, ?, 'cursor', ?, ?)",
    ).run(id, input.projectId, title, input.cursorAgentId, updatedAt);
  } else {
    db.prepare(
      "INSERT INTO chat_sessions (id, project_id, title, source, cursor_agent_id) " +
        "VALUES (?, ?, ?, 'cursor', ?)",
    ).run(id, input.projectId, title, input.cursorAgentId);
  }
  return (await getChatSession(id))!;
}

export async function listChatMessages(sessionId: string): Promise<ChatMessageRow[]> {
  const db = await getDb();
  return rows<ChatMessageRow>(
    db
      .prepare("SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at, rowid")
      .all(sessionId),
  );
}

/** Mengembalikan id pesan (dipakai sebagai watermark compaction NEXT-4). */
export async function appendChatMessage(
  sessionId: string,
  role: string,
  content: string,
  changes: ChatChange[] = [],
): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  withTransaction(db, () => {
    db.prepare(
      "INSERT INTO chat_messages (id, session_id, role, content, changes) VALUES (?, ?, ?, ?, ?)",
    ).run(
      id,
      sessionId,
      role,
      content,
      changes.length ? JSON.stringify(changes) : null,
    );
    db.prepare("UPDATE chat_sessions SET updated_at = datetime('now') WHERE id = ?").run(sessionId);
  });
  return id;
}

export async function deleteChatSession(id: string): Promise<void> {
  const db = await getDb();
  withTransaction(db, () => {
    db.prepare("DELETE FROM chat_messages WHERE session_id = ?").run(id);
    db.prepare("DELETE FROM chat_usage WHERE session_id = ?").run(id);
    db.prepare("DELETE FROM chat_compactions WHERE session_id = ?").run(id);
    db.prepare("DELETE FROM chat_sessions WHERE id = ?").run(id);
  });
}

export interface LocalTicketRow {
  id: string;
  project_id: string;
  title: string;
  description: string;
  status: string;
  priority: string | null;
  type: string;
  assignee: string | null;
  labels: string;
  parent_id: string | null;
  depends_on: string;
  related_to: string;
  jira_key: string | null;
  sync_provider: string | null;
  sync_status: string;
  sync_error: string | null;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocalTicketInput {
  title: string;
  description?: string;
  status?: string;
  priority?: string | null;
  type?: string;
  assignee?: string;
  labels?: string[];
  parentId?: string | null;
  dependsOn?: string[];
  relatedTo?: string[];
}

export async function createLocalTicket(
  projectId: string,
  input: LocalTicketInput,
): Promise<LocalTicketRow> {
  const db = await getDb();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO local_tickets (id, project_id, title, description, status, priority, type, assignee, labels, parent_id, depends_on, related_to) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    projectId,
    input.title,
    sanitizeHtml(input.description ?? ""),
    input.status ?? "Backlog",
    input.priority ?? null,
    input.type ?? "Task",
    input.assignee ?? null,
    JSON.stringify(input.labels ?? []),
    input.parentId ?? null,
    JSON.stringify(input.dependsOn ?? []),
    JSON.stringify(input.relatedTo ?? []),
  );
  return (await getLocalTicket(id))!;
}

export async function getLocalTicket(id: string): Promise<LocalTicketRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM local_tickets WHERE id = ?").get(id);
  return (row as LocalTicketRow | undefined) ?? null;
}

export async function listLocalTickets(projectId: string): Promise<LocalTicketRow[]> {
  const db = await getDb();
  return rows<LocalTicketRow>(
    db
      .prepare("SELECT * FROM local_tickets WHERE project_id = ? ORDER BY created_at DESC")
      .all(projectId),
  );
}

export interface LocalTicketPatch {
  title?: string;
  description?: string;
  status?: string;
  priority?: string | null;
  type?: string;
  assignee?: string | null;
  labels?: string[];
  parentId?: string | null;
  dependsOn?: string[];
  relatedTo?: string[];
}

export async function updateLocalTicket(
  id: string,
  patch: LocalTicketPatch,
): Promise<LocalTicketRow | null> {
  const db = await getDb();
  const existing = await getLocalTicket(id);
  if (!existing) return null;
  db.prepare(
    "UPDATE local_tickets SET title = ?, description = ?, status = ?, priority = ?, type = ?, " +
      "assignee = ?, labels = ?, parent_id = ?, depends_on = ?, related_to = ?, " +
      "updated_at = datetime('now') WHERE id = ?",
  ).run(
    patch.title ?? existing.title,
    patch.description === undefined ? existing.description : sanitizeHtml(patch.description),
    patch.status ?? existing.status,
    patch.priority === undefined ? existing.priority : patch.priority,
    patch.type ?? existing.type,
    patch.assignee === undefined ? existing.assignee : patch.assignee,
    patch.labels ? JSON.stringify(patch.labels) : existing.labels,
    patch.parentId === undefined ? existing.parent_id : patch.parentId,
    patch.dependsOn ? JSON.stringify(patch.dependsOn) : existing.depends_on,
    patch.relatedTo ? JSON.stringify(patch.relatedTo) : existing.related_to,
    id,
  );
  return await getLocalTicket(id);
}

export async function deleteLocalTicket(id: string): Promise<void> {
  const db = await getDb();
  db.prepare("DELETE FROM local_tickets WHERE id = ?").run(id);
}

export interface LocalTicketBatchItem extends LocalTicketInput {
  /** Referensi sementara di dalam batch (mis. "T1") untuk parentRef/dependsOnRefs. */
  ref?: string;
  parentRef?: string | null;
  dependsOnRefs?: string[];
}

/**
 * PROD-8: buat banyak tiket sekaligus (breakdown PRD → epic/story).
 *
 * Satu transaksi: bila satu baris gagal, seluruh batch di-rollback sehingga
 * tidak ada tiket setengah jadi. `parentRef`/`dependsOnRefs` menunjuk `ref`
 * item lain di batch yang sama (di-resolve ke UUID hasil generate di sini).
 */
export async function createLocalTicketsBatch(
  projectId: string,
  items: LocalTicketBatchItem[],
): Promise<LocalTicketRow[]> {
  const db = await getDb();
  const ids: string[] = [];
  const idByRef = new Map<string, string>();
  items.forEach((item, index) => {
    const id = crypto.randomUUID();
    ids.push(id);
    idByRef.set(item.ref?.trim() || `T${index + 1}`, id);
  });
  withTransaction(db, () => {
    items.forEach((item, index) => {
      const id = ids[index];
      const parentId = item.parentRef ? idByRef.get(item.parentRef.trim()) ?? null : null;
      if (item.parentRef && !parentId) {
        throw new Error(`Parent "${item.parentRef}" tidak ada di batch.`);
      }
      const dependsOn: string[] = [];
      for (const ref of item.dependsOnRefs ?? []) {
        const target = idByRef.get(String(ref).trim());
        if (!target) throw new Error(`Dependensi "${ref}" tidak ada di batch.`);
        if (target !== id && !dependsOn.includes(target)) dependsOn.push(target);
      }
      db.prepare(
        "INSERT INTO local_tickets (id, project_id, title, description, status, priority, type, " +
          "assignee, labels, parent_id, depends_on, related_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        id,
        projectId,
        item.title,
        sanitizeHtml(item.description ?? ""),
        item.status ?? "Backlog",
        item.priority ?? null,
        item.type ?? "Task",
        item.assignee ?? null,
        JSON.stringify(item.labels ?? []),
        parentId,
        JSON.stringify(dependsOn),
        "[]",
      );
    });
  });
  const created: LocalTicketRow[] = [];
  for (const id of ids) {
    const row = await getLocalTicket(id);
    if (row) created.push(row);
  }
  return created;
}

export async function markLocalTicketSynced(
  id: string,
  remoteKey: string,
  provider: "jira" | "clickup" | "linear" = "jira",
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE local_tickets SET jira_key = ?, sync_provider = ?, sync_status = 'synced', " +
      "sync_error = NULL, synced_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
  ).run(remoteKey, provider, id);
}

export async function markLocalTicketSyncError(id: string, message: string): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE local_tickets SET sync_status = 'error', sync_error = ?, updated_at = datetime('now') " +
      "WHERE id = ?",
  ).run(message, id);
}

export interface LocalDocumentMetaRow {
  project_id: string;
  path: string;
  page_id: string | null;
  sync_target: string | null;
  sync_status: string;
  sync_error: string | null;
  synced_at: string | null;
  updated_at: string;
}

export async function listLocalDocumentMeta(projectId: string): Promise<LocalDocumentMetaRow[]> {
  const db = await getDb();
  return rows<LocalDocumentMetaRow>(
    db.prepare("SELECT * FROM local_documents WHERE project_id = ?").all(projectId),
  );
}

export async function getLocalDocumentMeta(
  projectId: string,
  path: string,
): Promise<LocalDocumentMetaRow | null> {
  const db = await getDb();
  const row = db
    .prepare("SELECT * FROM local_documents WHERE project_id = ? AND path = ?")
    .get(projectId, path);
  return (row as LocalDocumentMetaRow | undefined) ?? null;
}

export async function markLocalDocumentSynced(
  projectId: string,
  path: string,
  pageId: string,
  syncTarget = "docmost",
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "INSERT INTO local_documents (project_id, path, page_id, sync_target, sync_status, sync_error, synced_at, updated_at) " +
      "VALUES (?, ?, ?, ?, 'synced', NULL, datetime('now'), datetime('now')) " +
      "ON CONFLICT(project_id, path) DO UPDATE SET page_id = excluded.page_id, " +
      "sync_target = excluded.sync_target, sync_status = 'synced', sync_error = NULL, " +
      "synced_at = datetime('now'), updated_at = datetime('now')",
  ).run(projectId, path, pageId, syncTarget);
}

export async function markLocalDocumentSyncError(
  projectId: string,
  path: string,
  message: string,
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "INSERT INTO local_documents (project_id, path, sync_status, sync_error, updated_at) " +
      "VALUES (?, ?, 'error', ?, datetime('now')) " +
      "ON CONFLICT(project_id, path) DO UPDATE SET sync_status = 'error', " +
      "sync_error = excluded.sync_error, updated_at = datetime('now')",
  ).run(projectId, path, message);
}

export async function moveLocalDocumentMeta(
  projectId: string,
  from: string,
  to: string,
): Promise<void> {
  if (from === to) return;
  const db = await getDb();
  withTransaction(db, () => {
    const existing = db
      .prepare("SELECT * FROM local_documents WHERE project_id = ? AND path = ?")
      .get(projectId, from) as LocalDocumentMetaRow | undefined;
    db.prepare("DELETE FROM local_documents WHERE project_id = ? AND path = ?").run(
      projectId,
      from,
    );
    if (!existing) return;
    db.prepare(
      "INSERT INTO local_documents (project_id, path, page_id, sync_target, sync_status, sync_error, synced_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))",
    ).run(
      projectId,
      to,
      existing.page_id,
      existing.sync_target ?? "docmost",
      existing.sync_status,
      existing.sync_error,
      existing.synced_at,
    );
  });
}

export async function deleteLocalDocumentMeta(projectId: string, path: string): Promise<void> {
  const db = await getDb();
  db.prepare("DELETE FROM local_documents WHERE project_id = ? AND path = ?").run(projectId, path);
}

export async function getAppSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as
    | { value?: string }
    | undefined;
  return row?.value ?? null;
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
  ).run(key, value);
}

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  persona: string;
  provider_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoleInput {
  name: string;
  description?: string;
  persona: string;
  providerId?: string;
}

export async function listRoles(): Promise<RoleRow[]> {
  const db = await getDb();
  return rows<RoleRow>(db.prepare("SELECT * FROM roles ORDER BY created_at").all());
}

export async function getRole(id: string): Promise<RoleRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM roles WHERE id = ?").get(id);
  return (row as RoleRow | undefined) ?? null;
}

export async function createRole(input: RoleInput): Promise<RoleRow> {
  const db = await getDb();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO roles (id, name, description, persona, provider_id) VALUES (?, ?, ?, ?, ?)",
  ).run(
    id,
    input.name,
    input.description ?? null,
    input.persona,
    input.providerId ?? null,
  );
  return (await getRole(id))!;
}

export async function updateRole(id: string, input: RoleInput): Promise<RoleRow | null> {
  const db = await getDb();
  const existing = await getRole(id);
  if (!existing) return null;
  db.prepare(
    "UPDATE roles SET name = ?, description = ?, persona = ?, provider_id = ?, " +
      "updated_at = datetime('now') WHERE id = ?",
  ).run(
    input.name,
    input.description ?? null,
    input.persona,
    input.providerId ?? null,
    id,
  );
  return await getRole(id);
}

export async function deleteRole(id: string): Promise<void> {
  const db = await getDb();
  db.prepare("DELETE FROM roles WHERE id = ?").run(id);
}

export type WorkflowRunStatus =
  | "running"
  | "success"
  | "failed"
  | "canceled"
  | "interrupted";

export type WorkflowStepStatus =
  | "pending"
  | "running"
  | "success"
  | "failed"
  | "skipped"
  | "canceled";

export interface WorkflowRunRow {
  id: string;
  project_id: string;
  workflow_slug: string;
  workflow_name: string;
  workflow_path: string;
  yaml: string;
  status: WorkflowRunStatus;
  trigger: string;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface WorkflowRunStepRow {
  id: string;
  run_id: string;
  step_id: string;
  status: WorkflowStepStatus;
  command: string;
  exit_code: number | null;
  log: string;
  started_at: string | null;
  finished_at: string | null;
}

export async function createWorkflowRun(input: {
  projectId: string;
  slug: string;
  name: string;
  path: string;
  yaml: string;
  trigger?: string;
}): Promise<WorkflowRunRow> {
  const db = await getDb();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO workflow_runs (id, project_id, workflow_slug, workflow_name, workflow_path, yaml, " +
      "status, trigger, started_at) VALUES (?, ?, ?, ?, ?, ?, 'running', ?, datetime('now'))",
  ).run(
    id,
    input.projectId,
    input.slug,
    input.name,
    input.path,
    input.yaml,
    input.trigger ?? "manual",
  );
  return (await getWorkflowRun(id))!;
}

export async function getWorkflowRun(id: string): Promise<WorkflowRunRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(id);
  return (row as WorkflowRunRow | undefined) ?? null;
}

export async function updateWorkflowRun(
  id: string,
  status: WorkflowRunStatus,
  error?: string,
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE workflow_runs SET status = ?, error = ?, " +
      "finished_at = CASE WHEN ? = 'running' THEN finished_at ELSE datetime('now') END WHERE id = ?",
  ).run(status, error ?? null, status, id);
}

export async function findActiveWorkflowRun(
  projectId: string,
  slug: string,
): Promise<WorkflowRunRow | null> {
  const db = await getDb();
  const row = db
    .prepare(
      "SELECT * FROM workflow_runs WHERE project_id = ? AND workflow_slug = ? AND status = 'running' " +
        "ORDER BY created_at DESC LIMIT 1",
    )
    .get(projectId, slug);
  return (row as WorkflowRunRow | undefined) ?? null;
}

export async function listWorkflowRuns(
  projectId: string,
  slug?: string,
  limit = 50,
): Promise<WorkflowRunRow[]> {
  const db = await getDb();
  const capped = Math.min(Math.max(limit, 1), 200);
  if (slug) {
    return rows<WorkflowRunRow>(
      db
        .prepare(
          "SELECT * FROM workflow_runs WHERE project_id = ? AND workflow_slug = ? " +
            "ORDER BY created_at DESC LIMIT ?",
        )
        .all(projectId, slug, capped),
    );
  }
  return rows<WorkflowRunRow>(
    db
      .prepare(
        "SELECT * FROM workflow_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(projectId, capped),
  );
}

export async function deleteWorkflowRun(id: string): Promise<boolean> {
  const db = await getDb();
  const result = db.prepare("DELETE FROM workflow_runs WHERE id = ?").run(id);
  return Number(result.changes ?? 0) > 0;
}

export async function createWorkflowRunStep(
  runId: string,
  stepId: string,
  command: string,
): Promise<WorkflowRunStepRow> {
  const db = await getDb();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO workflow_run_steps (id, run_id, step_id, command) VALUES (?, ?, ?, ?)",
  ).run(id, runId, stepId, command);
  return (await getWorkflowRunStep(id))!;
}

export async function getWorkflowRunStep(id: string): Promise<WorkflowRunStepRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM workflow_run_steps WHERE id = ?").get(id);
  return (row as WorkflowRunStepRow | undefined) ?? null;
}

export async function listWorkflowRunSteps(runId: string): Promise<WorkflowRunStepRow[]> {
  const db = await getDb();
  return rows<WorkflowRunStepRow>(
    db.prepare("SELECT * FROM workflow_run_steps WHERE run_id = ? ORDER BY rowid").all(runId),
  );
}

export async function updateWorkflowRunStep(
  id: string,
  patch: {
    status: WorkflowStepStatus;
    exitCode?: number | null;
    log?: string;
    startedAt?: boolean;
  },
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE workflow_run_steps SET status = ?, exit_code = ?, log = ?, " +
      "started_at = CASE WHEN ? THEN datetime('now') ELSE started_at END, " +
      "finished_at = CASE WHEN ? IN ('success','failed','skipped','canceled') THEN datetime('now') ELSE finished_at END " +
      "WHERE id = ?",
  ).run(
    patch.status,
    patch.exitCode ?? null,
    patch.log ?? "",
    patch.startedAt ? 1 : 0,
    patch.status,
    id,
  );
}

export async function markInterruptedWorkflowRuns(): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE workflow_runs SET status = 'interrupted', " +
      "error = COALESCE(error, 'Aplikasi berhenti saat run berjalan.'), finished_at = datetime('now') " +
      "WHERE status = 'running'",
  ).run();
  db.prepare(
    "UPDATE workflow_run_steps SET status = 'canceled', finished_at = datetime('now') " +
      "WHERE status IN ('pending','running')",
  ).run();
}

export interface WorkflowScheduleRow {
  project_id: string;
  workflow_slug: string;
  cron: string | null;
  timezone: string | null;
  enabled: number;
  events: string;
  next_run_at: string | null;
  last_run_at: string | null;
  last_run_id: string | null;
  updated_at: string;
}

export async function upsertWorkflowSchedule(input: {
  projectId: string;
  slug: string;
  cron?: string | null;
  timezone?: string | null;
  enabled: boolean;
  events: unknown[];
  nextRunAt?: string | null;
}): Promise<WorkflowScheduleRow> {
  const db = await getDb();
  db.prepare(
    "INSERT INTO workflow_schedules (project_id, workflow_slug, cron, timezone, enabled, events, " +
      "next_run_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now')) " +
      "ON CONFLICT(project_id, workflow_slug) DO UPDATE SET " +
      "cron = excluded.cron, timezone = excluded.timezone, enabled = excluded.enabled, " +
      "events = excluded.events, next_run_at = excluded.next_run_at, " +
      "updated_at = datetime('now')",
  ).run(
    input.projectId,
    input.slug,
    input.cron ?? null,
    input.timezone ?? null,
    input.enabled ? 1 : 0,
    JSON.stringify(input.events ?? []),
    input.nextRunAt ?? null,
  );
  return (await getWorkflowSchedule(input.projectId, input.slug))!;
}

export async function getWorkflowSchedule(
  projectId: string,
  slug: string,
): Promise<WorkflowScheduleRow | null> {
  const db = await getDb();
  const row = db
    .prepare(
      "SELECT * FROM workflow_schedules WHERE project_id = ? AND workflow_slug = ?",
    )
    .get(projectId, slug);
  return (row as WorkflowScheduleRow | undefined) ?? null;
}

export async function listWorkflowSchedules(
  projectId?: string,
): Promise<WorkflowScheduleRow[]> {
  const db = await getDb();
  if (projectId) {
    return rows<WorkflowScheduleRow>(
      db
        .prepare(
          "SELECT * FROM workflow_schedules WHERE project_id = ? ORDER BY workflow_slug",
        )
        .all(projectId),
    );
  }
  return rows<WorkflowScheduleRow>(
    db.prepare("SELECT * FROM workflow_schedules ORDER BY project_id, workflow_slug").all(),
  );
}

export async function listDueWorkflowSchedules(
  nowIso: string,
): Promise<WorkflowScheduleRow[]> {
  const db = await getDb();
  return rows<WorkflowScheduleRow>(
    db
      .prepare(
        "SELECT * FROM workflow_schedules WHERE enabled = 1 AND cron IS NOT NULL " +
          "AND next_run_at IS NOT NULL AND next_run_at <= ? " +
          "ORDER BY next_run_at ASC LIMIT 50",
      )
      .all(nowIso),
  );
}

export async function listEventWorkflowSchedules(
  eventType: string,
): Promise<WorkflowScheduleRow[]> {
  const db = await getDb();
  return rows<WorkflowScheduleRow>(
    db
      .prepare(
        "SELECT * FROM workflow_schedules WHERE enabled = 1 AND events != '[]' " +
          "AND events LIKE ?",
      )
      .all(`%${eventType}%`),
  );
}

export async function touchWorkflowScheduleRun(
  projectId: string,
  slug: string,
  patch: { nextRunAt?: string | null; lastRunAt?: string; lastRunId?: string },
): Promise<void> {
  const db = await getDb();
  const existing = await getWorkflowSchedule(projectId, slug);
  if (!existing) return;
  db.prepare(
    "UPDATE workflow_schedules SET next_run_at = ?, last_run_at = ?, last_run_id = ?, " +
      "updated_at = datetime('now') WHERE project_id = ? AND workflow_slug = ?",
  ).run(
    patch.nextRunAt === undefined ? existing.next_run_at : patch.nextRunAt,
    patch.lastRunAt ?? existing.last_run_at,
    patch.lastRunId ?? existing.last_run_id,
    projectId,
    slug,
  );
}

export async function setWorkflowScheduleEnabled(
  projectId: string,
  slug: string,
  enabled: boolean,
  nextRunAt?: string | null,
): Promise<WorkflowScheduleRow | null> {
  const db = await getDb();
  const existing = await getWorkflowSchedule(projectId, slug);
  if (!existing) return null;
  db.prepare(
    "UPDATE workflow_schedules SET enabled = ?, next_run_at = ?, updated_at = datetime('now') " +
      "WHERE project_id = ? AND workflow_slug = ?",
  ).run(
    enabled ? 1 : 0,
    nextRunAt === undefined ? existing.next_run_at : nextRunAt,
    projectId,
    slug,
  );
  return await getWorkflowSchedule(projectId, slug);
}

export async function deleteWorkflowSchedule(
  projectId: string,
  slug: string,
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "DELETE FROM workflow_schedules WHERE project_id = ? AND workflow_slug = ?",
  ).run(projectId, slug);
}

export interface WorkflowSessionRow {
  id: string;
  project_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface WorkflowSessionMessageRow {
  id: string;
  session_id: string;
  role: string;
  content: string;
  created_at: string;
}

export async function getOrCreateWorkflowSession(
  projectId: string,
  name: string,
): Promise<WorkflowSessionRow> {
  const db = await getDb();
  const existing = db
    .prepare("SELECT * FROM workflow_sessions WHERE project_id = ? AND name = ?")
    .get(projectId, name) as WorkflowSessionRow | undefined;
  if (existing) return existing;
  const id = crypto.randomUUID();
  try {
    db.prepare("INSERT INTO workflow_sessions (id, project_id, name) VALUES (?, ?, ?)").run(
      id,
      projectId,
      name,
    );
  } catch {
    const raced = db
      .prepare("SELECT * FROM workflow_sessions WHERE project_id = ? AND name = ?")
      .get(projectId, name) as unknown as WorkflowSessionRow | undefined;
    if (raced) return raced;
    throw new Error(`Gagal membuat session "${name}".`);
  }
  const row = db.prepare("SELECT * FROM workflow_sessions WHERE id = ?").get(id);
  return row as unknown as WorkflowSessionRow;
}

export async function listWorkflowSessionMessages(
  sessionId: string,
): Promise<WorkflowSessionMessageRow[]> {
  const db = await getDb();
  return rows<WorkflowSessionMessageRow>(
    db
      .prepare(
        "SELECT * FROM workflow_session_messages WHERE session_id = ? ORDER BY created_at, rowid",
      )
      .all(sessionId),
  );
}

export async function appendWorkflowSessionMessage(
  sessionId: string,
  role: string,
  content: string,
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "INSERT INTO workflow_session_messages (id, session_id, role, content) VALUES (?, ?, ?, ?)",
  ).run(crypto.randomUUID(), sessionId, role, content);
  db.prepare("UPDATE workflow_sessions SET updated_at = datetime('now') WHERE id = ?").run(
    sessionId,
  );
}

export async function listWorkflowSessions(projectId: string): Promise<WorkflowSessionRow[]> {
  const db = await getDb();
  return rows<WorkflowSessionRow>(
    db.prepare("SELECT * FROM workflow_sessions WHERE project_id = ? ORDER BY updated_at DESC").all(
      projectId,
    ),
  );
}

export type ChatRunStatus = "running" | "resumable" | "review" | "interrupted";

export interface ChatRunRow {
  id: string;
  project_id: string;
  session_id: string;
  status: string;
  pending_changes: string;
  error: string | null;
  created_at: string;
  finished_at: string | null;
  /** BG-6: konfigurasi run yang dipakai saat `resumeChatRun`. */
  provider_id: string | null;
  model: string | null;
  mode: string | null;
  skill_id: string | null;
  max_steps: number | null;
  temperature: number | null;
  /** NEXT-6: worktree terisolasi milik run (`null` = working tree utama). */
  worktree_path: string | null;
  worktree_branch: string | null;
}

/** Konfigurasi run yang dipersist (BG-6). `undefined`/`null` = jangan menimpa nilai lama. */
export interface ChatRunConfigInput {
  providerId?: string | null;
  model?: string | null;
  mode?: string | null;
  skillId?: string | null;
  maxSteps?: number | null;
  temperature?: number | null;
  /** NEXT-6: worktree terisolasi + branch-nya (dipakai resume & panel worktree). */
  worktreePath?: string | null;
  worktreeBranch?: string | null;
}

export async function upsertChatRun(input: {
  id: string;
  projectId: string;
  sessionId: string;
  status: ChatRunStatus;
  pendingChanges: string;
  finishedAt?: string | null;
  config?: ChatRunConfigInput;
}): Promise<void> {
  const db = await getDb();
  const config = input.config ?? {};
  db.prepare(
    "INSERT INTO chat_runs (id, project_id, session_id, status, pending_changes, finished_at, " +
      "provider_id, model, mode, skill_id, max_steps, temperature, " +
      "worktree_path, worktree_branch) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 'build'), ?, ?, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET status = excluded.status, " +
      "pending_changes = excluded.pending_changes, finished_at = excluded.finished_at, " +
      "provider_id = COALESCE(excluded.provider_id, chat_runs.provider_id), " +
      "model = COALESCE(excluded.model, chat_runs.model), " +
      "mode = COALESCE(?, chat_runs.mode), " +
      "skill_id = COALESCE(excluded.skill_id, chat_runs.skill_id), " +
      "max_steps = COALESCE(excluded.max_steps, chat_runs.max_steps), " +
      "temperature = COALESCE(excluded.temperature, chat_runs.temperature), " +
      "worktree_path = COALESCE(excluded.worktree_path, chat_runs.worktree_path), " +
      "worktree_branch = COALESCE(excluded.worktree_branch, chat_runs.worktree_branch)",
  ).run(
    input.id,
    input.projectId,
    input.sessionId,
    input.status,
    input.pendingChanges,
    input.finishedAt ?? null,
    config.providerId ?? null,
    config.model ?? null,
    config.mode ?? null,
    config.skillId ?? null,
    config.maxSteps ?? null,
    config.temperature ?? null,
    config.worktreePath ?? null,
    config.worktreeBranch ?? null,
    // Parameter kedua untuk `mode` (dipakai ON CONFLICT: null = jangan timpa).
    config.mode ?? null,
  );
}

export async function getChatRun(id: string): Promise<ChatRunRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM chat_runs WHERE id = ?").get(id);
  return (row as ChatRunRow | undefined) ?? null;
}

export async function findLatestPendingChatRun(projectId: string): Promise<ChatRunRow | null> {
  const db = await getDb();
  const row = db
    .prepare(
      "SELECT * FROM chat_runs WHERE project_id = ? AND status IN ('review','interrupted','resumable') " +
        "AND pending_changes != '[]' ORDER BY created_at DESC LIMIT 1",
    )
    .get(projectId);
  return (row as ChatRunRow | undefined) ?? null;
}

export async function listPendingChatRuns(): Promise<ChatRunRow[]> {
  const db = await getDb();
  return rows<ChatRunRow>(
    db
      .prepare(
        "SELECT * FROM chat_runs WHERE status IN ('review','interrupted','resumable') " +
          "AND pending_changes != '[]' ORDER BY created_at",
      )
      .all(),
  );
}

/**
 * NEXT-6: run yang punya worktree terisolasi. Dipakai panel worktree
 * (`GET /api/projects/:id/worktrees`) dan cleanup worktree yatim saat start.
 */
export interface ChatRunWorktreeRow {
  id: string;
  project_id: string;
  session_id: string;
  status: string;
  worktree_path: string;
  worktree_branch: string | null;
  created_at: string;
  finished_at: string | null;
}

export async function listChatRunWorktrees(): Promise<ChatRunWorktreeRow[]> {
  const db = await getDb();
  return rows<ChatRunWorktreeRow>(
    db
      .prepare(
        "SELECT id, project_id, session_id, status, worktree_path, worktree_branch, " +
          "created_at, finished_at FROM chat_runs " +
          "WHERE worktree_path IS NOT NULL AND worktree_path != '' ORDER BY created_at DESC",
      )
      .all(),
  );
}

/** Path worktree yang masih dirujuk record run (jangan dibersihkan saat start). */
export async function listChatRunWorktreePaths(): Promise<string[]> {
  const list = await listChatRunWorktrees();
  return [...new Set(list.map((row) => row.worktree_path).filter(Boolean))];
}

/** BG-6: run terputus yang journal-nya masih bisa dilanjutkan (per project). */
export async function listResumableChatRuns(projectId: string): Promise<ChatRunRow[]> {
  const db = await getDb();
  return rows<ChatRunRow>(
    db
      .prepare(
        "SELECT * FROM chat_runs WHERE project_id = ? AND status = 'resumable' " +
          "ORDER BY created_at DESC",
      )
      .all(projectId),
  );
}

export async function deleteChatRun(id: string): Promise<void> {
  const db = await getDb();
  withTransaction(db, () => {
    db.prepare("DELETE FROM chat_run_steps WHERE run_id = ?").run(id);
    db.prepare("DELETE FROM chat_runs WHERE id = ?").run(id);
  });
}

/**
 * Buang record review/interrupted lama milik project yang sudah tidak mungkin
 * dibuka UI (tab Review hanya menampilkan run terbaru). Tanpa ini, setelah run
 * terbaru di-Keep, record lama muncul kembali sebagai tab Review saat app
 * dibuka ulang. `status = 'resumable'` tidak disentuh (BG-6), dan record yang
 * masih memiliki worktree (NEXT-6) juga tidak — worktree-nya perlu tetap
 * terdaftar supaya bisa di-merge dari panel Worktrees.
 */
export async function pruneSupersededChatRuns(
  projectId: string,
  keepRunId?: string,
): Promise<void> {
  const db = await getDb();
  withTransaction(db, () => {
    const stale = rows<{ id: string }>(
      db
        .prepare(
          "SELECT id FROM chat_runs WHERE project_id = ? AND id != ? " +
            "AND status IN ('review','interrupted') " +
            "AND (worktree_path IS NULL OR worktree_path = '')",
        )
        .all(projectId, keepRunId ?? ""),
    );
    for (const row of stale) {
      db.prepare("DELETE FROM chat_run_steps WHERE run_id = ?").run(row.id);
      db.prepare("DELETE FROM chat_runs WHERE id = ?").run(row.id);
    }
  });
}

export async function markInterruptedChatRuns(): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE chat_runs SET status = 'interrupted', " +
      "error = COALESCE(error, 'Aplikasi berhenti saat chat run berjalan.'), " +
      "finished_at = COALESCE(finished_at, datetime('now')) WHERE status = 'running'",
  ).run();
}

/**
 * BG-6: bootstrap. Run `running` yang punya konfigurasi provider ditandai
 * `resumable` — journal-nya (`chat_run_steps`) masih bisa dilanjutkan lewat
 * `POST /api/projects/:id/chat/runs/:runId/resume`. Sisanya (tanpa konfigurasi)
 * jatuh ke `interrupted` seperti perilaku lama.
 */
export async function markResumableChatRuns(): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE chat_runs SET status = 'resumable', " +
      "error = COALESCE(error, 'Aplikasi berhenti saat chat run berjalan.'), " +
      "finished_at = COALESCE(finished_at, datetime('now')) " +
      "WHERE status = 'running' AND provider_id IS NOT NULL AND provider_id != ''",
  ).run();
  await markInterruptedChatRuns();
}

export async function pruneChatRuns(keepHours: number): Promise<void> {
  const db = await getDb();
  const modifier = `-${Math.max(1, Math.floor(keepHours))} hours`;
  db.prepare(
    "DELETE FROM chat_runs WHERE COALESCE(finished_at, created_at) < datetime('now', ?)",
  ).run(modifier);
}

/** BG-6: journal langkah run. Lihat `docs/data-model.md` (chat_run_steps). */
export type ChatRunStepType = "step" | "turn" | "tool_call" | "tool_result" | "needs_review";

export interface ChatRunStepRow {
  id: number;
  run_id: string;
  seq: number;
  type: string;
  tool_call_id: string | null;
  payload_json: string;
  created_at: string;
}

/**
 * Tambahkan satu baris journal. `seq` dihitung **di dalam transaksi** supaya
 * journal tidak pernah punya nomor ganda walau proses mati di tengah tulis.
 *
 * Baris yang membawa `toolCallId` di-upsert: `UNIQUE (run_id, tool_call_id)`
 * adalah kunci idempotency — satu tool call = satu baris (`tool_call` →
 * `tool_result`), jadi resume tahu persis tool mana yang sudah selesai.
 */
export async function appendChatRunStep(input: {
  runId: string;
  type: ChatRunStepType;
  payload: unknown;
  toolCallId?: string | null;
}): Promise<ChatRunStepRow> {
  const db = await getDb();
  const toolCallId = input.toolCallId ?? null;
  const payload = JSON.stringify(input.payload ?? null);
  let saved: ChatRunStepRow | undefined;
  withTransaction(db, () => {
    if (toolCallId) {
      const existing = db
        .prepare("SELECT * FROM chat_run_steps WHERE run_id = ? AND tool_call_id = ?")
        .get(input.runId, toolCallId) as ChatRunStepRow | undefined;
      if (existing) {
        db.prepare("UPDATE chat_run_steps SET type = ?, payload_json = ? WHERE id = ?").run(
          input.type,
          payload,
          existing.id,
        );
        saved = { ...existing, type: input.type, payload_json: payload };
        return;
      }
    }
    const next = db
      .prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM chat_run_steps WHERE run_id = ?")
      .get(input.runId) as { seq?: number } | undefined;
    const seq = Number(next?.seq ?? 1);
    db.prepare(
      "INSERT INTO chat_run_steps (run_id, seq, type, tool_call_id, payload_json) " +
        "VALUES (?, ?, ?, ?, ?)",
    ).run(input.runId, seq, input.type, toolCallId, payload);
    saved = {
      id: 0,
      run_id: input.runId,
      seq,
      type: input.type,
      tool_call_id: toolCallId,
      payload_json: payload,
      created_at: "",
    };
  });
  return saved!;
}

export async function listChatRunSteps(runId: string): Promise<ChatRunStepRow[]> {
  const db = await getDb();
  return rows<ChatRunStepRow>(
    db.prepare("SELECT * FROM chat_run_steps WHERE run_id = ? ORDER BY seq").all(runId),
  );
}

export async function getChatRunToolStep(
  runId: string,
  toolCallId: string,
): Promise<ChatRunStepRow | null> {
  const db = await getDb();
  const row = db
    .prepare("SELECT * FROM chat_run_steps WHERE run_id = ? AND tool_call_id = ?")
    .get(runId, toolCallId);
  return (row as ChatRunStepRow | undefined) ?? null;
}

export async function chatRunJournalSummary(
  runId: string,
): Promise<{ count: number; lastSeq: number }> {
  const db = await getDb();
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count, COALESCE(MAX(seq), 0) AS lastSeq " +
        "FROM chat_run_steps WHERE run_id = ?",
    )
    .get(runId) as { count?: number; lastSeq?: number } | undefined;
  return { count: Number(row?.count ?? 0), lastSeq: Number(row?.lastSeq ?? 0) };
}

/**
 * BG-6: buang journal lama supaya `data.db` tidak membengkak. Step milik run
 * yang masih `running`/`resumable` tidak pernah dipangkas (itu bahan resume).
 */
export async function pruneChatRunSteps(keepHours: number): Promise<void> {
  const db = await getDb();
  const modifier = `-${Math.max(1, Math.floor(keepHours))} hours`;
  db.prepare(
    "DELETE FROM chat_run_steps WHERE created_at < datetime('now', ?) " +
      "AND run_id NOT IN (SELECT id FROM chat_runs WHERE status IN ('running','resumable'))",
  ).run(modifier);
}

/* -------------------------------------------------------------------------- *
 * NEXT-4: pemakaian token, estimasi biaya, dan compaction sesi panjang.
 * -------------------------------------------------------------------------- */

export interface ChatUsageRow {
  id: string;
  session_id: string;
  project_id: string;
  provider_id: string | null;
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  /** NULL = harga model tidak diketahui (bukan 0). */
  cost_usd: number | null;
  created_at: string;
}

export interface ChatUsageInput {
  sessionId: string;
  projectId: string;
  providerId?: string | null;
  model?: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  /** `null` = harga model tidak diketahui. */
  costUsd: number | null;
}

export interface ChatUsageTotalsRow {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  /** Jumlah panggilan yang modelnya tanpa metadata harga. */
  unknownPriceCalls: number;
}

function count(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function appendChatUsage(input: ChatUsageInput): Promise<ChatUsageRow> {
  const db = await getDb();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO chat_usage (id, session_id, project_id, provider_id, model, input_tokens, " +
      "output_tokens, cached_tokens, cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    input.sessionId,
    input.projectId,
    input.providerId ?? null,
    input.model ?? null,
    Math.max(0, Math.round(input.inputTokens)),
    Math.max(0, Math.round(input.outputTokens)),
    Math.max(0, Math.round(input.cachedTokens ?? 0)),
    input.costUsd ?? null,
  );
  const row = db.prepare("SELECT * FROM chat_usage WHERE id = ?").get(id);
  return row as unknown as ChatUsageRow;
}

export async function listChatUsage(
  sessionId: string,
  limit = 500,
): Promise<ChatUsageRow[]> {
  const db = await getDb();
  return rows<ChatUsageRow>(
    db
      .prepare(
        "SELECT * FROM chat_usage WHERE session_id = ? ORDER BY created_at DESC, rowid DESC " +
          "LIMIT ?",
      )
      .all(sessionId, Math.max(1, Math.floor(limit))),
  );
}

/** Agregasi murni baris `chat_usage` → total (dipakai sesi & laporan). */
export function summarizeChatUsage(
  list: Array<Pick<ChatUsageRow, "input_tokens" | "output_tokens" | "cached_tokens" | "cost_usd">>,
): ChatUsageTotalsRow {
  const totals: ChatUsageTotalsRow = {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    costUsd: 0,
    unknownPriceCalls: 0,
  };
  for (const row of list) {
    totals.calls += 1;
    totals.inputTokens += count(row.input_tokens);
    totals.outputTokens += count(row.output_tokens);
    totals.cachedTokens += count(row.cached_tokens);
    if (row.cost_usd === null || row.cost_usd === undefined) {
      totals.unknownPriceCalls += 1;
      continue;
    }
    totals.costUsd += count(row.cost_usd);
  }
  totals.costUsd = Math.round(totals.costUsd * 1e8) / 1e8;
  return totals;
}

export async function chatUsageTotals(sessionId: string): Promise<ChatUsageTotalsRow> {
  return summarizeChatUsage(await listChatUsage(sessionId));
}

export interface ChatUsageSummaryRow extends ChatUsageTotalsRow {
  sessionId: string;
  sessionTitle: string;
  projectId: string;
  projectName: string;
  lastUsedAt: string | null;
}

/** Ringkasan pemakaian per sesi (dipakai `GET /api/reports/usage`). */
export async function listChatUsageSummary(limit = 50): Promise<ChatUsageSummaryRow[]> {
  const db = await getDb();
  const result = db
    .prepare(
      "SELECT u.session_id AS sessionId, COALESCE(s.title, 'Chat') AS sessionTitle, " +
        "u.project_id AS projectId, COALESCE(p.name, '') AS projectName, " +
        "COUNT(*) AS calls, SUM(u.input_tokens) AS inputTokens, " +
        "SUM(u.output_tokens) AS outputTokens, SUM(u.cached_tokens) AS cachedTokens, " +
        "SUM(CASE WHEN u.cost_usd IS NULL THEN 0 ELSE u.cost_usd END) AS costUsd, " +
        "SUM(CASE WHEN u.cost_usd IS NULL THEN 1 ELSE 0 END) AS unknownPriceCalls, " +
        "MAX(u.created_at) AS lastUsedAt " +
        "FROM chat_usage u " +
        "LEFT JOIN chat_sessions s ON s.id = u.session_id " +
        "LEFT JOIN projects p ON p.id = u.project_id " +
        "GROUP BY u.session_id " +
        "ORDER BY MAX(u.created_at) DESC LIMIT ?",
    )
    .all(Math.max(1, Math.floor(limit)));
  return rows<Record<string, unknown>>(result).map((row) => ({
    sessionId: String(row.sessionId ?? ""),
    sessionTitle: String(row.sessionTitle ?? "Chat"),
    projectId: String(row.projectId ?? ""),
    projectName: String(row.projectName ?? ""),
    lastUsedAt: row.lastUsedAt ? String(row.lastUsedAt) : null,
    calls: count(row.calls),
    inputTokens: count(row.inputTokens),
    outputTokens: count(row.outputTokens),
    cachedTokens: count(row.cachedTokens),
    costUsd: Math.round(count(row.costUsd) * 1e8) / 1e8,
    unknownPriceCalls: count(row.unknownPriceCalls),
  }));
}

export interface ChatCompactionRow {
  id: string;
  session_id: string;
  summary: string;
  summary_json: string;
  messages_compacted: number;
  tokens_before: number;
  tokens_after: number;
  /** `manual` (tombol Compact session) atau `auto` (ambang context window). */
  trigger: string;
  /** Watermark: `id` pesan terakhir yang dirangkum (bukan timestamp). */
  compacted_until: string | null;
  created_at: string;
}

export interface ChatCompactionInput {
  sessionId: string;
  summary: string;
  summaryJson?: string;
  messagesCompacted: number;
  tokensBefore: number;
  tokensAfter: number;
  trigger: "manual" | "auto";
  compactedUntil?: string | null;
}

export async function insertChatCompaction(
  input: ChatCompactionInput,
): Promise<ChatCompactionRow> {
  const db = await getDb();
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO chat_compactions (id, session_id, summary, summary_json, messages_compacted, " +
      "tokens_before, tokens_after, trigger, compacted_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    input.sessionId,
    input.summary,
    input.summaryJson ?? "{}",
    Math.max(0, Math.round(input.messagesCompacted)),
    Math.max(0, Math.round(input.tokensBefore)),
    Math.max(0, Math.round(input.tokensAfter)),
    input.trigger === "auto" ? "auto" : "manual",
    input.compactedUntil ?? null,
  );
  const row = db.prepare("SELECT * FROM chat_compactions WHERE id = ?").get(id);
  return row as unknown as ChatCompactionRow;
}

/**
 * Riwayat compaction sebuah sesi (terlama → terbaru). Baris asli di
 * `chat_messages` tidak pernah dihapus, jadi riwayat lengkap tetap bisa
 * di-expand di UI.
 */
export async function listChatCompactions(sessionId: string): Promise<ChatCompactionRow[]> {
  const db = await getDb();
  return rows<ChatCompactionRow>(
    db
      .prepare(
        "SELECT * FROM chat_compactions WHERE session_id = ? ORDER BY created_at, rowid",
      )
      .all(sessionId),
  );
}

/** Compaction terakhir (dipakai `startChat` untuk memangkas konteks). */
export async function latestChatCompaction(
  sessionId: string,
): Promise<ChatCompactionRow | null> {
  const db = await getDb();
  const row = db
    .prepare(
      "SELECT * FROM chat_compactions WHERE session_id = ? ORDER BY created_at DESC, rowid DESC " +
        "LIMIT 1",
    )
    .get(sessionId);
  return (row as ChatCompactionRow | undefined) ?? null;
}
