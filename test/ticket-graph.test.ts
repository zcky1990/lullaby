import { deepEqual, equal, ok } from "node:assert/strict";

/**
 * PROD-8 (LOCAL-8703B4) — graf dependensi + hierarki tiket.
 *
 * Yang diuji:
 * 1. validasi siklus dependensi (DFS) & self-dependency,
 * 2. urutan topologis (blocker selalu lebih dulu),
 * 3. kedalaman hierarki (parent_id) maks 3 level,
 * 4. payload tool call `create_ticket` (parentKey + dependsOn) benar-benar
 *    tersimpan sebagai kolom `parent_id` / `depends_on`,
 * 5. batch breakdown PRD ditolak utuh (rollback) bila satu item gagal.
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
db.closeDb();

const { closeDb, createLocalTicket, createLocalTicketsBatch, createProject, listLocalTickets } = db;
const {
  analyzeTicketGraph,
  findDependencyCycle,
  findTicketByRef,
  parseDependsOn,
  serializeDependsOn,
  ticketDepth,
  topologicalOrder,
  validateBreakdownBatch,
  validateDependencies,
  validateParentLink,
} = await import("../src/tickets/graph.ts");
const {
  breakdownTicketsFromDocument,
  EMPTY_BREAKDOWN_ERROR,
  parseBreakdownTickets,
  sanitizeBreakdownBatch,
  UNREADABLE_BREAKDOWN_ERROR,
} = await import("../src/tickets/breakdown.ts");
type LlmProviderRow = import("../src/db/db.ts").LlmProviderRow;
const { executeTool, TICKET_TOOL, toolsFor } = await import("../src/server/chat/tools.ts");
const { matchTicketGraphRoute } = await import("../src/server/routes/ticket-graph.ts");

type Node = {
  id: string;
  key: string;
  title?: string;
  status?: string | null;
  parentId?: string | null;
  dependsOn?: string[];
};

function node(id: string, extra: Partial<Node> = {}): Node {
  return { id, key: id.toUpperCase(), ...extra };
}

const project = await createProject({
  id: crypto.randomUUID(),
  name: "Ticket Graph Project",
});

Deno.test("depends_on di-parse/serialize sebagai JSON array yang tahan nilai rusak", () => {
  equal(serializeDependsOn(["b", "a", "b", " "]), JSON.stringify(["b", "a"]));
  deepEqual(parseDependsOn('["a","b"]'), ["a", "b"]);
  deepEqual(parseDependsOn("a, b"), ["a", "b"]);
  deepEqual(parseDependsOn(""), []);
  deepEqual(parseDependsOn("bukan json"), ["bukan json"]);
  deepEqual(parseDependsOn(["x", 1 as unknown as string]), ["x"]);
  deepEqual(parseDependsOn(null), []);
});

Deno.test("validasi siklus dependensi menolak A → B → A", () => {
  const nodes = [node("a", { dependsOn: ["b"] }), node("b", { dependsOn: ["c"] }), node("c")];
  // c bergantung pada a → membentuk siklus c → a → b → c
  const cyclic = validateDependencies(nodes, "c", ["a"]);
  equal(cyclic.ok, false);
  ok(!cyclic.ok && cyclic.error.includes("siklus"), "error harus menyebut siklus");

  // Versi acyclic tetap lolos
  equal(validateDependencies(nodes, "c", ["b"]).ok, false, "b → c sudah ada: siklus");
  equal(validateDependencies(nodes, "d", ["c"]).ok, true);
  // Tiket baru tidak boleh bergantung pada dirinya sendiri
  equal(validateDependencies(nodes, "d", ["d"]).ok, false);
  // Dependensi tiket baru tetap diperiksa terhadap graf lama
  const fresh = validateDependencies([node("a", { dependsOn: ["b"] }), node("b")], "b", ["a"]);
  equal(fresh.ok, false);
});

Deno.test("findDependencyCycle mengembalikan jalur siklus atau null", () => {
  equal(findDependencyCycle([node("a", { dependsOn: ["b"] }), node("b")]), null);
  const cycle = findDependencyCycle([
    node("a", { dependsOn: ["b"] }),
    node("b", { dependsOn: ["a"] }),
  ]);
  ok(cycle && cycle.length >= 2, "jalur siklus harus terisi");
  equal(cycle[0], cycle[cycle.length - 1]);
});

Deno.test("urutan topologis: blocker selalu lebih dulu", () => {
  const nodes = [
    node("deploy", { dependsOn: ["test", "docs"] }),
    node("test", { dependsOn: ["impl"] }),
    node("impl", { dependsOn: ["design"] }),
    node("docs", { dependsOn: ["design"] }),
    node("design"),
  ];
  const result = topologicalOrder(nodes);
  equal(result.cycle, null);
  deepEqual(result.missing, []);
  equal(result.order.length, nodes.length);

  const rank = (id: string) => result.order.indexOf(id);
  ok(rank("design") < rank("impl"));
  ok(rank("impl") < rank("test"));
  ok(rank("design") < rank("docs"));
  ok(rank("test") < rank("deploy"));
  ok(rank("docs") < rank("deploy"));

  // Graf siklik: urutan tidak lengkap + siklus dilaporkan
  const cyclic = topologicalOrder([
    node("a", { dependsOn: ["b"] }),
    node("b", { dependsOn: ["a"] }),
  ]);
  ok(cyclic.cycle, "siklus harus terdeteksi");
  equal(cyclic.order.length < 2, true);
});

Deno.test("kedalaman hierarki maksimum 3 level (epic → story → task)", () => {
  const nodes = [node("epic"), node("story", { parentId: "epic" })];
  equal(ticketDepth(nodes, "epic"), 1);
  equal(ticketDepth(nodes, "story"), 2);

  // Level 3 masih boleh
  equal(validateParentLink(nodes, "task", "story").ok, true);

  const withTask = [...nodes, node("task", { parentId: "story" })];
  equal(ticketDepth(withTask, "task"), 3);

  // Level 4 ditolak
  const tooDeep = validateParentLink(withTask, "subtask", "task");
  equal(tooDeep.ok, false);
  ok(!tooDeep.ok && tooDeep.error.includes("3 level"), "error harus menyebut batas level");

  // Parent tidak ada / diri sendiri / siklus parent
  equal(validateParentLink(withTask, "x", "hilang").ok, false);
  equal(validateParentLink(withTask, "story", "story").ok, false);
  equal(
    validateParentLink([node("a", { parentId: "b" }), node("b", { parentId: "a" })], "a", "b").ok,
    false,
  );

  // Turunan yang sudah ada tidak boleh ikut terdorong melewati batas
  const chain = [
    node("epic"),
    node("story", { parentId: "epic" }),
    node("task", { parentId: "story" }),
    node("other"),
    node("otherStory", { parentId: "other" }),
  ];
  equal(validateParentLink(chain, "story", "otherStory").ok, false);
});

Deno.test("analisis graf menandai tiket yang memblokir dan jalur kritis", () => {
  const nodes = [
    node("design", { status: "To Do" }),
    node("impl", { status: "To Do", dependsOn: ["design"] }),
    node("test", { status: "To Do", dependsOn: ["impl"] }),
    node("docs", { status: "Done", dependsOn: ["design"] }),
    node("solo", { status: "Backlog" }),
  ];
  const analysis = analyzeTicketGraph(nodes);
  equal(analysis.cycle, null);
  deepEqual(analysis.blockedBy["test"], ["impl"]);
  deepEqual(analysis.blocks["design"], ["impl", "docs"]);
  ok(analysis.blocking.includes("design"));
  ok(analysis.blocking.includes("impl"));
  // docs sudah Done → tidak dihitung memblokir
  equal(analysis.blocking.includes("docs"), false);
  deepEqual(analysis.criticalPath, ["design", "impl", "test"]);
  deepEqual(analysis.criticalEdges, [
    ["design", "impl"],
    ["impl", "test"],
  ]);
});

Deno.test("tool create_ticket membawa parentKey + dependsOn dan menyimpannya ke kolom", async () => {
  const tool = toolsFor(null, "build", false).find((item) => item.name === "create_ticket");
  ok(tool, "create_ticket harus tersedia di mode build");
  const properties = (tool!.parameters as { properties: Record<string, unknown> }).properties;
  ok(properties.parentKey, "parameter parentKey wajib ada");
  ok(properties.dependsOn, "parameter dependsOn wajib ada");
  equal(TICKET_TOOL.name, "create_ticket");

  const run = {
    id: crypto.randomUUID(),
    provider: {},
    workspace: null,
    sessionId: "",
    temperature: 0.2,
    turns: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId: project.id,
    mode: "build",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
  } as unknown as Parameters<typeof executeTool>[0];

  const call = (args: Record<string, unknown>) => ({
    id: crypto.randomUUID(),
    name: "create_ticket",
    arguments: JSON.stringify(args),
  });
  const rows = () => listLocalTickets(project.id);
  const keyOf = (id: string) => `LOCAL-${id.slice(0, 6).toUpperCase()}`;

  const epicResult = await executeTool(run, call({ title: "Epic: grafik dependensi" }));
  ok(epicResult.includes("Created local ticket LOCAL-"), epicResult);
  const epicRow = (await rows()).find((row) => row.title === "Epic: grafik dependensi")!;
  const epicKey = keyOf(epicRow.id);
  equal(parseDependsOn(epicRow.depends_on).length, 0);
  equal(epicRow.parent_id, null);
  ok(epicResult.includes("level 1"), epicResult);

  const storyResult = await executeTool(
    run,
    call({
      title: "Story: skema parent_id + depends_on",
      parentKey: epicKey,
      type: "Story",
      status: "To Do",
    }),
  );
  ok(storyResult.includes(`parent ${epicKey}`), storyResult);
  const storyRow = (await rows()).find((row) =>
    row.title === "Story: skema parent_id + depends_on"
  )!;
  equal(storyRow.parent_id, epicRow.id);
  const storyKey = keyOf(storyRow.id);

  // dependsOn menunjuk key tiket → tersimpan sebagai id
  const taskResult = await executeTool(
    run,
    call({ title: "Task: endpoint grafik", parentKey: storyKey, dependsOn: [storyKey] }),
  );
  ok(taskResult.includes(`dependsOn ${storyKey}`), taskResult);
  ok(taskResult.includes("level 3"), taskResult);
  const taskRow = (await rows()).find((row) => row.title === "Task: endpoint grafik")!;
  equal(taskRow.parent_id, storyRow.id);
  deepEqual(parseDependsOn(taskRow.depends_on), [storyRow.id]);
  const taskKey = keyOf(taskRow.id);

  // Level 4 ditolak sebelum menulis ke DB
  const tooDeep = await executeTool(
    run,
    call({ title: "Subtask: terlalu dalam", parentKey: taskKey }),
  );
  ok(tooDeep.startsWith("Error:"), tooDeep);
  equal((await rows()).some((row) => row.title === "Subtask: terlalu dalam"), false);

  // Rantai dependensi bertingkat (task → verifikasi) tetap boleh
  const verifyResult = await executeTool(
    run,
    call({ title: "Task: verifikasi", dependsOn: [taskKey] }),
  );
  ok(verifyResult.includes("Created local ticket"), verifyResult);
  const verifyRow = (await rows()).find((row) => row.title === "Task: verifikasi")!;
  deepEqual(parseDependsOn(verifyRow.depends_on), [taskRow.id]);

  // Tiket induk yang tidak ada → error, tidak ada baris baru
  const missingParent = await executeTool(
    run,
    call({ title: "Yatim", parentKey: "LOCAL-000000" }),
  );
  ok(missingParent.startsWith("Error:"), missingParent);
  equal((await rows()).some((row) => row.title === "Yatim"), false);

  equal(run.createdTickets.length, 4);
  equal(
    run.createdTickets.some((ticket) => ticket.key.startsWith("LOCAL-")),
    true,
  );
});

Deno.test("createLocalTicketsBatch: satu kegagalan me-rollback seluruh batch", async () => {
  const batchProject = await createProject({
    id: crypto.randomUUID(),
    name: "Batch Project",
  });
  const created = await createLocalTicketsBatch(batchProject.id, [
    { ref: "E1", title: "Epic", type: "Story" },
    { ref: "S1", title: "Story", parentRef: "E1", dependsOnRefs: [] },
    { ref: "T1", title: "Task", parentRef: "S1", dependsOnRefs: ["S1"] },
  ]);
  equal(created.length, 3);
  const byTitle = new Map(created.map((row) => [row.title, row]));
  equal(byTitle.get("Story")!.parent_id, byTitle.get("Epic")!.id);
  deepEqual(parseDependsOn(byTitle.get("Task")!.depends_on), [byTitle.get("Story")!.id]);

  let threw = false;
  try {
    await createLocalTicketsBatch(batchProject.id, [
      { ref: "X1", title: "Valid satu" },
      { ref: "X2", title: "Parent hilang", parentRef: "tidak-ada" },
    ]);
  } catch {
    threw = true;
  }
  equal(threw, true);
  const rows = await listLocalTickets(batchProject.id);
  equal(rows.some((row) => row.title === "Valid satu"), false, "batch harus di-rollback total");
  equal(rows.length, 3);
});

Deno.test("breakdown PRD: JSON kotor di-parse lalu batch divalidasi", () => {
  const text = "Berikut hasilnya:\n```json\n" +
    JSON.stringify({
      tickets: [
        { ref: "E1", title: "Epic grafik", type: "Story", priority: "High", status: "To Do" },
        { ref: "S1", title: "Story skema", parentRef: "E1", dependsOnRefs: [], type: "Task" },
        { ref: "T1", title: "Task tool", parentRef: "S1", dependsOnRefs: ["S1"] },
      ],
    }) + "\n```";
  const items = parseBreakdownTickets(text);
  equal(items.length, 3);
  equal(items[1].parentRef, "E1");
  deepEqual(items[2].dependsOnRefs, ["S1"]);
  equal(validateBreakdownBatch(items).ok, true);

  // Batch dengan siklus ditolak utuh
  equal(
    validateBreakdownBatch([
      { ref: "A", title: "A", dependsOnRefs: ["B"] },
      { ref: "B", title: "B", dependsOnRefs: ["A"] },
    ]).ok,
    false,
  );
  // Parent di luar batch ditolak
  equal(validateBreakdownBatch([{ ref: "A", title: "A", parentRef: "Z" }]).ok, false);
  // Batch kosong ditolak
  equal(validateBreakdownBatch([]).ok, false);
});

Deno.test("findTicketByRef mencocokkan UUID, LOCAL-xxxxxx, dan key remote", () => {
  const nodes = [
    { id: "abcdef12-0000-0000-0000-000000000000", key: "LOCAL-ABCDEF", jiraKey: null },
    { id: "ffffffff-0000-0000-0000-000000000000", key: "ENG-42", jiraKey: "ENG-42" },
  ];
  equal(findTicketByRef(nodes, "LOCAL-abcdef")?.id, nodes[0].id);
  equal(findTicketByRef(nodes, nodes[0].id)?.id, nodes[0].id);
  equal(findTicketByRef(nodes, "eng-42")?.id, nodes[1].id);
  equal(findTicketByRef(nodes, "LOCAL-000000"), null);
  equal(findTicketByRef(nodes, ""), null);
});

Deno.test("route modul PROD-8: GET ticket-graph + POST ticket-breakdown", () => {
  deepEqual(matchTicketGraphRoute("/api/projects/p1/ticket-graph", "GET"), {
    kind: "graph",
    projectId: "p1",
  });
  deepEqual(matchTicketGraphRoute("/api/projects/p1/ticket-breakdown", "POST"), {
    kind: "breakdown",
    projectId: "p1",
  });
  equal(matchTicketGraphRoute("/api/projects/p1/ticket-graph", "POST"), null);
  equal(matchTicketGraphRoute("/api/projects/p1/tickets", "GET"), null);
});

Deno.test("tiket lokal baru menyimpan depends_on default '[]'", async () => {
  const ticket = await createLocalTicket(project.id, { title: "Polos" });
  deepEqual(parseDependsOn(ticket.depends_on), []);
  equal(ticket.parent_id, null);
});

/**
 * Regresi: "Model tidak mengembalikan daftar tiket JSON yang bisa dibaca."
 * Parser harus menerima bentuk JSON yang lazim dipakai model (bersarang,
 * terpotong, per baris, dibungkus prosa) tanpa membuang seluruh breakdown.
 */
Deno.test("breakdown PRD: parser toleran terhadap bentuk JSON yang tidak rapi", () => {
  // 1. Bentuk bersarang: epic → stories → tasks (parentRef diturunkan otomatis)
  const nested = JSON.stringify({
    epics: [{
      ref: "E1",
      title: "Epic checkout",
      type: "epic",
      stories: [
        {
          ref: "S1",
          title: "Story skema",
          tasks: [{ ref: "T1", title: "Task migrasi", status: "in_progress" }],
        },
      ],
    }],
    risks: [{ title: "Bukan tiket, harus diabaikan", description: "x" }],
  });
  const nestedItems = parseBreakdownTickets(nested);
  equal(nestedItems.length, 3);
  equal(nestedItems[0].parentRef, null);
  equal(nestedItems[0].type, "Story", "epic dinormalkan ke Story");
  equal(nestedItems[1].parentRef, "E1");
  equal(nestedItems[2].parentRef, "S1");
  equal(nestedItems[2].status, "In Progress", "status snake_case dikenali");
  ok(!nestedItems.some((item) => item.title.includes("Bukan tiket")));

  // 2. Output terpotong (`finish_reason: length`): tiket yang utuh tetap dipakai
  const truncated = '{"tickets":[{"ref":"E1","title":"Epic A","description":"isi"},' +
    '{"ref":"T1","title":"Task B","parentRef":"E1","description":"terpotong di teng';
  const truncatedItems = parseBreakdownTickets(truncated);
  equal(truncatedItems.length, 1);
  equal(truncatedItems[0].ref, "E1");

  // 3. JSON per baris (JSONL) tanpa pembungkus
  const jsonl = [
    '{"ref":"A1","title":"Tiket A","type":"Bug","priority":"urgent"}',
    '{"ref":"A2","title":"Tiket B","dependsOn":["A1"]}',
  ].join("\n");
  const jsonlItems = parseBreakdownTickets(jsonl);
  equal(jsonlItems.length, 2);
  equal(jsonlItems[0].type, "Bug");
  equal(jsonlItems[0].priority, "Urgent");
  deepEqual(jsonlItems[1].dependsOnRefs, ["A1"]);

  // 4. Prosa tanpa JSON → kosong (bukan crash), dan pagar markdown tetap dibuang
  equal(parseBreakdownTickets("Maaf, saya tidak bisa membantu.").length, 0);
  equal(parseBreakdownTickets("").length, 0);
  equal(
    parseBreakdownTickets('```json\n[{"title":"Sendirian"}]\n```').length,
    1,
  );
});

Deno.test("breakdown PRD: sanitize memperbaiki relasi rusak sebelum validasi", () => {
  const items = sanitizeBreakdownBatch([
    { ref: "E1", title: "Epic" },
    { ref: "S1", title: "Story", parentRef: "E1", dependsOnRefs: ["E1", "HILANG", "S1"] },
    // parentRef tak dikenal + ref duplikat
    { ref: "S1", title: "Story duplikat", parentRef: "TIDAK-ADA" },
    // rantai terlalu dalam (level 4) → ditempel ke kakek supaya jadi level 3
    { ref: "T1", title: "Task", parentRef: "S1" },
    { ref: "T2", title: "Task dalam", parentRef: "T1" },
    // siklus dependensi → edge yang membentuk siklus dibuang
    { ref: "D1", title: "Dep 1", dependsOnRefs: ["D2"] },
    { ref: "D2", title: "Dep 2", dependsOnRefs: ["D1"] },
    // siklus parent → dilepas
    { ref: "P1", title: "Parent 1", parentRef: "P2" },
    { ref: "P2", title: "Parent 2", parentRef: "P1" },
  ]);

  const byRef = new Map(items.map((item) => [item.ref, item]));
  equal(byRef.get("S1")?.title, "Story", "ref duplikat dibuat unik");
  ok(byRef.has("S1-2"), "ref duplikat diberi suffix");
  deepEqual(byRef.get("S1")?.dependsOnRefs, ["E1"], "dependensi asing/self dibuang");
  equal(byRef.get("S1-2")?.parentRef, null, "parent tak dikenal dilepas");
  equal(byRef.get("T2")?.parentRef, "S1", "rantai level 4 dinaikkan ke level 3");
  const depEdges = [...byRef.values()].filter((item) => String(item.ref ?? "").startsWith("D"));
  equal(
    depEdges.reduce((total, item) => total + (item.dependsOnRefs ?? []).length, 0),
    1,
    "satu edge siklus dibuang, sisanya tetap ada",
  );
  equal(byRef.get("P1")?.parentRef, null, "satu sisi siklus parent dilepas");
  equal(byRef.get("P2")?.parentRef, "P1", "relasi yang tersisa tetap sah");
  equal(validateBreakdownBatch(items).ok, true, "hasil sanitize lolos validasi ketat");
});

type StubResponse = { status?: number; body: unknown };

/**
 * Stub provider LLM. `port: 0` bisa gagal (`AddrInUse`) di sebagian mesin,
 * jadi port diacak lalu di-retry — pola yang sama dengan `test/integrations.test.ts`.
 */
function startStubLlm(
  handler: (body: Record<string, unknown>, call: number) => StubResponse,
): { port: Promise<number>; shutdown: () => Promise<void>; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    let resolvePort!: (bound: number) => void;
    const portPromise = new Promise<number>((resolve) => (resolvePort = resolve));
    try {
      const server = Deno.serve(
        { port, hostname: "127.0.0.1", onListen: ({ port: bound }) => resolvePort(bound) },
        async (req) => {
          const body = (await req.json()) as Record<string, unknown>;
          calls.push(body);
          const result = handler(body, calls.length);
          return new Response(JSON.stringify(result.body), {
            status: result.status ?? 200,
            headers: { "content-type": "application/json" },
          });
        },
      );
      return { port: portPromise, shutdown: () => server.shutdown(), calls };
    } catch (error) {
      lastError = error;
      if (!/Address already in use|AddrInUse/.test(String(error))) throw error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Tidak ada port lokal yang bebas untuk test.");
}

async function withStubLlm(
  handler: (body: Record<string, unknown>, call: number) => StubResponse,
  run: (baseUrl: string, calls: Record<string, unknown>[]) => Promise<void>,
): Promise<void> {
  const stub = startStubLlm(handler);
  try {
    await run(`http://127.0.0.1:${await stub.port}/v1`, stub.calls);
  } finally {
    await stub.shutdown();
  }
}

function stubProvider(baseUrl: string): LlmProviderRow {
  return {
    id: "stub-provider",
    name: "Stub",
    provider: "openai",
    base_url: baseUrl,
    api_key: "stub-key",
    model: "stub-model",
  } as unknown as LlmProviderRow;
}

function chatCompletion(content: string, finishReason = "stop") {
  return {
    choices: [{ finish_reason: finishReason, message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  };
}

/** Regresi utama: balasan pertama prosa → satu giliran perbaikan → tiket dibuat. */
Deno.test({
  name: "breakdown PRD: kirim ulang ke model saat balasan tidak bisa dibaca",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const stubProject = await createProject({ id: crypto.randomUUID(), name: "Breakdown Retry" });
    await withStubLlm(
      (_body, call) => ({
        body: call === 1
          ? chatCompletion("Berikut beberapa saran perbaikan untuk PRD Anda...")
          : chatCompletion(
            JSON.stringify({
              tickets: [
                { ref: "E1", title: "Epic checkout", type: "Story", priority: "High" },
                {
                  ref: "T1",
                  title: "Task migrasi",
                  parentRef: "E1",
                  dependsOnRefs: ["E1"],
                  status: "To Do",
                },
              ],
            }),
          ),
      }),
      async (baseUrl, calls) => {
        const result = await breakdownTicketsFromDocument({
          projectId: stubProject.id,
          provider: stubProvider(baseUrl),
          title: "PRD Checkout",
          content: "# PRD\n\nTujuan: mempercepat checkout.",
        });
        equal(result.ok, true, result.message);
        equal(result.tickets.length, 2);
        equal(calls.length, 2, "satu panggilan awal + satu giliran perbaikan");
        deepEqual(
          (calls[0].response_format as { type?: string })?.type,
          "json_object",
          "percobaan pertama minta mode JSON",
        );
        const messages = calls[1].messages as Array<{ role: string; content: string }>;
        ok(messages.some((turn) => turn.role === "assistant"), "balasan sebelumnya dikirim balik");
        ok(
          messages[messages.length - 1].content.includes('{"tickets":[...]}'),
          "instruksi perbaikan menyebut skema",
        );
      },
    );

    const rows = await listLocalTickets(stubProject.id);
    equal(rows.length, 2);
    const epic = rows.find((row) => row.title === "Epic checkout")!;
    const task = rows.find((row) => row.title === "Task migrasi")!;
    equal(task.parent_id, epic.id);
    deepEqual(parseDependsOn(task.depends_on), [epic.id]);
  },
});

/** Provider yang menolak `response_format` (HTTP 400) harus diulang tanpa field itu. */
Deno.test({
  name: "breakdown PRD: provider menolak response_format → ulangi tanpa jsonMode",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const stubProject = await createProject({ id: crypto.randomUUID(), name: "Breakdown NoJson" });
    await withStubLlm(
      (body) =>
        body.response_format
          ? { status: 400, body: { error: { message: "Unsupported parameter: response_format" } } }
          : {
            body: chatCompletion(
              '```json\n{"tickets":[{"ref":"E1","title":"Epic saja"}]}\n```',
            ),
          },
      async (baseUrl, calls) => {
        const result = await breakdownTicketsFromDocument({
          projectId: stubProject.id,
          provider: stubProvider(baseUrl),
          title: "PRD",
          content: "# PRD",
        });
        equal(result.ok, true, result.message);
        equal(result.tickets.length, 1);
        equal(calls.length, 2);
        ok(calls[0].response_format, "percobaan pertama pakai response_format");
        equal(calls[1].response_format, undefined, "percobaan kedua tanpa response_format");
      },
    );
  },
});

/** Balasan kosong / prosa terus-menerus → pesan error jelas, tanpa tiket setengah jadi. */
Deno.test({
  name: "breakdown PRD: gagal total tetap memberi alasan + cuplikan balasan",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const stubProject = await createProject({ id: crypto.randomUUID(), name: "Breakdown Gagal" });
    await withStubLlm(
      (_body, call) => ({ body: chatCompletion(call === 1 ? "" : "Maaf, bukan JSON.") }),
      async (baseUrl, calls) => {
        const empty = await breakdownTicketsFromDocument({
          projectId: stubProject.id,
          provider: stubProvider(baseUrl),
          title: "PRD",
          content: "# PRD",
        });
        equal(empty.ok, false);
        ok(empty.error?.includes(UNREADABLE_BREAKDOWN_ERROR), empty.error);
        ok(empty.error?.includes("Maaf, bukan JSON."), "cuplikan balasan disertakan");
        equal(calls.length, 2, "tetap dibatasi dua panggilan");
        equal((await listLocalTickets(stubProject.id)).length, 0);
      },
    );

    await withStubLlm(
      () => ({ body: chatCompletion("") }),
      async (baseUrl) => {
        const result = await breakdownTicketsFromDocument({
          projectId: stubProject.id,
          provider: stubProvider(baseUrl),
          title: "PRD",
          content: "# PRD",
        });
        equal(result.ok, false);
        ok(result.error?.includes(EMPTY_BREAKDOWN_ERROR), result.error);
      },
    );
  },
});

Deno.test({
  name: "ticket-graph: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
