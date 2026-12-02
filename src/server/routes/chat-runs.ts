/**
 * Route run chat yang bisa di-*attach* ulang (REL-3).
 *
 * Pola modul mandiri (sama seperti `routes/terminal.ts`): mengembalikan `null`
 * bila path bukan milik modul ini, lalu dirangkai di `main.ts` — jadi
 * `router.ts` tidak perlu disentuh.
 *
 * Kenapa perlu: `POST /api/projects/:id/chat` adalah NDJSON satu arah milik
 * satu koneksi. Kalau window ditutup / webview reload, run tetap jalan di
 * server tetapi UI kehilangan seluruh langkah dan jawaban akhirnya. Endpoint di
 * sini membaca ring buffer milik run (`chat/run-stream.ts`), jadi UI bisa
 * menempel ulang kapan saja:
 *
 * - `GET  /api/chat/runs/active`                                ringkasan semua run aktif
 * - `GET  /api/projects/:id/chat/runs`                          run aktif + arsip milik project
 * - `GET  /api/projects/:id/chat/runs/:runId`                   snapshot (langkah + hasil akhir)
 * - `GET  /api/projects/:id/chat/runs/:runId/stream?fromSeq=N`  NDJSON: replay lalu live
 * - `POST /api/projects/:id/chat/runs/:runId/cancel`            hentikan run
 */
import { isAuthorized, json } from "../http.ts";
import {
  getArchivedRunStream,
  readRunSteps,
  type RunStream,
  snapshotOf,
  subscribeRunFinish,
  subscribeRunSteps,
} from "../chat/run-stream.ts";
import { getRun, listActiveRuns, pruneRuns } from "../chat/state.ts";
import type { Run } from "../chat/types.ts";

const ACTIVE_PATH = "/api/chat/runs/active";
const LIST_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/runs$/;
const STREAM_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/runs\/([^/]+)\/stream$/;
const CANCEL_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/runs\/([^/]+)\/cancel$/;
const SNAPSHOT_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/runs\/([^/]+)$/;

/** Batas langkah di snapshot JSON (replay penuh pakai `/stream`). */
const DEFAULT_TAIL_STEPS = 100;
const MAX_TAIL_STEPS = 400;
const HEARTBEAT_MS = 15_000;

export type ChatRunStatus =
  | "running"
  | "awaiting_review"
  | "review"
  | "done"
  | "cancelled"
  | "error";

export type ChatRunRoute =
  | { kind: "active" }
  | { kind: "list"; projectId: string }
  | { kind: "snapshot"; projectId: string; runId: string }
  | { kind: "stream"; projectId: string; runId: string }
  | { kind: "cancel"; projectId: string; runId: string };

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Pencocokan path; method diperiksa di handler supaya 405 eksplisit. */
export function matchChatRunRoute(pathname: string): ChatRunRoute | null {
  if (pathname === ACTIVE_PATH) return { kind: "active" };
  const list = LIST_PATTERN.exec(pathname);
  if (list) return { kind: "list", projectId: safeDecode(list[1]) };
  const stream = STREAM_PATTERN.exec(pathname);
  if (stream) {
    return {
      kind: "stream",
      projectId: safeDecode(stream[1]),
      runId: safeDecode(stream[2]),
    };
  }
  const cancel = CANCEL_PATTERN.exec(pathname);
  if (cancel) {
    return {
      kind: "cancel",
      projectId: safeDecode(cancel[1]),
      runId: safeDecode(cancel[2]),
    };
  }
  const snapshot = SNAPSHOT_PATTERN.exec(pathname);
  if (snapshot) {
    return {
      kind: "snapshot",
      projectId: safeDecode(snapshot[1]),
      runId: safeDecode(snapshot[2]),
    };
  }
  return null;
}

function statusOf(run: Run | undefined, stream: RunStream | undefined): ChatRunStatus {
  if (stream?.finished) {
    const status = stream.result?.status;
    if (status === "error") return "error";
    if (status === "cancelled") return "cancelled";
    return "done";
  }
  if (!run) return "done";
  if (run.cancelled === true) return "cancelled";
  if (run.finishedAt !== undefined) return "review";
  if (run.pendingChanges.size > 0) return "awaiting_review";
  return "running";
}

interface ResolvedRun {
  run?: Run;
  stream: RunStream;
}

/** Cari run milik project; `null` = tidak ada (atau milik project lain). */
function resolveRun(projectId: string, runId: string): ResolvedRun | null {
  const run = getRun(runId);
  if (run) {
    if (run.projectId !== projectId) return null;
    const stream = run.stream ?? getArchivedRunStream(runId);
    if (!stream) return null;
    return { run, stream };
  }
  const archived = getArchivedRunStream(runId);
  if (!archived || archived.projectId !== projectId) return null;
  return { stream: archived };
}

function summaryOf(stream: RunStream, run?: Run) {
  return {
    runId: stream.runId,
    projectId: stream.projectId,
    sessionId: stream.sessionId,
    status: statusOf(run, stream),
    mode: run?.mode ?? null,
    lastSeq: stream.seq,
    startedAt: run?.createdAt ?? null,
    finishedAt: stream.finishedAt ?? null,
    lastActivityAt: stream.lastActivityAt,
  };
}

function numberParam(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function handleActive(req: Request): Response {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  pruneRuns();
  const active = listActiveRuns();
  return json({
    count: active.length,
    runs: active.flatMap((run) => (run.stream ? [summaryOf(run.stream, run)] : [])),
  });
}

function handleList(projectId: string, req: Request): Response {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  pruneRuns();
  const active = listActiveRuns().filter((run) => run.projectId === projectId);
  return json({
    runs: active.flatMap((run) => (run.stream ? [summaryOf(run.stream, run)] : [])),
  });
}

function handleSnapshot(projectId: string, runId: string, req: Request, url: URL): Response {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const resolved = resolveRun(projectId, runId);
  if (!resolved) return json({ error: "run_not_found" }, 404);
  const tail = numberParam(url, "tailSteps");
  const snapshot = snapshotOf(resolved.stream, {
    fromSeq: numberParam(url, "fromSeq"),
    tailSteps: Math.min(Math.max(tail ?? DEFAULT_TAIL_STEPS, 1), MAX_TAIL_STEPS),
  });
  return json({
    run: {
      ...snapshot,
      status: statusOf(resolved.run, resolved.stream),
      mode: resolved.run?.mode ?? null,
      startedAt: resolved.run?.createdAt ?? null,
    },
  });
}

/**
 * NDJSON: `hello` → replay langkah (`step`) → langkah live → `end`.
 *
 * Sengaja NDJSON (bukan SSE) supaya klien lama yang sudah mem-parse body
 * `POST /chat` bisa memakai parser yang sama.
 */
function handleStream(projectId: string, runId: string, req: Request, url: URL): Response {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const resolved = resolveRun(projectId, runId);
  if (!resolved) return json({ error: "run_not_found" }, 404);
  const { stream } = resolved;
  const fromSeq = numberParam(url, "fromSeq");

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      const send = (value: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
        } catch {
          closed = true;
        }
      };
      const stop = () => {
        if (heartbeat !== undefined) clearInterval(heartbeat);
        heartbeat = undefined;
      };
      const close = () => {
        if (closed) return;
        closed = true;
        stop();
        cleanup();
        try {
          controller.close();
        } catch {
          // sudah tertutup
        }
      };
      cleanup = () => {
        closed = true;
        stop();
      };

      const replay = readRunSteps(stream, { fromSeq });
      send({
        type: "hello",
        runId: stream.runId,
        sessionId: stream.sessionId,
        lastSeq: replay.lastSeq,
        truncated: replay.truncated,
        finished: stream.finished,
      });
      for (const step of replay.steps) send({ type: "step", step });

      if (stream.finished) {
        cleanup = () => {};
        send({ type: "end", result: stream.result ?? null, lastSeq: stream.seq });
        try {
          controller.close();
        } catch {
          // sudah tertutup
        }
        return;
      }

      heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode("\n"));
        } catch {
          closed = true;
          stop();
        }
      }, HEARTBEAT_MS);

      const unsubscribeSteps = subscribeRunSteps(stream, (event) => {
        send({ type: "step", step: event });
      });
      const unsubscribeFinish = subscribeRunFinish(stream, () => {
        send({ type: "end", result: stream.result ?? null, lastSeq: stream.seq });
        close();
      });
      const previous = cleanup;
      cleanup = () => {
        unsubscribeSteps();
        unsubscribeFinish();
        previous();
      };

      req.signal.addEventListener("abort", () => close());
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(body, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

function handleCancel(projectId: string, runId: string, req: Request): Response {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const resolved = resolveRun(projectId, runId);
  if (!resolved?.run) return json({ ok: true, cancelled: false });
  const run = resolved.run;
  run.cancelled = true;
  run.pendingPermission?.resolve("deny");
  run.abort?.abort();
  return json({ ok: true, cancelled: true });
}

/**
 * Handler modul run chat. Mengembalikan `null` bila path bukan milik modul ini
 * sehingga rantai handler di `main.ts` bisa lanjut.
 */
export function handleChatRunRequest(req: Request): Response | null {
  const url = new URL(req.url);
  const route = matchChatRunRoute(url.pathname);
  if (!route) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  try {
    switch (route.kind) {
      case "active":
        return handleActive(req);
      case "list":
        return handleList(route.projectId, req);
      case "snapshot":
        return handleSnapshot(route.projectId, route.runId, req, url);
      case "stream":
        return handleStream(route.projectId, route.runId, req, url);
      case "cancel":
        return handleCancel(route.projectId, route.runId, req);
    }
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
