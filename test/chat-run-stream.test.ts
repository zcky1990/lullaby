import { equal, ok } from "node:assert/strict";
import type { LlmProviderRow } from "../src/db/db.ts";
import type { Run } from "../src/server/chat/types.ts";

/**
 * REL-3 — stream langkah milik run, bukan milik koneksi.
 *
 * Yang dikunci di sini:
 * 1. setiap langkah dapat `seq` monoton (dasar reattach `fromSeq`),
 * 2. ring buffer dibatasi dan melaporkan gap (`truncated`),
 * 3. run yang dihapus tetap bisa diputar ulang dari arsip (UI yang dibuka
 *    ulang setelah window ditutup),
 * 4. kebijakan `keepRunningOnClose` + `activeRunCount` yang dipakai
 *    `src/desktop/window.ts` untuk memutuskan parkir vs keluar.
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const { closeDb } = await import("../src/db/db.ts");
const runStream = await import("../src/server/chat/run-stream.ts");
const state = await import("../src/server/chat/state.ts");
const background = await import("../src/server/chat/background.ts");
const routes = await import("../src/server/routes/chat-runs.ts");

const PROVIDER: LlmProviderRow = {
  id: "run-stream-test",
  name: "run-stream-test",
  provider: "openai",
  model: null,
  base_url: null,
  api_key: null,
  mode: "api",
  config: "{}",
  created_at: "",
  updated_at: "",
};

function makeRun(projectId = "project-1"): Run {
  return {
    id: crypto.randomUUID(),
    provider: PROVIDER,
    workspace: null,
    sessionId: "session-1",
    turns: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId,
    mode: "build",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
  };
}

function step(id: string) {
  return { id, kind: "thinking" as const, status: "running" as const, title: id };
}

function resetState(): void {
  for (const run of [...state.runs.values()]) state.deleteRun(run.id);
  state.runs.clear();
  runStream.clearArchivedRunStreams();
}

Deno.test("run-stream: setiap langkah dapat seq monoton dan ikut run/session", () => {
  resetState();
  const run = makeRun();
  const first = runStream.pushRunStep(run, step("a"));
  const second = runStream.pushRunStep(run, step("b"));
  equal(first.seq, 1);
  equal(second.seq, 2);
  equal(first.runId, run.id);
  equal(first.projectId, "project-1");
  equal(first.sessionId, "session-1");
  equal(run.stream?.seq, 2);
  equal(runStream.readRunSteps(run.stream!).steps.length, 2);
});

Deno.test("run-stream: fromSeq dipakai untuk reattach tanpa mengulang langkah lama", () => {
  resetState();
  const run = makeRun();
  for (const id of ["a", "b", "c"]) runStream.pushRunStep(run, step(id));
  const read = runStream.readRunSteps(run.stream!, { fromSeq: 2 });
  equal(read.steps.length, 1);
  equal(read.steps[0].id, "c");
  equal(read.lastSeq, 3);
  equal(read.truncated, false);
  // fromSeq yang lebih besar dari seq terakhir = tidak ada langkah baru.
  equal(runStream.readRunSteps(run.stream!, { fromSeq: 99 }).steps.length, 0);
});

Deno.test("run-stream: buffer dibatasi dan melaporkan gap", () => {
  resetState();
  const run = makeRun();
  const total = runStream.MAX_RUN_STEPS + 5;
  for (let i = 0; i < total; i++) runStream.pushRunStep(run, step(`s${i}`));
  const stream = run.stream!;
  equal(stream.seq, total);
  equal(stream.steps.length, runStream.MAX_RUN_STEPS);
  equal(stream.dropped, 5);
  const read = runStream.readRunSteps(stream, { fromSeq: 0 });
  equal(read.truncated, true);
  equal(read.steps[0].seq, 6);
  equal(read.lastSeq, total);
});

Deno.test("run-stream: subscriber menerima langkah live dan sinyal selesai", () => {
  resetState();
  const run = makeRun();
  const live: number[] = [];
  const unsubscribe = runStream.subscribeRunSteps(run.stream ?? runStream.ensureRunStream(run), (
    event,
  ) => live.push(event.seq));
  runStream.pushRunStep(run, step("a"));
  runStream.pushRunStep(run, step("b"));
  unsubscribe();
  runStream.pushRunStep(run, step("c"));
  equal(live.join(","), "1,2");

  let finished = 0;
  runStream.subscribeRunFinish(run.stream!, () => finished++);
  runStream.finishRunStream(run, {
    status: "done",
    message: "ok",
    sessionId: run.sessionId,
    changes: [],
    createdTickets: [],
  });
  equal(finished, 1);
  // Selesai dua kali tidak boleh memancarkan sinyal lagi.
  runStream.finishRunStream(run, { status: "error", error: "late", sessionId: run.sessionId });
  equal(finished, 1);
  equal(run.stream?.result?.status, "done");
});

Deno.test("run-stream: run yang dihapus tetap bisa diputar ulang dari arsip", () => {
  resetState();
  const run = makeRun();
  state.setRun(run);
  runStream.pushRunStep(run, step("a"));
  runStream.pushRunStep(run, step("b"));
  runStream.finishRunStream(run, {
    status: "done",
    message: "selesai",
    sessionId: run.sessionId,
    changes: [],
    createdTickets: [],
  });

  state.deleteRun(run.id);
  equal(state.getRun(run.id), undefined);
  const archived = runStream.getArchivedRunStream(run.id);
  ok(archived, "stream harus diarsipkan saat run dihapus");
  equal(archived!.steps.length, 2);
  equal(archived!.result?.status, "done");
  equal(archived!.finished, true);
  equal(runStream.archivedRunStreamCount(), 1);
});

Deno.test("run-stream: snapshot memuat status akhir dan langkah terakhir", () => {
  resetState();
  const run = makeRun();
  for (const id of ["a", "b", "c"]) runStream.pushRunStep(run, step(id));
  const snapshot = runStream.snapshotOf(run.stream!, { tailSteps: 2 });
  equal(snapshot.lastSeq, 3);
  equal(snapshot.steps.length, 2);
  equal(snapshot.finished, false);
  equal("result" in snapshot, false);
});

Deno.test("state: activeRunCount hanya menghitung run yang benar-benar berjalan", () => {
  resetState();
  const running = makeRun();
  const finished = makeRun();
  finished.finishedAt = Date.now();
  const awaitingReview = makeRun();
  awaitingReview.pendingChanges.set("call-1", {
    call: { id: "call-1", name: "write_file", arguments: "{}" },
    path: "a.txt",
    action: "create",
    before: "",
    after: "x\n",
    hunks: [],
    added: 1,
    removed: 0,
    decisions: new Map(),
  });
  const cancelled = makeRun();
  cancelled.cancelled = true;
  for (const run of [running, finished, awaitingReview, cancelled]) state.setRun(run);

  equal(state.activeRunCount(), 1);
  equal(state.listActiveRuns()[0].id, running.id);
  equal(state.isRunActive(running), true);
  equal(state.isRunActive(finished), false);
  equal(state.isRunActive(awaitingReview), false);
});

Deno.test("background: env override menang atas setting keep-running-on-close", () => {
  const original = Deno.env.get(background.KEEP_RUNNING_ON_CLOSE_ENV);
  try {
    equal(background.parseKeepRunningOnClose(null), true, "default = tetap jalan");
    equal(background.parseKeepRunningOnClose("false"), false);
    equal(background.parseKeepRunningOnClose("0"), false);
    equal(background.parseKeepRunningOnClose("true"), true);

    background.setKeepRunningOnClose(true);
    equal(background.keepRunningOnCloseEnabled(), true);

    Deno.env.set(background.KEEP_RUNNING_ON_CLOSE_ENV, "0");
    equal(background.keepRunningOnCloseEnabled(), false, "env mematikan tanpa restart");

    Deno.env.delete(background.KEEP_RUNNING_ON_CLOSE_ENV);
    background.setKeepRunningOnClose(false);
    equal(background.keepRunningOnCloseEnabled(), false);
  } finally {
    background.setKeepRunningOnClose(true);
    if (original === undefined) Deno.env.delete(background.KEEP_RUNNING_ON_CLOSE_ENV);
    else Deno.env.set(background.KEEP_RUNNING_ON_CLOSE_ENV, original);
  }
});

Deno.test("background: shouldKeepProcessAlive butuh run aktif + setting aktif", () => {
  resetState();
  const original = Deno.env.get(background.KEEP_RUNNING_ON_CLOSE_ENV);
  try {
    Deno.env.delete(background.KEEP_RUNNING_ON_CLOSE_ENV);
    background.setKeepRunningOnClose(true);
    equal(background.shouldKeepProcessAlive(), false, "tanpa run aktif: boleh keluar");

    const run = makeRun();
    state.setRun(run);
    equal(background.activeChatRunCount(), 1);
    equal(background.shouldKeepProcessAlive(), true);

    background.setKeepRunningOnClose(false);
    equal(background.shouldKeepProcessAlive(), false, "setting mati: keluar seperti biasa");
  } finally {
    background.setKeepRunningOnClose(true);
    if (original !== undefined) Deno.env.set(background.KEEP_RUNNING_ON_CLOSE_ENV, original);
  }
});

Deno.test("route: matchChatRunRoute mengenali semua endpoint reattach", () => {
  equal(routes.matchChatRunRoute("/api/chat/runs/active")?.kind, "active");
  const list = routes.matchChatRunRoute("/api/projects/p1/chat/runs");
  equal(list?.kind, "list");
  equal(list && "projectId" in list ? list.projectId : "", "p1");

  const stream = routes.matchChatRunRoute("/api/projects/p1/chat/runs/run-1/stream");
  equal(stream?.kind, "stream");
  equal(stream && "runId" in stream ? stream.runId : "", "run-1");

  const cancel = routes.matchChatRunRoute("/api/projects/p1/chat/runs/run-1/cancel");
  equal(cancel?.kind, "cancel");

  const snapshot = routes.matchChatRunRoute("/api/projects/p1/chat/runs/run-1");
  equal(snapshot?.kind, "snapshot");

  // Path milik router utama tidak boleh direbut modul ini.
  equal(routes.matchChatRunRoute("/api/projects/p1/chat"), null);
  equal(routes.matchChatRunRoute("/api/projects/p1/chat/sessions"), null);
  equal(routes.matchChatRunRoute("/api/projects/p1/chat/cancel"), null);
  equal(routes.matchChatRunRoute("/api/chat/review"), null);
});

Deno.test({
  name: "run-stream: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    resetState();
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
