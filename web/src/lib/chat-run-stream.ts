/**
 * Helper murni untuk menempel ulang (reattach) ke run chat yang masih berjalan
 * di server (REL-3 / BG-1) dan memilih run yang bisa dilanjutkan (BG-6).
 *
 * Dipisah dari hook React supaya bisa diuji tanpa DOM: yang diuji adalah
 * pemilihan run (`pickRunningRun`, `pickResumableRun`) dan parser frame NDJSON
 * (`/api/projects/:id/chat/runs/:runId/stream`).
 */
import type { ChatResponse, ChatStep } from "@/lib/api";

export type ChatRunStatus =
  | "running"
  | "awaiting_review"
  | "review"
  | "done"
  | "cancelled"
  | "error"
  /** BG-6: run berhenti di tengah (crash / app ditutup) dan bisa dilanjutkan. */
  | "resumable";

/** Ringkasan run dari `GET /api/projects/:id/chat/runs`. */
export interface ChatRunSummary {
  runId: string;
  projectId: string;
  sessionId: string;
  status: ChatRunStatus;
  mode: string | null;
  lastSeq: number;
  startedAt: number | null;
  finishedAt: number | null;
  lastActivityAt: number;
}

/** Frame NDJSON stream run (bentuk sama dengan `POST /chat`). */
export type ChatRunFrame =
  | {
    type: "hello";
    runId: string;
    sessionId: string;
    lastSeq: number;
    truncated: boolean;
    finished: boolean;
  }
  | { type: "step"; step: ChatStep }
  | { type: "end"; result: ChatResponse | null };

/** Parse satu baris NDJSON. Baris kosong (heartbeat) / rusak → `null`. */
export function parseChatRunFrame(line: string): ChatRunFrame | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record.type === "step" && record.step && typeof record.step === "object") {
    return { type: "step", step: record.step as ChatStep };
  }
  if (record.type === "end") {
    return { type: "end", result: (record.result ?? null) as ChatResponse | null };
  }
  if (record.type === "hello" && typeof record.runId === "string") {
    return {
      type: "hello",
      runId: record.runId,
      sessionId: typeof record.sessionId === "string" ? record.sessionId : "",
      lastSeq: typeof record.lastSeq === "number" ? record.lastSeq : 0,
      truncated: record.truncated === true,
      finished: record.finished === true,
    };
  }
  return null;
}

/**
 * Pilih run yang perlu ditempeli UI.
 *
 * Bila `sessionId` diketahui, hanya run milik session itu; kalau belum (webview
 * baru reload sehingga sesi aktif belum dipilih), ambil run `running` terbaru
 * milik project — server sudah mengurutkan `listActiveRuns` dari yang terbaru.
 */
export function pickRunningRun(
  runs: ChatRunSummary[],
  sessionId?: string | null,
): ChatRunSummary | null {
  const running = runs.filter((run) => run.status === "running");
  if (sessionId) return running.find((run) => run.sessionId === sessionId) ?? null;
  return running[0] ?? null;
}

/**
 * BG-6: pilih run `resumable` (berhenti di tengah jalan, ada journal langkah).
 *
 * Polanya sama dengan `pickRunningRun`: bila `sessionId` diketahui hanya run
 * milik session itu, kalau belum ambil run `resumable` pertama (terbaru menurut
 * urutan server).
 */
export function pickResumableRun(
  runs: ChatRunSummary[],
  sessionId?: string | null,
): ChatRunSummary | null {
  const resumable = runs.filter((run) => run.status === "resumable");
  if (sessionId) return resumable.find((run) => run.sessionId === sessionId) ?? null;
  return resumable[0] ?? null;
}
