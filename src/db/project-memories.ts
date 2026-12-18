/**
 * NEXT-2 (LOCAL-78B1CF): memori proyek lintas sesi + sakelar konteks project.
 *
 * Pola installer mengikuti `src/db/api-client.ts`: DDL idempotent dipasang dari
 * bootstrap (`ensureProjectContextTables`) dan dipanggil ulang di setiap helper
 * supaya modul ini tetap aman dipakai tanpa bootstrap (mis. di unit test).
 *
 * - `project_memories` — fakta/preferensi berulang milik satu project
 *   (arsitektur, perintah test, aturan gaya). Bertahan antar sesi chat dan
 *   antar restart daemon karena disimpan di SQLite, bukan di memori proses.
 * - `project_context_settings` — sakelar per project: `rules_enabled`
 *   (auto-load `AGENTS.md`/`CLAUDE.md`/`.lullaby/rules/*.md`) dan
 *   `memory_enabled` (injeksi memori ke system prompt). Default keduanya aktif.
 */
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS project_memories (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS project_context_settings (
  project_id     TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  rules_enabled  INTEGER NOT NULL DEFAULT 1,
  memory_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_project_memories_project
  ON project_memories(project_id, created_at);
`;

/** Satu memori = satu fakta pendek; lebih panjang dari ini tidak berguna di prompt. */
export const MAX_MEMORY_CHARS = 500;
/** Penjaga ukuran tabel per project (mencegah DB membengkak). */
export const MAX_MEMORIES_PER_PROJECT = 300;

export interface ProjectMemoryRow {
  id: string;
  project_id: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectContextSettings {
  rulesEnabled: boolean;
  memoryEnabled: boolean;
}

async function ready(): Promise<DatabaseSync> {
  const db = await getDb();
  db.exec(SCHEMA);
  return db;
}

export async function ensureProjectContextTables(): Promise<void> {
  await ready();
}

export function normalizeMemoryContent(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").trim().slice(0, MAX_MEMORY_CHARS);
}

export async function readProjectContextSettings(
  projectId: string,
): Promise<ProjectContextSettings> {
  const db = await ready();
  const row = db
    .prepare(
      "SELECT rules_enabled, memory_enabled FROM project_context_settings WHERE project_id = ?",
    )
    .get(projectId) as { rules_enabled?: number; memory_enabled?: number } | undefined;
  return {
    rulesEnabled: row ? Number(row.rules_enabled ?? 1) !== 0 : true,
    memoryEnabled: row ? Number(row.memory_enabled ?? 1) !== 0 : true,
  };
}

export async function writeProjectContextSettings(
  projectId: string,
  patch: Partial<ProjectContextSettings>,
): Promise<ProjectContextSettings> {
  const current = await readProjectContextSettings(projectId);
  const next: ProjectContextSettings = {
    rulesEnabled: patch.rulesEnabled ?? current.rulesEnabled,
    memoryEnabled: patch.memoryEnabled ?? current.memoryEnabled,
  };
  const db = await ready();
  db.prepare(
    "INSERT INTO project_context_settings (project_id, rules_enabled, memory_enabled, updated_at) " +
      "VALUES (?, ?, ?, datetime('now')) " +
      "ON CONFLICT(project_id) DO UPDATE SET rules_enabled = excluded.rules_enabled, " +
      "memory_enabled = excluded.memory_enabled, updated_at = datetime('now')",
  ).run(projectId, next.rulesEnabled ? 1 : 0, next.memoryEnabled ? 1 : 0);
  return next;
}

export async function listProjectMemories(projectId: string): Promise<ProjectMemoryRow[]> {
  const db = await ready();
  const result = db
    .prepare(
      "SELECT * FROM project_memories WHERE project_id = ? ORDER BY created_at DESC, rowid DESC",
    )
    .all(projectId);
  return (result as unknown as ProjectMemoryRow[] | undefined) ?? [];
}

export async function addProjectMemory(
  projectId: string,
  content: string,
): Promise<ProjectMemoryRow> {
  const text = normalizeMemoryContent(content);
  if (!text) throw new Error("Isi memori wajib diisi.");
  const db = await ready();
  const existing = await listProjectMemories(projectId);
  const duplicate = existing.find((row) => row.content.trim() === text);
  if (duplicate) return duplicate;
  if (existing.length >= MAX_MEMORIES_PER_PROJECT) {
    throw new Error(
      `Batas ${MAX_MEMORIES_PER_PROJECT} memori per project tercapai — hapus beberapa dulu.`,
    );
  }
  const id = crypto.randomUUID();
  db.prepare(
    "INSERT INTO project_memories (id, project_id, content) VALUES (?, ?, ?)",
  ).run(id, projectId, text);
  const row = db.prepare("SELECT * FROM project_memories WHERE id = ?").get(id);
  return row as unknown as ProjectMemoryRow;
}

export async function deleteProjectMemory(projectId: string, id: string): Promise<boolean> {
  const db = await ready();
  const result = db
    .prepare("DELETE FROM project_memories WHERE project_id = ? AND id = ?")
    .run(projectId, id);
  return Number(result.changes ?? 0) > 0;
}
