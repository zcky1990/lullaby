import { equal, ok } from "node:assert/strict";

/**
 * LOCAL-67BE3F: aktivitas isolate terminal sesi chat terlihat oleh pengguna.
 *
 * Test ini menjalankan perintah lewat tool AI `run_terminal_command` (tanpa
 * membuka sesi terminal pengguna), lalu membuktikan dua hal yang dibutuhkan
 * panel aktivitas read-only:
 * 1. server menyiarkan event SSE live (`command_started` → `output` →
 *    `command_finished`) untuk sesi itu saja, dan
 * 2. route `GET …/terminal-commands` mengembalikan perintah lengkap dengan
 *    pelaku (AI), exit code, dan output — sehingga view-model UI
 *    (`web/src/lib/chat-isolate-activity.ts`) menampilkan perintah tersebut.
 *
 * Ini test end-to-end: prompt AI → eksekusi di isolate → perintah muncul di
 * tampilan.
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
const terminalDb = await import("../src/db/chat-terminal.ts");
const isolateMod = await import("../src/server/chat/terminal-isolate.ts");
const bus = await import("../src/server/bus.ts");
const routes = await import("../src/server/routes/chat-terminal.ts");
const view = await import("../web/src/lib/chat-isolate-activity.ts");
const { appToken } = await import("../src/server/session.ts");
const { executeTool } = await import("../src/server/chat/tools.ts");
type Run = import("../src/server/chat/types.ts").Run;
type StreamEvent = import("../web/src/lib/chat-isolate-activity.ts").IsolateStreamEvent;

const workspace = await Deno.makeTempDir();
const project = await db.createProject({
  id: crypto.randomUUID(),
  name: "Chat Terminal Activity",
  workspacePath: workspace,
});

async function newSession(title: string): Promise<string> {
  const session = await db.createChatSession(project.id, title);
  return session.id;
}

function fakeRun(sessionId: string): Run {
  return {
    id: crypto.randomUUID(),
    workspace,
    projectId: project.id,
    sessionId,
    mode: "build",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    changes: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    turns: [],
    createdAt: 0,
    requestTerminalAccess: () => Promise.resolve("allow" as const),
  } as unknown as Run;
}

async function aiRunCommand(run: Run, command: string): Promise<string> {
  return await executeTool(run, {
    id: crypto.randomUUID(),
    name: "run_terminal_command",
    arguments: JSON.stringify({ command }),
  });
}

async function commandsEndpoint(sessionId: string): Promise<Response> {
  const res = await routes.handleChatTerminalRequest(
    new Request(
      `http://127.0.0.1/api/projects/${project.id}/chat/sessions/${sessionId}/terminal-commands`,
      { headers: { "x-app-token": appToken() } },
    ),
  );
  ok(res, "route terminal-commands harus tertangani");
  return res;
}

Deno.test("e2e: perintah hasil run AI muncul di view aktivitas isolate", async () => {
  isolateMod.terminateAllChatIsolates();

  const sessionId = await newSession("Sesi aktivitas");
  await terminalDb.setChatTerminalAccess(sessionId, "allow", { actor: "user" });

  // Sebelum ada perintah: view menampilkan state kosong (belum ada isolate).
  const before = await commandsEndpoint(sessionId);
  equal(before.status, 200);
  const beforePayload = await before.json();
  const beforeView = view.normalizeIsolateActivity(sessionId, beforePayload);
  equal(view.isolateActivityEmptyKind(beforeView), "no-isolate");
  equal(beforeView.commands.length, 0);

  const events: StreamEvent[] = [];
  const unsubscribe = bus.onBus((event) => {
    if (!event.type.startsWith("chat.terminal.")) return;
    events.push({ type: event.type, payload: event.payload });
  });

  let toolOutput = "";
  try {
    toolOutput = await aiRunCommand(fakeRun(sessionId), "printf 'halo-dari-isolate'");
  } finally {
    unsubscribe();
  }

  const parsedTool = JSON.parse(toolOutput) as { recordId: string; status: string };
  equal(parsedTool.status, "done");

  // 1. Event live disiarkan berurutan untuk perintah ini (tanpa refresh manual).
  const started = events.find((event) => event.type === "chat.terminal.command_started");
  const finished = events.find((event) => event.type === "chat.terminal.command_finished");
  const outputs = events.filter((event) => event.type === "chat.terminal.output");
  ok(started, "event command_started harus disiarkan");
  ok(finished, "event command_finished harus disiarkan");
  ok(outputs.length > 0, "output harus di-stream lewat event chat.terminal.output");

  for (const event of events) {
    const payload = event.payload as { sessionId?: string; commandId?: string };
    equal(payload.sessionId, sessionId, "event isolate hanya untuk sesi ini");
    equal(payload.commandId, parsedTool.recordId, "semua event menunjuk perintah yang sama");
  }

  // 2. View-model: event live saja sudah membentuk kartu perintah (streaming).
  const liveView = events.reduce(
    (state, event) => view.applyIsolateEvent(state, event),
    view.emptyIsolateActivity(sessionId),
  );
  equal(liveView.commands.length, 1);
  equal(liveView.commands[0].id, parsedTool.recordId);
  equal(liveView.commands[0].command, "printf 'halo-dari-isolate'");
  equal(liveView.commands[0].actor, "ai");
  equal(liveView.commands[0].status, "done");
  equal(liveView.commands[0].exitCode, 0);
  ok(liveView.commands[0].output.includes("halo-dari-isolate"));

  // 3. Snapshot REST (dibuka ulang / setelah reload) memuat perintah yang sama.
  const after = await commandsEndpoint(sessionId);
  equal(after.status, 200);
  const payload = await after.json() as {
    isolate: { id: string; status: string } | null;
    retention: { maxCommands: number; maxOutputChars: number };
    commands: Array<{
      id: string;
      actor: string;
      command: string;
      status: string;
      exitCode: number;
      output: string;
      isolateId: string;
    }>;
  };
  ok(payload.isolate, "isolate sesi harus terdaftar");
  equal(payload.isolate.status, "ready");
  equal(payload.retention.maxCommands, terminalDb.CHAT_TERMINAL_COMMAND_RETENTION);
  ok(payload.retention.maxOutputChars > 0);
  equal(payload.commands.length, 1);
  equal(payload.commands[0].id, parsedTool.recordId);
  equal(payload.commands[0].actor, "ai");
  equal(payload.commands[0].exitCode, 0);
  ok(payload.commands[0].output.includes("halo-dari-isolate"));

  const snapshotView = view.normalizeIsolateActivity(sessionId, payload);
  equal(view.isolateActivityEmptyKind(snapshotView), null);
  equal(snapshotView.commands.length, 1);
  equal(snapshotView.commands[0].command, "printf 'halo-dari-isolate'");
  equal(snapshotView.commands[0].isolateId, payload.isolate.id);
  ok(snapshotView.commands[0].output.includes("halo-dari-isolate"));

  // Perintah tetap bisa dibaca setelah reload (snapshot + live tidak duplikat).
  const merged = view.mergeIsolateSnapshot(liveView, snapshotView);
  equal(merged.commands.length, 1);

  // Tidak ada sesi terminal pengguna yang dibuat: isolate sepenuhnya terpisah.
  const { terminalSessionCount } = await import("../src/server/terminal-sessions.ts");
  equal(terminalSessionCount(), 0);
});

Deno.test("e2e: penolakan akses tetap muncul di view sebagai perintah ditolak", async () => {
  isolateMod.terminateAllChatIsolates();
  const sessionId = await newSession("Sesi ditolak");
  await terminalDb.setChatTerminalAccess(sessionId, "not-allow", { actor: "user" });

  const events: StreamEvent[] = [];
  const unsubscribe = bus.onBus((event) => {
    if (!event.type.startsWith("chat.terminal.")) return;
    events.push({ type: event.type, payload: event.payload });
  });
  try {
    const output = await aiRunCommand(fakeRun(sessionId), "touch tidak-boleh-ada.txt");
    ok(output.startsWith("Error:"));
  } finally {
    unsubscribe();
  }

  const finished = events.find((event) => event.type === "chat.terminal.command_finished");
  ok(finished, "penolakan harus tetap tercatat di aktivitas isolate");

  const state = events.reduce(
    (current, event) => view.applyIsolateEvent(current, event),
    view.emptyIsolateActivity(sessionId),
  );
  equal(state.commands.length, 1);
  equal(state.commands[0].status, "rejected");
  equal(state.commands[0].command, "touch tidak-boleh-ada.txt");
  ok(state.commands[0].error?.includes("not-allow"));
});

Deno.test("retensi: perintah lama dibuang setelah melewati batas sesi", async () => {
  const sessionId = await newSession("Sesi retensi");
  const total = terminalDb.CHAT_TERMINAL_COMMAND_RETENTION + 3;
  for (let index = 0; index < total; index++) {
    await terminalDb.createChatTerminalCommand({
      sessionId,
      projectId: project.id,
      isolateId: "isolate-retensi",
      command: `echo ${index}`,
      cwd: workspace,
    });
  }
  const rows = await terminalDb.listChatTerminalCommands(
    sessionId,
    terminalDb.CHAT_TERMINAL_COMMAND_RETENTION + 50,
  );
  equal(rows.length, terminalDb.CHAT_TERMINAL_COMMAND_RETENTION);
  const commands = rows.map((row) => row.command);
  ok(commands.includes(`echo ${total - 1}`), "perintah terbaru dipertahankan");
  ok(!commands.includes("echo 0"), "perintah paling lama dibuang");
});
