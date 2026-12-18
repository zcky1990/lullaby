/**
 * NEXT-11: secret token webhook per workflow.
 *
 * Tabel dibuat lazy di modul ini (pola `doc-drafts.ts`) supaya `SCHEMA` di
 * `src/db/db.ts` tidak perlu disentuh dan tidak ada migrasi untuk DB lama.
 * Kolom `secret` menyimpan ciphertext `enc:v1:` (`src/secrets/workflow-webhook.ts`).
 */
import { getDb } from "./db.ts";

export interface WorkflowWebhookRow {
  project_id: string;
  workflow_slug: string;
  secret: string;
  created_at: string;
  rotated_at: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workflow_webhook_secrets (
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workflow_slug TEXT NOT NULL,
  secret        TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  rotated_at    TEXT,
  PRIMARY KEY (project_id, workflow_slug)
);
`;

let ready: Promise<void> | null = null;

async function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      const db = await getDb();
      db.exec(SCHEMA);
    })();
  }
  return await ready;
}

export async function getWorkflowWebhookRow(
  projectId: string,
  slug: string,
): Promise<WorkflowWebhookRow | null> {
  await ensureSchema();
  const db = await getDb();
  const row = db
    .prepare("SELECT * FROM workflow_webhook_secrets WHERE project_id = ? AND workflow_slug = ?")
    .get(projectId, slug);
  return (row as WorkflowWebhookRow | undefined) ?? null;
}

export async function upsertWorkflowWebhookRow(
  projectId: string,
  slug: string,
  secret: string,
): Promise<WorkflowWebhookRow> {
  await ensureSchema();
  const db = await getDb();
  const existing = await getWorkflowWebhookRow(projectId, slug);
  if (existing) {
    db.prepare(
      "UPDATE workflow_webhook_secrets SET secret = ?, rotated_at = datetime('now') " +
        "WHERE project_id = ? AND workflow_slug = ?",
    ).run(secret, projectId, slug);
  } else {
    db.prepare(
      "INSERT INTO workflow_webhook_secrets (project_id, workflow_slug, secret) VALUES (?, ?, ?)",
    ).run(projectId, slug, secret);
  }
  return (await getWorkflowWebhookRow(projectId, slug))!;
}

export async function deleteWorkflowWebhookRow(projectId: string, slug: string): Promise<void> {
  await ensureSchema();
  const db = await getDb();
  db.prepare("DELETE FROM workflow_webhook_secrets WHERE project_id = ? AND workflow_slug = ?")
    .run(projectId, slug);
}
