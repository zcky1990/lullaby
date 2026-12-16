import { equal } from "node:assert/strict";
import { deleteChatSessions } from "../src/db/chat-sessions-bulk.ts";

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
db.closeDb();

const {
  appendChatMessage,
  appendChatRunStep,
  closeDb,
  createChatSession,
  createProject,
  getChatRun,
  listChatMessages,
  listChatRunSteps,
  listChatSessions,
  upsertChatRun,
} = db;

Deno.test("bulk delete: hapus banyak sesi + pesan + run + journal", async () => {
  const project = await createProject({ id: crypto.randomUUID(), name: "Bulk Delete" });
  const other = await createProject({ id: crypto.randomUUID(), name: "Project Lain" });

  const keep = await createChatSession(project.id, "Sesi disimpan");
  const first = await createChatSession(project.id, "Sesi 1");
  const second = await createChatSession(project.id, "Sesi 2");
  const foreign = await createChatSession(other.id, "Sesi project lain");

  await appendChatMessage(first.id, "user", "halo");
  await appendChatMessage(second.id, "user", "hai");

  // Run `resumable` + journal: keduanya harus ikut hilang supaya tidak ada run
  // yatim yang membuka banner "Lanjutkan run" untuk sesi yang sudah dihapus.
  const runId = crypto.randomUUID();
  await upsertChatRun({
    id: runId,
    projectId: project.id,
    sessionId: first.id,
    status: "resumable",
    pendingChanges: "[]",
  });
  await appendChatRunStep({ runId, type: "step", payload: { kind: "thinking" } });
  await appendChatRunStep({
    runId,
    type: "tool_call",
    toolCallId: "call-1",
    payload: { tool: "write_file" },
  });

  const result = await deleteChatSessions(project.id, [first.id, second.id, foreign.id]);
  equal(result.deleted.length, 2);
  equal(result.deleted.includes(first.id), true);
  equal(result.deleted.includes(second.id), true);
  // id milik project lain diabaikan, bukan dihapus
  equal(result.deleted.includes(foreign.id), false);

  const left = await listChatSessions(project.id);
  equal(left.length, 1);
  equal(left[0].id, keep.id);
  equal((await listChatMessages(first.id)).length, 0);
  equal((await listChatMessages(second.id)).length, 0);
  equal(await getChatRun(runId), null);
  equal((await listChatRunSteps(runId)).length, 0);

  // project lain tidak tersentuh
  const otherSessions = await listChatSessions(other.id);
  equal(otherSessions.length, 1);
  equal(otherSessions[0].id, foreign.id);
});

Deno.test("bulk delete: id duplikat/kosong/tak dikenal tidak error", async () => {
  const project = await createProject({ id: crypto.randomUUID(), name: "Duplikat" });
  const session = await createChatSession(project.id, "Sesi");

  const result = await deleteChatSessions(project.id, [
    session.id,
    session.id,
    "",
    "   ",
    "sesi-tidak-ada",
  ]);
  equal(result.deleted.length, 1);
  equal(result.deleted[0], session.id);

  // Daftar kosong / semua sudah terhapus → tidak ada yang dihapus, tidak error.
  const empty = await deleteChatSessions(project.id, []);
  equal(empty.deleted.length, 0);
  const again = await deleteChatSessions(project.id, [session.id]);
  equal(again.deleted.length, 0);
});

Deno.test({
  name: "bulk delete: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
