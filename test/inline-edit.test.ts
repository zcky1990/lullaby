import { equal, ok } from "node:assert/strict";
import { join } from "node:path";
import type { LlmProviderRow } from "../src/db/db.ts";
import { decideAllChatChanges } from "../src/server/chat/review.ts";
import { getRun, setRun } from "../src/server/chat/state.ts";
import {
  buildInlineEditTurns,
  createInlineEditChange,
  createInlineEditRun,
  DEFAULT_INLINE_EDIT_PROMPT,
  inlineEditProjectId,
  parseInlineEditResult,
  spliceLines,
} from "../src/server/inline-edit.ts";

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const PROVIDER: LlmProviderRow = {
  id: "test",
  name: "test",
  provider: "openai",
  model: null,
  base_url: null,
  api_key: null,
  mode: "api",
  config: "{}",
  created_at: "",
  updated_at: "",
};

Deno.test("inline edit: spliceLines ganti baris", () => {
  const content = "a\nb\nc\nd\n";
  equal(spliceLines(content, 2, 3, "B\nC"), "a\nB\nC\nd\n");
  equal(spliceLines(content, 1, 1, "A"), "A\nb\nc\nd\n");
  equal(spliceLines("a\nb\nc", 2, 2, "x\ny"), "a\nx\ny\nc");
  // Rentang di luar jumlah baris dijepit, bukan error.
  equal(spliceLines("a\nb\n", 5, 9, "z"), "a\nb\nz\n");
  // Menghapus baris: replacement kosong.
  equal(spliceLines("a\nb\nc\n", 2, 2, ""), "a\nc\n");
});

Deno.test("inline edit: parseInlineEditResult", () => {
  equal(parseInlineEditResult("```ts\n  const a = 1;\n```"), "  const a = 1;");
  equal(parseInlineEditResult("const a = 1;\n"), "const a = 1;");
  equal(parseInlineEditResult("Kode pengganti:\nfoo()"), "foo()");
  equal(parseInlineEditResult("NO_CHANGES"), null);
  equal(parseInlineEditResult("   "), null);
  // Indentasi baris pertama tidak boleh dipangkas.
  equal(parseInlineEditResult("    indent()"), "    indent()");
});

Deno.test("inline edit: prompt + konteks", () => {
  const content = Array.from({ length: 30 }, (_, index) => `line${index + 1}`).join("\n");
  const turns = buildInlineEditTurns(DEFAULT_INLINE_EDIT_PROMPT, {
    path: "src/app.ts",
    content,
    startLine: 12,
    endLine: 13,
    instruction: "ganti jadi huruf besar",
  });
  equal(turns.length, 2);
  equal(turns[0].role, "system");
  equal(turns[1].role, "user");
  const prompt = turns[1].content;
  ok(prompt.includes("File: src/app.ts"));
  ok(prompt.includes("Baris diganti: 12-13"));
  ok(prompt.includes("> 12| line12"));
  ok(prompt.includes("Kode yang diganti:\nline12\nline13"));
  ok(prompt.includes("Instruksi: ganti jadi huruf besar"));
  // Konteks dibatasi ±12 baris di atas/bawah rentang.
  ok(!prompt.includes("line30"));
});

Deno.test("inline edit: follow-up", () => {
  const turns = buildInlineEditTurns(DEFAULT_INLINE_EDIT_PROMPT, {
    path: "a.ts",
    content: "satu\ndua\n",
    startLine: 1,
    endLine: 1,
    instruction: "tambah komentar",
    followUp: { instruction: "perbaiki", replacement: "SATU" },
  });
  ok(turns[1].content.includes("Percobaan sebelumnya"));
  ok(turns[1].content.includes("Instruksi: perbaiki"));
  ok(turns[1].content.includes("SATU"));
});

Deno.test("inline edit: run ephemeral", () => {
  const run = createInlineEditRun({
    projectId: "proj-1",
    provider: PROVIDER,
    workspace: "/tmp/ws",
  });
  equal(run.projectId, inlineEditProjectId("proj-1"));
  equal(run.mode, "plan");
  equal(run.pendingChanges.size, 0);
});

Deno.test("inline edit: accept lewat Review", async () => {
  const root = await Deno.makeTempDir();
  try {
    const before = "alpha\nbeta\ngamma\n";
    const after = "alpha\nBETA\ngamma\n";
    await Deno.writeTextFile(join(root, "note.txt"), before);

    const run = createInlineEditRun({
      projectId: "proj",
      provider: PROVIDER,
      workspace: root,
    });
    const change = createInlineEditChange({
      path: "note.txt",
      before,
      after,
      startLine: 2,
      endLine: 2,
    });
    if (!change) throw new Error("perubahan harus menghasilkan hunk");
    run.pendingChanges.set(change.call.id, change);
    setRun(run);

    const accepted = await decideAllChatChanges(run.id, true);
    equal(accepted.status, "done");
    equal(await Deno.readTextFile(join(root, "note.txt")), after);
    equal(getRun(run.id), undefined);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("inline edit: reject tidak menulis disk", async () => {
  const root = await Deno.makeTempDir();
  try {
    const before = "alpha\nbeta\ngamma\n";
    const after = "alpha\nBETA\ngamma\n";
    await Deno.writeTextFile(join(root, "note.txt"), before);

    const run = createInlineEditRun({
      projectId: "proj",
      provider: PROVIDER,
      workspace: root,
    });
    const change = createInlineEditChange({
      path: "note.txt",
      before,
      after,
      startLine: 2,
      endLine: 2,
    });
    if (!change) throw new Error("perubahan harus menghasilkan hunk");
    run.pendingChanges.set(change.call.id, change);
    setRun(run);

    const rejected = await decideAllChatChanges(run.id, false);
    equal(rejected.status, "done");
    equal(await Deno.readTextFile(join(root, "note.txt")), before);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("inline edit: tanpa hunk bila isi sama", () => {
  const change = createInlineEditChange({
    path: "a.ts",
    before: "x\n",
    after: "x\n",
    startLine: 1,
    endLine: 1,
  });
  equal(change, null);
});

Deno.test({
  name: "inline edit: bersihkan data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const { closeDb } = await import("../src/db/db.ts");
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
