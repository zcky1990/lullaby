/**
 * NEXT-11: penyimpanan secret webhook per workflow (SQLite + `src/secrets/`).
 *
 * Token mentah hanya dikembalikan saat dibuat/di-rotate; setelah itu yang
 * tersimpan cuma ciphertext, jadi UI hanya bisa menampilkan status + waktu
 * rotasi.
 */
import {
  deleteWorkflowWebhookRow,
  getWorkflowWebhookRow,
  upsertWorkflowWebhookRow,
} from "../../db/workflow-webhooks.ts";
import { decryptWebhookSecret, encryptWebhookSecret } from "../../secrets/workflow-webhook.ts";
import { generateWebhookSecret } from "./webhook.ts";

export interface WorkflowWebhookSecret {
  token: string;
  createdAt?: string;
  rotatedAt?: string;
}

export interface WorkflowWebhookStatus {
  configured: boolean;
  createdAt?: string;
  rotatedAt?: string;
}

export async function readWorkflowWebhookStatus(
  projectId: string,
  slug: string,
): Promise<WorkflowWebhookStatus> {
  const row = await getWorkflowWebhookRow(projectId, slug);
  if (!row) return { configured: false };
  return { configured: true, createdAt: row.created_at, rotatedAt: row.rotated_at ?? undefined };
}

export async function readWorkflowWebhookToken(
  projectId: string,
  slug: string,
): Promise<string | null> {
  const row = await getWorkflowWebhookRow(projectId, slug);
  if (!row) return null;
  try {
    return await decryptWebhookSecret(row.secret);
  } catch {
    return null;
  }
}

export async function rotateWorkflowWebhookSecret(
  projectId: string,
  slug: string,
): Promise<WorkflowWebhookSecret> {
  const token = generateWebhookSecret();
  const row = await upsertWorkflowWebhookRow(projectId, slug, await encryptWebhookSecret(token));
  return { token, createdAt: row.created_at, rotatedAt: row.rotated_at ?? undefined };
}

/** Dipanggil saat workflow dibuat/disimpan dengan `trigger: webhook`. */
export async function ensureWorkflowWebhookSecret(
  projectId: string,
  slug: string,
): Promise<WorkflowWebhookStatus> {
  const existing = await readWorkflowWebhookStatus(projectId, slug);
  if (existing.configured) return existing;
  await rotateWorkflowWebhookSecret(projectId, slug);
  return await readWorkflowWebhookStatus(projectId, slug);
}

export async function removeWorkflowWebhookSecret(projectId: string, slug: string): Promise<void> {
  await deleteWorkflowWebhookRow(projectId, slug);
}
