import { archiveRunStream } from "./run-stream.ts";
import { refreshTrayChatSnapshot } from "./tray-snapshot.ts";
import type { Run } from "./types.ts";

/** Idle active runs (no pending review) are dropped after this. */
export const RUN_TTL_MS = 10 * 60 * 1000;
/**
 * Default for runs that still have Keep/Revert hunks. Overridden at runtime by
 * Global Settings → Tools → `reviewKeepHours` (`chat_review_keep_hours`).
 */
export const PENDING_REVIEW_TTL_MS = 24 * 60 * 60 * 1000;

let pendingReviewTtlMs = PENDING_REVIEW_TTL_MS;

export function setPendingReviewTtlMs(ms: number): void {
  const next = Math.floor(ms);
  pendingReviewTtlMs = Number.isFinite(next) && next > 0
    ? Math.max(RUN_TTL_MS, next)
    : PENDING_REVIEW_TTL_MS;
}

export function getPendingReviewTtlMs(): number {
  return pendingReviewTtlMs;
}

export const runs = new Map<string, Run>();

export function runTtlMs(run: Run): number {
  return run.pendingChanges.size > 0 ? pendingReviewTtlMs : RUN_TTL_MS;
}

export function pruneRuns(now = Date.now()): void {
  for (const [id, run] of [...runs]) {
    if (now - (run.finishedAt ?? run.createdAt) > runTtlMs(run)) deleteRun(id);
  }
}

export function getRun(id: string): Run | undefined {
  return runs.get(id);
}

export function findRunBySession(sessionId: string): Run | undefined {
  let latest: Run | undefined;
  for (const run of runs.values()) {
    if (run.sessionId !== sessionId) continue;
    if (!latest || run.createdAt > latest.createdAt) latest = run;
  }
  return latest;
}

export function findRunByProject(projectId: string): Run | undefined {
  let latest: Run | undefined;
  for (const run of runs.values()) {
    if (run.projectId !== projectId) continue;
    if (!latest || run.createdAt > latest.createdAt) latest = run;
  }
  return latest;
}

/**
 * true = run masih benar-benar berjalan (memanggil model / mengeksekusi tool).
 *
 * Run yang berhenti menunggu persetujuan tulis (`pendingChanges != 0`) atau
 * sudah selesai (`finishedAt`) tidak dihitung: menutup window tidak
 * menghentikan pekerjaan apa pun di sana.
 */
export function isRunActive(run: Run): boolean {
  if (run.cancelled === true) return false;
  if (run.finishedAt !== undefined) return false;
  if (run.pendingChanges.size > 0) return false;
  return true;
}

/** Jumlah run yang masih berjalan (dipakai kebijakan tutup window). */
export function activeRunCount(): number {
  let count = 0;
  for (const run of runs.values()) {
    if (isRunActive(run)) count++;
  }
  return count;
}

/** Run aktif, terbaru lebih dulu (dipakai `GET /api/chat/runs/active`). */
export function listActiveRuns(): Run[] {
  return [...runs.values()]
    .filter(isRunActive)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Batalkan semua run yang masih berjalan (BG-2: menu tray "Cancel all runs").
 * Urutannya sama dengan `POST …/chat/runs/:runId/cancel`: resolve izin yang
 * menggantung dulu, lalu abort panggilan model yang sedang jalan.
 */
export function cancelAllActiveRuns(): number {
  let count = 0;
  for (const run of runs.values()) {
    if (!isRunActive(run)) continue;
    run.cancelled = true;
    run.pendingPermission?.resolve("deny");
    run.abort?.abort();
    count++;
  }
  if (count > 0) void refreshTrayChatSnapshot();
  return count;
}

export function setRun(run: Run): void {
  runs.set(run.id, run);
  void refreshTrayChatSnapshot();
}

/**
 * Buang run dari memory. Stream-nya diarsipkan dulu supaya UI yang baru
 * menempel (`/chat/runs/:id/stream`) masih bisa memutar langkah terakhir dan
 * jawaban akhirnya.
 */
export function deleteRun(id: string): void {
  const run = runs.get(id);
  runs.delete(id);
  if (run?.stream) archiveRunStream(run.stream);
  void refreshTrayChatSnapshot();
}
