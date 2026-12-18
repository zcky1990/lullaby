import { describe, expect, it } from "vitest";
import {
  applyIsolateEvent,
  capOutputTail,
  commandStatusLabelKey,
  commandStatusTone,
  emptyIsolateActivity,
  formatIsolateDuration,
  formatIsolateTime,
  isolateActivityEmptyKind,
  isolateStatusLabelKey,
  isolateTimestampValue,
  MAX_ACTIVITY_COMMANDS,
  MAX_DISPLAY_OUTPUT_CHARS,
  mergeIsolateSnapshot,
  normalizeIsolateActivity,
  normalizeIsolateCommand,
  sortIsolateCommands,
  type ChatIsolateActivity,
  type ChatIsolateCommand,
} from "./chat-isolate-activity";

/**
 * LOCAL-67BE3F: view-model aktivitas isolate terminal milik satu chat session.
 *
 * Guard yang dijaga test ini:
 * - snapshot REST (`GET …/terminal-commands`) dinormalkan ke state tampilan,
 * - event SSE live (started → output → finished) menggabungkan diri tanpa
 *   refresh manual, dan event sesi lain tidak bocor ke sesi ini,
 * - tampilan kosong dibedakan: belum ada sesi / belum ada isolate / belum ada
 *   perintah,
 * - retensi (200 perintah, output dipotong ekornya) dihormati di sisi tampilan.
 */
const sessionId = "session-1";

function command(overrides: Partial<ChatIsolateCommand> = {}): ChatIsolateCommand {
  return {
    id: "cmd-1",
    sessionId,
    command: "echo halo",
    cwd: "/repo",
    isolateId: "isolate-1",
    actor: "ai",
    status: "running",
    exitCode: null,
    durationMs: 0,
    stdout: "",
    stderr: "",
    output: "",
    error: null,
    truncated: false,
    startedAt: "2026-12-18 10:40:00",
    finishedAt: null,
    ...overrides,
  };
}

const snapshotPayload = {
  sessionId,
  isolate: {
    id: "isolate-1",
    sessionId,
    projectId: "project-1",
    workspace: "/repo",
    shell: "/bin/zsh",
    status: "ready",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_001_000,
    activeCommands: 0,
    buffered: 42,
  },
  retention: { maxCommands: 200, maxOutputChars: 60_000 },
  commands: [
    {
      id: "cmd-old",
      sessionId,
      command: "npm test",
      cwd: "/repo",
      isolateId: "isolate-1",
      actor: "ai",
      status: "done",
      exitCode: 0,
      durationMs: 1_500,
      stdout: "ok",
      stderr: "",
      output: "ok",
      error: null,
      truncated: false,
      startedAt: "2026-12-18 10:39:00",
      finishedAt: "2026-12-18 10:39:02",
    },
    {
      id: "cmd-new",
      sessionId,
      command: "npm run build",
      cwd: "/repo",
      isolateId: "isolate-1",
      actor: "ai",
      status: "running",
      exitCode: null,
      durationMs: 0,
      stdout: "",
      stderr: "",
      output: "",
      error: null,
      truncated: false,
      startedAt: "2026-12-18 10:40:00",
      finishedAt: null,
    },
  ],
};

describe("snapshot REST → state tampilan", () => {
  it("menormalkan isolate + perintah dan mengurutkan terbaru dulu", () => {
    const activity = normalizeIsolateActivity(sessionId, snapshotPayload);
    expect(activity.sessionId).toBe(sessionId);
    expect(activity.isolate?.id).toBe("isolate-1");
    expect(activity.isolate?.status).toBe("ready");
    expect(activity.commands.map((item) => item.id)).toEqual(["cmd-new", "cmd-old"]);
    expect(activity.commands[1].exitCode).toBe(0);
    expect(activity.commands[1].actor).toBe("ai");
  });

  it("payload kosong/`null` = belum ada isolate & perintah", () => {
    const activity = normalizeIsolateActivity(sessionId, null);
    expect(activity.isolate).toBeNull();
    expect(activity.commands).toEqual([]);
    expect(isolateActivityEmptyKind(activity)).toBe("no-isolate");
  });

  it("pelaku default AI dan status tak dikenal jadi error", () => {
    const parsed = normalizeIsolateCommand({
      id: "cmd-x",
      command: "ls",
      status: "entah-apa",
      startedAt: "2026-12-18 10:00:00",
    });
    expect(parsed?.actor).toBe("ai");
    expect(parsed?.status).toBe("error");
    expect(normalizeIsolateCommand({ command: "tanpa-id" })).toBeNull();
  });

  it("perintah ganda di snapshot dibuang", () => {
    const activity = normalizeIsolateActivity(sessionId, {
      commands: [command({ id: "same" }), command({ id: "same" })],
    });
    expect(activity.commands).toHaveLength(1);
  });
});

describe("event SSE live", () => {
  it("started → output → finished membangun satu perintah tanpa refresh", () => {
    let activity = emptyIsolateActivity(sessionId);
    activity = applyIsolateEvent(activity, {
      type: "chat.terminal.command_started",
      payload: {
        sessionId,
        projectId: "project-1",
        isolateId: "isolate-1",
        commandId: "cmd-1",
        command: "npm run build",
        cwd: "/repo",
        actor: "ai",
        status: "running",
        startedAt: "2026-12-18 10:40:00",
      },
    });
    expect(activity.commands).toHaveLength(1);
    expect(activity.commands[0].status).toBe("running");
    expect(activity.commands[0].actor).toBe("ai");

    activity = applyIsolateEvent(activity, {
      type: "chat.terminal.output",
      payload: { sessionId, commandId: "cmd-1", stream: "stdout", text: "membangun…\n" },
    });
    expect(activity.commands[0].output).toBe("membangun…\n");
    expect(activity.commands[0].stdout).toBe("membangun…\n");

    activity = applyIsolateEvent(activity, {
      type: "chat.terminal.output",
      payload: { sessionId, commandId: "cmd-1", stream: "stderr", text: "peringatan\n" },
    });
    expect(activity.commands[0].stderr).toBe("peringatan\n");
    expect(activity.commands[0].output).toBe("membangun…\nperingatan\n");

    activity = applyIsolateEvent(activity, {
      type: "chat.terminal.command_finished",
      payload: {
        sessionId,
        commandId: "cmd-1",
        command: "npm run build",
        cwd: "/repo",
        isolateId: "isolate-1",
        actor: "ai",
        status: "done",
        exitCode: 0,
        durationMs: 1_250,
        output: "membangun…\nselesai\n",
        stdout: "membangun…\nselesai\n",
        stderr: "peringatan\n",
        error: null,
        truncated: false,
        finishedAt: "2026-12-18T10:40:02.000Z",
      },
    });
    const [done] = activity.commands;
    expect(done.status).toBe("done");
    expect(done.exitCode).toBe(0);
    expect(done.durationMs).toBe(1_250);
    expect(done.output).toContain("selesai");
    expect(done.finishedAt).toBe("2026-12-18T10:40:02.000Z");
  });

  it("event sesi lain diabaikan", () => {
    const activity = emptyIsolateActivity(sessionId);
    const next = applyIsolateEvent(activity, {
      type: "chat.terminal.command_started",
      payload: { sessionId: "session-lain", commandId: "cmd-x", command: "rm -rf /" },
    });
    expect(next).toBe(activity);
  });

  it("output untuk perintah tak dikenal diabaikan (snapshot tetap sumber kebenaran)", () => {
    const activity: ChatIsolateActivity = {
      sessionId,
      isolate: null,
      commands: [command()],
    };
    const next = applyIsolateEvent(activity, {
      type: "chat.terminal.output",
      payload: { sessionId, commandId: "cmd-lain", stream: "stdout", text: "x" },
    });
    expect(next).toBe(activity);
  });

  it("event finished untuk perintah yang belum pernah terlihat tetap tampil", () => {
    const activity = applyIsolateEvent(emptyIsolateActivity(sessionId), {
      type: "chat.terminal.command_finished",
      payload: {
        sessionId,
        commandId: "cmd-late",
        command: "touch x",
        cwd: "/repo",
        isolateId: "isolate-7",
        status: "rejected",
        exitCode: null,
        durationMs: 0,
        output: "Akses terminal sesi ini not-allow.",
        error: "Akses terminal sesi ini not-allow.",
        truncated: false,
        finishedAt: "2026-12-18T10:41:00.000Z",
      },
    });
    expect(activity.commands).toHaveLength(1);
    expect(activity.commands[0].status).toBe("rejected");
    expect(activity.commands[0].isolateId).toBe("isolate-7");
    expect(activity.commands[0].error).toContain("not-allow");
  });

  it("snapshot yang datang terlambat tidak menghapus perintah live", () => {
    const live = applyIsolateEvent(emptyIsolateActivity(sessionId), {
      type: "chat.terminal.command_started",
      payload: {
        sessionId,
        commandId: "cmd-live",
        command: "npm test",
        cwd: "/repo",
        isolateId: "isolate-1",
        startedAt: "2026-12-18 10:41:00",
      },
    });
    const snapshot = normalizeIsolateActivity(sessionId, snapshotPayload);
    const merged = mergeIsolateSnapshot(live, snapshot);
    expect(merged.commands.map((item) => item.id)).toEqual(["cmd-live", "cmd-new", "cmd-old"]);
    expect(merged.isolate?.id).toBe("isolate-1");
  });
});

describe("empty state", () => {
  it("membedakan belum ada sesi / isolate / perintah", () => {
    expect(isolateActivityEmptyKind(emptyIsolateActivity(""))).toBe("no-session");
    expect(isolateActivityEmptyKind(emptyIsolateActivity(sessionId))).toBe("no-isolate");

    const readyNoCommands: ChatIsolateActivity = {
      sessionId,
      isolate: normalizeIsolateActivity(sessionId, snapshotPayload).isolate,
      commands: [],
    };
    expect(isolateActivityEmptyKind(readyNoCommands)).toBe("no-commands");

    expect(isolateActivityEmptyKind(normalizeIsolateActivity(sessionId, snapshotPayload))).toBeNull();
  });
});

describe("retensi & format", () => {
  it("menyimpan ekor output saat dipotong", () => {
    expect(capOutputTail("abcdef", 3)).toBe("def");
    expect(capOutputTail("abc", 10)).toBe("abc");
  });

  it("output live dipotong mengikuti cap tampilan, ekornya dipertahankan", () => {
    const activity: ChatIsolateActivity = { sessionId, isolate: null, commands: [command()] };
    const chunk = "x".repeat(MAX_DISPLAY_OUTPUT_CHARS + 500);
    const next = applyIsolateEvent(activity, {
      type: "chat.terminal.output",
      payload: { sessionId, commandId: "cmd-1", stream: "stdout", text: chunk },
    });
    expect(next.commands[0].output.length).toBe(MAX_DISPLAY_OUTPUT_CHARS);
    expect(next.commands[0].truncated).toBe(true);
  });

  it("maksimal 200 perintah disimpan (yang paling lama dibuang)", () => {
    const many = Array.from({ length: MAX_ACTIVITY_COMMANDS + 5 }, (_, index) =>
      command({
        id: `cmd-${index}`,
        startedAt: `2026-12-18 10:${String(index % 60).padStart(2, "0")}:00`,
      }));
    const activity = normalizeIsolateActivity(sessionId, { commands: many });
    expect(activity.commands).toHaveLength(MAX_ACTIVITY_COMMANDS);
    expect(activity.commands.some((item) => item.id === "cmd-0")).toBe(false);
  });

  it("sort stabil untuk waktu yang sama", () => {
    const sorted = sortIsolateCommands([
      command({ id: "a", startedAt: "2026-12-18 10:00:00" }),
      command({ id: "b", startedAt: "2026-12-18 10:00:00" }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("waktu SQLite UTC dan ISO diparse ke epoch yang sama-sama valid", () => {
    expect(isolateTimestampValue("2026-12-18 10:40:00"))
      .toBe(isolateTimestampValue("2026-12-18T10:40:00.000Z"));
    expect(isolateTimestampValue("")).toBe(0);
    expect(isolateTimestampValue("bukan-tanggal")).toBe(0);
    expect(formatIsolateTime("")).toBe("");
    expect(formatIsolateTime("2026-12-18 10:40:00")).toMatch(/\d{2}[.:]\d{2}/);
  });

  it("durasi diformat ramah", () => {
    expect(formatIsolateDuration(0)).toBe("0 ms");
    expect(formatIsolateDuration(250)).toBe("250 ms");
    expect(formatIsolateDuration(1_500)).toBe("1.5 s");
    expect(formatIsolateDuration(65_000)).toBe("1m 5s");
  });

  it("status → key kamus + tone", () => {
    expect(commandStatusLabelKey("done")).toBe("terminal.isolate.commandStatus.done");
    expect(isolateStatusLabelKey("terminated")).toBe("terminal.isolate.status.terminated");
    expect(commandStatusTone("running")).toBe("running");
    expect(commandStatusTone("done")).toBe("success");
    expect(commandStatusTone("failed")).toBe("danger");
    expect(commandStatusTone("timeout")).toBe("warning");
    expect(commandStatusTone("canceled")).toBe("neutral");
  });
});
