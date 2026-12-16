/**
 * Klien HTTP untuk run chat yang bisa di-attach ulang (REL-3 / BG-1) dan
 * dilanjutkan setelah berhenti di tengah jalan (BG-6).
 *
 * Dipisah dari `lib/api.ts` (berkas besar) mengikuti pola `lib/terminal-api.ts`
 * dan `lib/chat-review-api.ts`, tetapi memakai `ApiError` yang sama supaya
 * penanganan error konsisten.
 *
 * Endpoint (lihat `src/server/routes/chat-runs.ts`):
 * - `GET  /api/chat/runs/active`                              ringkasan semua run aktif
 * - `GET  /api/projects/:id/chat/runs`                        daftar run aktif project
 * - `GET  /api/projects/:id/chat/runs/:runId/stream?fromSeq=` NDJSON: replay → live → end
 * - `POST /api/projects/:id/chat/runs/:runId/cancel`          hentikan run
 * - `POST /api/projects/:id/chat/runs/:runId/resume`          lanjutkan run `resumable`
 */
import { ApiError, type ChatResponse, type ChatStep } from "@/lib/api";
import { parseChatRunFrame, type ChatRunSummary } from "@/lib/chat-run-stream";

export interface ChatRunStreamHandlers {
  fromSeq?: number;
  onStep?: (step: ChatStep) => void;
  onEnd?: (result: ChatResponse | null) => void;
  signal?: AbortSignal;
}

/** `GET /api/projects/:id/chat/runs` — run aktif milik project (terbaru dulu). */
export async function listChatRuns(projectId: string): Promise<ChatRunSummary[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/chat/runs`);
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
  const runs = (data as { runs?: ChatRunSummary[] } | null)?.runs;
  return Array.isArray(runs) ? runs : [];
}

/**
 * BG-9: `GET /api/chat/runs/active` — ringkasan semua run aktif (lintas
 * project). Dipakai popover panel sesi di bawah ikon tray, yang tidak tahu
 * project mana yang sedang dibuka window utama.
 */
export async function listActiveChatRuns(): Promise<ChatRunSummary[]> {
  const res = await fetch("/api/chat/runs/active");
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
  const runs = (data as { runs?: ChatRunSummary[] } | null)?.runs;
  return Array.isArray(runs) ? runs : [];
}

/** `POST /api/projects/:id/chat/runs/:runId/cancel` — hentikan run yang menempel. */
export function cancelChatRun(
  projectId: string,
  runId: string,
): Promise<{ ok: boolean; cancelled: boolean }> {
  return fetch(
    `/api/projects/${encodeURIComponent(projectId)}/chat/runs/${
      encodeURIComponent(runId)
    }/cancel`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  ).then(async (res) => {
    const data = await res.json().catch(() => null) as
      | { ok?: boolean; cancelled?: boolean; error?: string }
      | null;
    if (!res.ok) throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`, data);
    return { ok: data?.ok === true, cancelled: data?.cancelled === true };
  });
}

/**
 * `POST /api/projects/:id/chat/runs/:runId/resume` — lanjutkan run `resumable`.
 *
 * Respons berbentuk `ChatResponse` yang sama dengan `POST /chat`
 * (`{ status: "done" | "approval_required" | "error" | "cancelled", … }`).
 * 404 `run_not_found` dilempar sebagai `ApiError` supaya pemanggil bisa
 * membersihkan banner "Lanjutkan run".
 */
export async function resumeChatRun(
  projectId: string,
  runId: string,
): Promise<ChatResponse> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/chat/runs/${
      encodeURIComponent(runId)
    }/resume`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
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
  return data as ChatResponse;
}

/**
 * Baca stream NDJSON milik satu run: `hello` → replay langkah → langkah live →
 * `end`. Resolve saat stream ditutup server; reject bila HTTP gagal atau
 * `signal` dibatalkan.
 */
export async function streamChatRun(
  projectId: string,
  runId: string,
  handlers: ChatRunStreamHandlers = {},
): Promise<void> {
  const fromSeq = Math.max(0, Math.floor(handlers.fromSeq ?? 0));
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/chat/runs/${
      encodeURIComponent(runId)
    }/stream?fromSeq=${fromSeq}`,
    { signal: handlers.signal, headers: { accept: "application/x-ndjson" } },
  );
  if (!res.ok || !res.body) {
    throw new ApiError(res.status, "chat_run_stream_failed", null);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleLine = (line: string) => {
    const frame = parseChatRunFrame(line);
    if (!frame) return;
    if (frame.type === "step") handlers.onStep?.(frame.step);
    else if (frame.type === "end") handlers.onEnd?.(frame.result);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      handleLine(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
    }
  }
  if (buffer.trim()) handleLine(buffer);
}

/** `POST /quit?force=1` — keluar sekarang walau ada run berjalan. */
export function quitAppNow(): Promise<void> {
  return fetch("/quit?force=1", { method: "POST" })
    .then(() => undefined)
    .catch(() => undefined);
}
