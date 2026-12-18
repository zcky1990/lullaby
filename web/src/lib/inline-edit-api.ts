/**
 * NEXT-5 (LOCAL-C20B45) — klien HTTP inline AI edit.
 *
 * `POST /api/projects/:id/inline-edit` meminta satu edit untuk rentang baris
 * pada buffer editor. Respons membawa `runId` + `callId` + hunk Review:
 * perubahan **belum** ditulis ke disk, dan baru diterapkan lewat
 * `api.chatChangeAll({ runId, accept })` (API Review yang sudah ada).
 *
 * Dipisah dari `lib/api.ts` (berkas besar) mengikuti pola `lib/chat-run-api.ts`.
 */
import type { PendingHunk } from "@/lib/api";

export interface InlineEditFollowUp {
  instruction: string;
  replacement: string;
}

export interface InlineEditRequest {
  path: string;
  instruction: string;
  /** 1-based, inklusif. */
  startLine: number;
  endLine: number;
  /** Isi buffer editor; bila kosong server membaca file dari disk. */
  content?: string;
  followUp?: InlineEditFollowUp;
  providerId?: string;
  variant?: "low" | "medium" | "high";
}

export interface InlineEditResponse {
  ok: true;
  runId: string;
  callId: string;
  path: string;
  startLine: number;
  endLine: number;
  replacement: string;
  added: number;
  removed: number;
  hunks: PendingHunk[];
  before: string;
  after: string;
}

interface InlineEditErrorPayload {
  error?: string;
  message?: string;
}

export async function requestInlineEdit(
  projectId: string,
  payload: InlineEditRequest,
): Promise<InlineEditResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/inline-edit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null) as
    | InlineEditResponse
    | InlineEditErrorPayload
    | null;
  if (!res.ok || !data || (data as InlineEditResponse).ok !== true) {
    const failure = data as InlineEditErrorPayload | null;
    throw new Error(failure?.message || failure?.error || `HTTP ${res.status}`);
  }
  return data as InlineEditResponse;
}
