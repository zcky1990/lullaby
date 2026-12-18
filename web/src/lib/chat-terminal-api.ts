/**
 * Klien HTTP untuk aktivitas isolate terminal milik satu chat session
 * (LOCAL-67BE3F). Read-only: hanya `GET`, tidak ada endpoint tulis yang dipakai
 * UI ini — isolate tetap milik AI dan tidak bisa diketik dari panel aktivitas.
 */
import { ApiError } from "@/lib/api";
import {
  normalizeIsolateActivity,
  type ChatIsolateActivity,
} from "@/lib/chat-isolate-activity";

export function chatIsolateCommandsPath(
  projectId: string,
  sessionId: string,
  limit?: number,
): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/chat/sessions/${
    encodeURIComponent(sessionId)
  }/terminal-commands`;
  return limit && limit > 0 ? `${base}?limit=${Math.floor(limit)}` : base;
}

/** Snapshot aktivitas isolate: isolate aktif + riwayat perintah (terbaru dulu). */
export async function fetchChatIsolateActivity(
  projectId: string,
  sessionId: string,
  limit = 50,
): Promise<ChatIsolateActivity> {
  const res = await fetch(chatIsolateCommandsPath(projectId, sessionId, limit));
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const error = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    throw new ApiError(res.status, error, data);
  }
  return normalizeIsolateActivity(sessionId, data);
}
