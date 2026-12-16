import { describe, expect, it } from "vitest";
import {
  parseChatRunFrame,
  pickRunningRun,
  type ChatRunSummary,
} from "@/lib/chat-run-stream";

/**
 * BG-1 (LOCAL-09DE4B tugas 1): menempel ulang ke run yang masih berjalan.
 *
 * Yang dikunci: pemilihan run (session aktif, atau run terbaru saat sesi belum
 * dipilih setelah webview reload) dan parser frame NDJSON stream run.
 */
function run(overrides: Partial<ChatRunSummary> = {}): ChatRunSummary {
  return {
    runId: "run-1",
    projectId: "project-1",
    sessionId: "session-1",
    status: "running",
    mode: "build",
    lastSeq: 0,
    startedAt: 1,
    finishedAt: null,
    lastActivityAt: 1,
    ...overrides,
  };
}

describe("pickRunningRun", () => {
  it("mengambil run running milik session aktif", () => {
    const runs = [
      run({ runId: "a", sessionId: "session-1" }),
      run({ runId: "b", sessionId: "session-2" }),
    ];
    expect(pickRunningRun(runs, "session-2")?.runId).toBe("b");
  });

  it("mengabaikan run yang tidak running", () => {
    const runs = [
      run({ runId: "review", sessionId: "session-1", status: "awaiting_review" }),
      run({ runId: "done", sessionId: "session-1", status: "done" }),
    ];
    expect(pickRunningRun(runs, "session-1")).toBeNull();
  });

  it("tanpa session aktif (setelah reload) mengambil run running pertama", () => {
    const runs = [
      run({ runId: "newest" }),
      run({ runId: "older" }),
    ];
    expect(pickRunningRun(runs, null)?.runId).toBe("newest");
    expect(pickRunningRun(runs, undefined)?.runId).toBe("newest");
  });

  it("session aktif tanpa run berjalan → null (tidak menempel ke sesi lain)", () => {
    const runs = [run({ runId: "other", sessionId: "session-9" })];
    expect(pickRunningRun(runs, "session-1")).toBeNull();
  });

  it("daftar kosong → null", () => {
    expect(pickRunningRun([], "session-1")).toBeNull();
  });
});

describe("parseChatRunFrame", () => {
  it("membaca frame step", () => {
    const step = { id: "s1", kind: "tool", status: "running", title: "Menulis a.ts", ts: 1 };
    const frame = parseChatRunFrame(JSON.stringify({ type: "step", step }));
    expect(frame).toEqual({ type: "step", step });
  });

  it("membaca frame end beserta hasil akhir", () => {
    const result = { status: "done", message: "ok", sessionId: "session-1" };
    const frame = parseChatRunFrame(JSON.stringify({ type: "end", result, lastSeq: 3 }));
    expect(frame).toEqual({ type: "end", result });
  });

  it("membaca frame hello", () => {
    const frame = parseChatRunFrame(
      JSON.stringify({
        type: "hello",
        runId: "run-1",
        sessionId: "session-1",
        lastSeq: 4,
        truncated: false,
        finished: false,
      }),
    );
    expect(frame).toEqual({
      type: "hello",
      runId: "run-1",
      sessionId: "session-1",
      lastSeq: 4,
      truncated: false,
      finished: false,
    });
  });

  it("baris kosong (heartbeat), JSON rusak, dan tipe asing → null", () => {
    expect(parseChatRunFrame("")).toBeNull();
    expect(parseChatRunFrame("   ")).toBeNull();
    expect(parseChatRunFrame("{ not json")).toBeNull();
    expect(parseChatRunFrame(JSON.stringify({ type: "unknown" }))).toBeNull();
    expect(parseChatRunFrame(JSON.stringify({ type: "step" }))).toBeNull();
    expect(parseChatRunFrame(JSON.stringify({ type: "hello" }))).toBeNull();
  });
});
