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

const { closeDb, createLocalTicket, createLocalTicketsBatch, createProject, listLocalTickets } =
  db;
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
const { parseBreakdownTickets } = await import("../src/tickets/breakdown.ts");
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
