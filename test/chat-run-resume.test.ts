import { equal, ok } from "node:assert/strict";
import { join } from "node:path";
import type { LlmProviderRow } from "../src/db/db.ts";
import type { ChatTurn, Run, ToolCall } from "../src/server/chat/types.ts";

/**
 * BG-6 (LOCAL-487C4B) — journal langkah run + resume setelah crash.
 *
 * Yang dikunci di sini:
 * 1. roundtrip journal: frame langkah, `turn`, dan tool call (satu baris per
 *    `tool_call_id` → `UNIQUE (run_id, tool_call_id)`),
 * 2. idempotency: tool yang sudah punya hasil **di-skip**, tool non-idempoten
 *    ditandai `needs_review`, `write_file` hanya diulang bila hash isi file di
 *    disk masih sama,
 * 3. re-entry loop `resumeChatRun` dengan LLM stub: batch yang terputus
 *    dilanjutkan, tidak ada tool yang dieksekusi dua kali,
 * 4. bootstrap `running` → `resumable`, dan pruning journal.
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
const {
  appendChatRunStep,
  closeDb,
  createChatSession,
  createLlmProvider,
  createProject,
  getChatRun,
  listChatRunSteps,
  markResumableChatRuns,
  pruneChatRunSteps,
  upsertChatRun,
} = db;
const journal = await import("../src/server/chat/journal.ts");
const agent = await import("../src/server/chat/agent.ts");
const state = await import("../src/server/chat/state.ts");
const runStream = await import("../src/server/chat/run-stream.ts");
const routes = await import("../src/server/routes/chat-runs.ts");
const { emitChatStep } = await import("../src/server/chat/steps.ts");

const PROVIDER: LlmProviderRow = {
  id: "journal-test",
  name: "journal-test",
  provider: "openai",
  model: null,
  base_url: null,
  api_key: null,
  mode: "api",
  config: "{}",
  created_at: "",
  updated_at: "",
};

function makeRun(id: string = crypto.randomUUID(), projectId = "project-1"): Run {
  return {
    id,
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

interface StubReply {
  text?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: string }>;
}

interface StubRequest {
  messages: Array<{ role: string; content?: unknown; tool_call_id?: string }>;
}

/** Server lokal di port acak (port 0 tidak selalu tersedia di sandbox CI). */
function serveOnFreePort(
  handler: (req: Request) => Response | Promise<Response>,
): Deno.HttpServer<Deno.NetAddr> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    try {
      return Deno.serve({ hostname: "127.0.0.1", port, onListen: () => {} }, handler);
    } catch (error) {
      if (!/Address already in use|AddrInUse/.test(String(error))) throw error;
    }
  }
  throw new Error("Tidak ada port lokal yang bebas untuk test.");
}

/** LLM stub: server OpenAI-compatible lokal (tanpa jaringan luar). */
function startLlmStub(replies: StubReply[]) {
  const requests: StubRequest[] = [];
  const server = serveOnFreePort(async (req) => {
    const body = (await req.json()) as StubRequest;
    requests.push(body);
    const reply = replies[Math.min(requests.length - 1, replies.length - 1)] ?? {};
    return Response.json({
      choices: [{
        message: {
          content: reply.text ?? "",
          ...(reply.toolCalls?.length
            ? {
              tool_calls: reply.toolCalls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: call.arguments },
              })),
            }
            : {}),
        },
      }],
    });
  });
  const { port } = server.addr as Deno.NetAddr;
  return { url: `http://127.0.0.1:${port}`, requests, stop: () => server.shutdown() };
}

Deno.test("journal: roundtrip langkah + turn + tool call (satu baris per tool_call_id)", async () => {
  const run = makeRun();
  emitChatStep(run, { id: "s1", kind: "thinking", status: "done", title: "Analisis" });
  const call: ToolCall = {
    id: "call-1",
    name: "read_file",
    arguments: JSON.stringify({ path: "a.txt" }),
  };
  await journal.journalTurn(run, { role: "user", content: "halo" });
  await journal.journalToolStart(run, call);
  await journal.journalToolStart(run, call);
  await journal.journalToolResult(run, call, "isi file");
  await journal.flushRunJournal(run.id);

  const rows = await listChatRunSteps(run.id);
  equal(
    rows.filter((row) => row.tool_call_id === "call-1").length,
    1,
    "satu tool call = satu baris",
  );
  equal(rows.filter((row) => row.type === "tool_result").length, 1);

  const loaded = await journal.loadRunJournal(run.id);
  equal(loaded.steps.length, 1);
  equal(loaded.steps[0].id, "s1");
  equal(loaded.turns.length, 1);
  equal(loaded.turns[0].role, "user");
  equal(loaded.tools.get("call-1")?.state, "result");
  equal(loaded.tools.get("call-1")?.result, "isi file");
});

Deno.test("resume: tool yang sudah punya hasil di-skip, tool non-idempoten → needs_review", async () => {
  const run = makeRun();
  const done: ToolCall = { id: "c-done", name: "read_file", arguments: "{}" };
  const terminal: ToolCall = {
    id: "c-term",
    name: "write_terminal",
    arguments: JSON.stringify({ input: "git commit -m x" }),
  };
  const ticket: ToolCall = {
    id: "c-ticket",
    name: "create_ticket",
    arguments: JSON.stringify({ title: "x" }),
  };
  const fresh: ToolCall = { id: "c-new", name: "read_file", arguments: "{}" };

  await journal.journalToolStart(run, done);
  await journal.journalToolResult(run, done, "hasil lama");
  await journal.journalToolStart(run, terminal);
  await journal.journalToolStart(run, ticket);
  await journal.flushRunJournal(run.id);

  const resumed = makeRun(run.id);
  resumed.journal = await journal.loadRunJournal(run.id);

  const skip = await journal.resumeDecisionFor(resumed, done);
  equal(skip.kind, "skip");
  equal(skip.kind === "skip" ? skip.result : "", "hasil lama");
  equal((await journal.resumeDecisionFor(resumed, terminal)).kind, "needs_review");
  equal((await journal.resumeDecisionFor(resumed, ticket)).kind, "needs_review");
  equal((await journal.resumeDecisionFor(resumed, fresh)).kind, "execute");
});

Deno.test("resume: write_file hanya diulang bila hash isi file di disk masih sama", async () => {
  const root = await Deno.makeTempDir();
  try {
    const run = makeRun();
    run.workspace = root;
    const call: ToolCall = {
      id: "c-write",
      name: "write_file",
      arguments: JSON.stringify({ path: "note.txt", content: "baru\n" }),
    };
    await Deno.writeTextFile(join(root, "note.txt"), "lama\n");
    await journal.journalToolStart(run, call, {
      preHash: await journal.hashText("lama\n"),
      postHash: await journal.hashText("baru\n"),
    });
    await journal.flushRunJournal(run.id);
    const resumed = makeRun(run.id);
    resumed.workspace = root;
    resumed.journal = await journal.loadRunJournal(run.id);

    // Belum ditulis sebelum crash → aman diulang.
    equal((await journal.resumeDecisionFor(resumed, call)).kind, "execute");
    // Sudah ter-apply (isi di disk = hasil tulis) → jangan ditulis dua kali.
    await Deno.writeTextFile(join(root, "note.txt"), "baru\n");
    equal((await journal.resumeDecisionFor(resumed, call)).kind, "skip");
    // Isi file di disk sudah diubah hal lain → butuh review manual.
    await Deno.writeTextFile(join(root, "note.txt"), "diubah orang lain\n");
    equal((await journal.resumeDecisionFor(resumed, call)).kind, "needs_review");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("resume: re-entry loop melanjutkan batch terputus tanpa eksekusi ganda", async () => {
  const root = await Deno.makeTempDir();
  const stub = startLlmStub([{ text: "Selesai setelah resume." }]);
  try {
    // Kondisi setelah crash: file sudah terisi oleh write_file yang terputus.
    await Deno.writeTextFile(join(root, "a.txt"), "isi-baru\n");
    const project = await createProject({
      id: crypto.randomUUID(),
      name: "Resume Test",
      workspacePath: root,
    });
    const session = await createChatSession(project.id, "Resume Test");
    const provider = await createLlmProvider({
      id: crypto.randomUUID(),
      name: "Stub",
      provider: "openai",
      model: "stub-model",
      baseUrl: stub.url,
      apiKey: "stub",
      mode: "api",
    });

    const runId = crypto.randomUUID();
    await upsertChatRun({
      id: runId,
      projectId: project.id,
      sessionId: session.id,
      status: "resumable",
      pendingChanges: "[]",
      config: {
        providerId: provider.id,
        model: "stub-model",
        mode: "build",
        maxSteps: 4,
        temperature: 0.5,
      },
    });

    const writeCall: ToolCall = {
      id: "call-write",
      name: "write_file",
      arguments: JSON.stringify({ path: "a.txt", content: "isi-baru\n" }),
    };
    const termCall: ToolCall = {
      id: "call-term",
      name: "write_terminal",
      arguments: JSON.stringify({ input: "git commit -m x" }),
    };
    const turns: ChatTurn[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "kerjakan" },
      { role: "assistant", content: "", toolCalls: [writeCall, termCall] },
    ];
    for (const turn of turns) {
      await appendChatRunStep({ runId, type: "turn", payload: turn });
    }
    // write_file selesai sebelum crash (hasilnya ada di journal) …
    await appendChatRunStep({
      runId,
      type: "tool_result",
      toolCallId: writeCall.id,
      payload: { call: writeCall, toolName: writeCall.name, result: "Wrote a.txt (+1/-0)" },
    });
    // … sedangkan write_terminal terputus di tengah eksekusi.
    await appendChatRunStep({
      runId,
      type: "tool_call",
      toolCallId: termCall.id,
      payload: { call: termCall, toolName: termCall.name },
    });
    // Satu frame langkah lama: harus muncul lagi di ring buffer (UI reattach).
    await appendChatRunStep({
      runId,
      type: "step",
      payload: {
        id: "tool-call-write",
        kind: "tool",
        status: "done",
        title: "Menulis a.txt",
        ts: 1,
        seq: 1,
        runId,
        projectId: project.id,
        sessionId: session.id,
      },
    });

    const response = await agent.resumeChatRun(runId);
    equal(response.status, "done");
    equal(response.status === "done" ? response.message : "", "Selesai setelah resume.");
    // Tidak ada eksekusi ganda: file tetap satu versi (tidak ditulis ulang).
    equal(await Deno.readTextFile(join(root, "a.txt")), "isi-baru\n");

    // Tool non-idempoten dilaporkan, bukan dijalankan ulang.
    const needsReview = response.status === "done" ? response.needsReview ?? [] : [];
    equal(needsReview.length, 1);
    equal(needsReview[0].toolName, "write_terminal");

    // Model menerima hasil KEDUA tool call (termasuk catatan needs_review).
    equal(stub.requests.length, 1);
    const toolMessages = stub.requests[0].messages.filter((message) => message.role === "tool");
    equal(toolMessages.length, 2);
    ok(String(toolMessages[0].content).includes("Wrote a.txt"));
    ok(String(toolMessages[1].content).includes("Perlu review manual"));
    // Percakapan lama ikut terbawa (system + user + assistant).
    equal(stub.requests[0].messages.filter((message) => message.role === "system").length, 1);

    // Run selesai: record + journal dibersihkan, tetapi langkah lama tetap bisa
    // diputar ulang dari arsip stream (UI yang menempel ulang).
    equal(await getChatRun(runId), null);
    equal(state.getRun(runId), undefined);
    const archived = runStream.getArchivedRunStream(runId);
    ok(archived, "stream run yang selesai harus diarsipkan");
    ok(archived!.steps.some((step) => step.id === "tool-call-write"));
  } finally {
    await stub.stop();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("bootstrap: running → resumable bila punya konfigurasi provider", async () => {
  const project = await createProject({
    id: crypto.randomUUID(),
    name: "Bootstrap",
    workspacePath: "",
  });
  const session = await createChatSession(project.id, "Bootstrap");
  const withConfig = crypto.randomUUID();
  await upsertChatRun({
    id: withConfig,
    projectId: project.id,
    sessionId: session.id,
    status: "running",
    pendingChanges: "[]",
    config: { providerId: "prov-1", mode: "build" },
  });
  const withoutConfig = crypto.randomUUID();
  await upsertChatRun({
    id: withoutConfig,
    projectId: project.id,
    sessionId: session.id,
    status: "running",
    pendingChanges: "[]",
  });

  await markResumableChatRuns();
  equal((await getChatRun(withConfig))?.status, "resumable");
  equal((await getChatRun(withoutConfig))?.status, "interrupted");
  equal((await db.listResumableChatRuns(project.id)).some((row) => row.id === withConfig), true);
  equal((await db.chatRunJournalSummary(withConfig)).count, 0);
});

Deno.test("journal: pruning membuang step run lama, step run resumable dipertahankan", async () => {
  const project = await createProject({
    id: crypto.randomUUID(),
    name: "Prune",
    workspacePath: "",
  });
  const session = await createChatSession(project.id, "Prune");
  const orphanRunId = crypto.randomUUID();
  await appendChatRunStep({ runId: orphanRunId, type: "step", payload: { id: "x" } });

  const keepRunId = crypto.randomUUID();
  await upsertChatRun({
    id: keepRunId,
    projectId: project.id,
    sessionId: session.id,
    status: "resumable",
    pendingChanges: "[]",
    config: { providerId: "prov-1" },
  });
  await appendChatRunStep({ runId: keepRunId, type: "step", payload: { id: "y" } });

  const raw = await db.getDb();
  raw.prepare("UPDATE chat_run_steps SET created_at = datetime('now','-72 hours')").run();
  await pruneChatRunSteps(24);

  equal((await listChatRunSteps(orphanRunId)).length, 0);
  equal((await listChatRunSteps(keepRunId)).length, 1);
});

Deno.test("route: POST …/chat/runs/:runId/resume dikenali modul chat-runs", () => {
  const resume = routes.matchChatRunRoute("/api/projects/p1/chat/runs/run-1/resume");
  equal(resume?.kind, "resume");
  equal(resume && "runId" in resume ? resume.runId : "", "run-1");
  equal(routes.matchChatRunRoute("/api/projects/p1/chat/runs/run-1/stream")?.kind, "stream");
});

Deno.test({
  name: "chat-run-resume: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    for (const run of [...state.runs.values()]) state.deleteRun(run.id);
    state.runs.clear();
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
