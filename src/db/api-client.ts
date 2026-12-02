/**
 * Skema + akses SQLite untuk Menu API (LOCAL-9223A1).
 *
 * Pola installer mengikuti `src/db/chat-tombstones.ts`: DDL idempotent dipasang
 * dari bootstrap (`ensureApiClientTables`), bukan menambah isi `db.ts`
 * (49 KB, sudah menampung banyak domain lain).
 *
 * Keputusan penting:
 * - **tidak ada** tabel `api_history`: response/history transien di state tab,
 * - nilai variabel `secret` disimpan sebagai `enc:v1:` oleh `store-local.ts`
 *   (lapisan ini menyimpan apa adanya),
 * - `api_requests.rev` menyimpan hash isi terakhir untuk deteksi konflik ringan
 *   (mode git memakai rev file di worktree),
 * - `api_collections.git_scope` (`worktree` | `workspace`) menentukan apakah
 *   collection memakai worktree terpisah atau repo git project itu sendiri,
 * - `api_collections.git_source` (`existing` | `clone`) menentukan apakah lokasi
 *   git dibuat dari folder yang ada atau hasil `git clone` remote.
 */
import { getDb } from "./db.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS api_collections (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL,
  name            TEXT NOT NULL,
  slug            TEXT NOT NULL,
  storage         TEXT NOT NULL DEFAULT 'local' CHECK (storage IN ('local','git')),
  git_scope       TEXT NOT NULL DEFAULT 'worktree',
  git_source      TEXT NOT NULL DEFAULT 'existing',
  repo_root       TEXT,
  worktree_path   TEXT,
  branch          TEXT,
  base_ref        TEXT,
  last_commit     TEXT,
  remote_url      TEXT,
  allow_localhost INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, slug)
);

CREATE TABLE IF NOT EXISTS api_requests (
  id            TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL,
  folder_path   TEXT NOT NULL DEFAULT '',
  slug          TEXT NOT NULL,
  name          TEXT NOT NULL,
  method        TEXT NOT NULL DEFAULT 'GET',
  url           TEXT NOT NULL DEFAULT '',
  headers       TEXT NOT NULL DEFAULT '[]',
  query         TEXT NOT NULL DEFAULT '[]',
  body          TEXT NOT NULL DEFAULT '{}',
  auth          TEXT NOT NULL DEFAULT '{}',
  docs          TEXT NOT NULL DEFAULT '',
  sort_order    INTEGER NOT NULL DEFAULT 0,
  rev           TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (collection_id, slug)
);

CREATE TABLE IF NOT EXISTS api_environments (
  id            TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL,
  name          TEXT NOT NULL,
  variables     TEXT NOT NULL DEFAULT '[]',
  is_default    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (collection_id, name)
);

CREATE INDEX IF NOT EXISTS idx_api_collections_project ON api_collections(project_id);
CREATE INDEX IF NOT EXISTS idx_api_requests_collection ON api_requests(collection_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_api_environments_collection ON api_environments(collection_id);
`;

const PRUNE_REQUESTS =
  "DELETE FROM api_requests WHERE collection_id NOT IN (SELECT id FROM api_collections)";
const PRUNE_ENVIRONMENTS =
  "DELETE FROM api_environments WHERE collection_id NOT IN (SELECT id FROM api_collections)";

export type ApiGitScope = "worktree" | "workspace";
export type ApiGitSource = "existing" | "clone";

function columnNames(db: Awaited<ReturnType<typeof getDb>>, table: string): string[] {
  const info = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return info.map((row) => String(row.name ?? ""));
}

/**
 * Pasang tabel Menu API (idempotent). Dipanggil sekali saat bootstrap.
 *
 * `CREATE TABLE IF NOT EXISTS` tidak menambah kolom pada database lama, jadi
 * kolom baru (`git_scope`, `git_source`) di-`ALTER` di sini — install yang sudah
 * punya tabel Menu API tetap jalan tanpa reset data.
 */
export async function ensureApiClientTables(): Promise<void> {
  const db = await getDb();
  db.exec(SCHEMA);
  const columns = columnNames(db, "api_collections");
  if (!columns.includes("git_scope")) {
    // `ALTER TABLE` tidak bisa memasang CHECK; nilai default menjaga data lama.
    db.exec("ALTER TABLE api_collections ADD COLUMN git_scope TEXT NOT NULL DEFAULT 'worktree'");
  }
  if (!columns.includes("git_source")) {
    db.exec("ALTER TABLE api_collections ADD COLUMN git_source TEXT NOT NULL DEFAULT 'existing'");
  }
  db.prepare(PRUNE_REQUESTS).run();
  db.prepare(PRUNE_ENVIRONMENTS).run();
}

export interface ApiCollectionRow {
  id: string;
  project_id: string;
  name: string;
  slug: string;
  storage: "local" | "git";
  /** `worktree` (git terpisah) atau `workspace` (pakai repo project). */
  git_scope?: ApiGitScope;
  /** `existing` (folder/worktree yang ada) atau `clone` (hasil git clone). */
  git_source?: ApiGitSource;
  repo_root: string | null;
  worktree_path: string | null;
  branch: string | null;
  base_ref: string | null;
  last_commit: string | null;
  remote_url: string | null;
  allow_localhost: number;
  created_at: string;
  updated_at: string;
}

export interface ApiRequestRow {
  id: string;
  collection_id: string;
  folder_path: string;
  slug: string;
  name: string;
  method: string;
  url: string;
  headers: string;
  query: string;
  body: string;
  auth: string;
  docs: string;
  sort_order: number;
  rev: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiEnvironmentRow {
  id: string;
  collection_id: string;
  name: string;
  variables: string;
  is_default: number;
  created_at: string;
  updated_at: string;
}

function rows<T>(value: unknown): T[] {
  return (value as T[]) ?? [];
}

export async function listCollectionRows(projectId: string): Promise<ApiCollectionRow[]> {
  const db = await getDb();
  return rows<ApiCollectionRow>(
    db.prepare(
      "SELECT * FROM api_collections WHERE project_id = ? ORDER BY name COLLATE NOCASE",
    ).all(projectId),
  );
}

export async function getCollectionRow(id: string): Promise<ApiCollectionRow | null> {
  const db = await getDb();
  const row = db.prepare("SELECT * FROM api_collections WHERE id = ?").get(id);
  return (row as ApiCollectionRow | undefined) ?? null;
}

export async function getCollectionRowBySlug(
  projectId: string,
  slug: string,
): Promise<ApiCollectionRow | null> {
  const db = await getDb();
  const row = db
    .prepare("SELECT * FROM api_collections WHERE project_id = ? AND slug = ?")
    .get(projectId, slug);
  return (row as ApiCollectionRow | undefined) ?? null;
}

export async function insertCollectionRow(row: ApiCollectionRow): Promise<void> {
  const db = await getDb();
  db.prepare(
    `INSERT INTO api_collections
      (id, project_id, name, slug, storage, git_scope, git_source, repo_root, worktree_path, branch,
       base_ref, last_commit, remote_url, allow_localhost, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.project_id,
    row.name,
    row.slug,
    row.storage,
    row.git_scope ?? "worktree",
    row.git_source ?? "existing",
    row.repo_root,
    row.worktree_path,
    row.branch,
    row.base_ref,
    row.last_commit,
    row.remote_url,
    row.allow_localhost,
    row.created_at,
    row.updated_at,
  );
}

export async function updateCollectionRow(
  id: string,
  patch: Partial<Omit<ApiCollectionRow, "id" | "project_id" | "created_at">>,
): Promise<ApiCollectionRow | null> {
  const existing = await getCollectionRow(id);
  if (!existing) return null;
  const next = { ...existing, ...patch, updated_at: patch.updated_at ?? existing.updated_at };
  const db = await getDb();
  db.prepare(
    `UPDATE api_collections SET
       name = ?, slug = ?, storage = ?, git_scope = ?, git_source = ?, repo_root = ?,
       worktree_path = ?, branch = ?, base_ref = ?, last_commit = ?, remote_url = ?,
       allow_localhost = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    next.name,
    next.slug,
    next.storage,
    next.git_scope ?? "worktree",
    next.git_source ?? "existing",
    next.repo_root,
    next.worktree_path,
    next.branch,
    next.base_ref,
    next.last_commit,
    next.remote_url,
    next.allow_localhost,
    next.updated_at,
    id,
  );
  return await getCollectionRow(id);
}

export async function deleteCollectionRow(id: string): Promise<boolean> {
  const db = await getDb();
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM api_requests WHERE collection_id = ?").run(id);
    db.prepare("DELETE FROM api_environments WHERE collection_id = ?").run(id);
    const result = db.prepare("DELETE FROM api_collections WHERE id = ?").run(id);
    db.exec("COMMIT");
    return Number(result.changes ?? 0) > 0;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore
    }
    throw error;
  }
}

export async function listRequestRows(collectionId: string): Promise<ApiRequestRow[]> {
  const db = await getDb();
  return rows<ApiRequestRow>(
    db.prepare(
      "SELECT * FROM api_requests WHERE collection_id = ? ORDER BY folder_path, sort_order, name",
    ).all(collectionId),
  );
}

export async function getRequestRow(
  collectionId: string,
  slug: string,
): Promise<ApiRequestRow | null> {
  const db = await getDb();
  const row = db
    .prepare("SELECT * FROM api_requests WHERE collection_id = ? AND slug = ?")
    .get(collectionId, slug);
  return (row as ApiRequestRow | undefined) ?? null;
}

export async function insertRequestRow(row: ApiRequestRow): Promise<void> {
  const db = await getDb();
  db.prepare(
    `INSERT INTO api_requests
      (id, collection_id, folder_path, slug, name, method, url, headers, query, body, auth,
       docs, sort_order, rev, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.collection_id,
    row.folder_path,
    row.slug,
    row.name,
    row.method,
    row.url,
    row.headers,
    row.query,
    row.body,
    row.auth,
    row.docs,
    row.sort_order,
    row.rev,
    row.created_at,
    row.updated_at,
  );
}

export async function updateRequestRow(
  id: string,
  patch: Partial<Omit<ApiRequestRow, "id" | "collection_id" | "created_at">>,
): Promise<void> {
  const db = await getDb();
  const existing = db.prepare("SELECT * FROM api_requests WHERE id = ?").get(id) as
    | ApiRequestRow
    | undefined;
  if (!existing) return;
  const next = { ...existing, ...patch };
  db.prepare(
    `UPDATE api_requests SET
       folder_path = ?, slug = ?, name = ?, method = ?, url = ?, headers = ?, query = ?,
       body = ?, auth = ?, docs = ?, sort_order = ?, rev = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    next.folder_path,
    next.slug,
    next.name,
    next.method,
    next.url,
    next.headers,
    next.query,
    next.body,
    next.auth,
    next.docs,
    next.sort_order,
    next.rev,
    next.updated_at,
    id,
  );
}

export async function deleteRequestRow(id: string): Promise<boolean> {
  const db = await getDb();
  const result = db.prepare("DELETE FROM api_requests WHERE id = ?").run(id);
  return Number(result.changes ?? 0) > 0;
}

export async function listEnvironmentRows(collectionId: string): Promise<ApiEnvironmentRow[]> {
  const db = await getDb();
  return rows<ApiEnvironmentRow>(
    db.prepare(
      "SELECT * FROM api_environments WHERE collection_id = ? ORDER BY is_default DESC, name",
    ).all(collectionId),
  );
}

export async function upsertEnvironmentRow(row: ApiEnvironmentRow): Promise<void> {
  const db = await getDb();
  const existing = db
    .prepare("SELECT id FROM api_environments WHERE collection_id = ? AND name = ?")
    .get(row.collection_id, row.name) as { id: string } | undefined;
  if (existing) {
    db.prepare(
      "UPDATE api_environments SET variables = ?, is_default = ?, updated_at = ? WHERE id = ?",
    ).run(row.variables, row.is_default, row.updated_at, existing.id);
    return;
  }
  db.prepare(
    `INSERT INTO api_environments
      (id, collection_id, name, variables, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.collection_id,
    row.name,
    row.variables,
    row.is_default,
    row.created_at,
    row.updated_at,
  );
}

export async function deleteEnvironmentRow(collectionId: string, name: string): Promise<boolean> {
  const db = await getDb();
  const result = db
    .prepare("DELETE FROM api_environments WHERE collection_id = ? AND name = ?")
    .run(collectionId, name);
  return Number(result.changes ?? 0) > 0;
}

export async function replaceEnvironmentRows(
  collectionId: string,
  rowsToSave: ApiEnvironmentRow[],
): Promise<void> {
  const db = await getDb();
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM api_environments WHERE collection_id = ?").run(collectionId);
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore
    }
    throw error;
  }
  for (const row of rowsToSave) await upsertEnvironmentRow(row);
}
