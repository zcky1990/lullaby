import { equal, ok } from "node:assert/strict";
import { join } from "node:path";
import type { LlmProviderRow } from "../src/db/db.ts";
import { APPROVAL_REQUIRED_TOOLS, needsToolPermission } from "../src/server/chat/approval.ts";
import { applyEditToContent, globToRegExp } from "../src/server/chat/file-tools.ts";
import {
  decideAllChatChanges,
  prepareWriteChange,
  recordAppliedWrite,
} from "../src/server/chat/review.ts";
import { setRun } from "../src/server/chat/state.ts";
import {
  applyWriteFile,
  CHAT_TOOL_CATALOG,
  executeTool,
  toolsFor,
  WRITE_TOOLS,
} from "../src/server/chat/tools.ts";
import type { Run, ToolCall } from "../src/server/chat/types.ts";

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

const NEW_TOOLS = [
  "find_files",
  "search_files",
  "edit_file",
  "delete_file",
  "git_status",
  "git_diff",
  "git_log",
];

const GIT_TOOLS = ["git_status", "git_diff", "git_log"];

const READ_ONLY_NEW_TOOLS = [
  "find_files",
  "search_files",
  "git_status",
  "git_diff",
  "git_log",
];

function makeRun(workspace: string | null): Run {
  return {
    id: crypto.randomUUID(),
    provider: PROVIDER,
    workspace,
    sessionId: "file-tools-test-session",
    turns: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId: "file-tools-test-project",
    mode: "build",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
    finishedAt: Date.now(),
  };
}

function toolCall(id: string, name: string, args: Record<string, unknown>): ToolCall {
  return { id, name, arguments: JSON.stringify(args) };
}

function denyBase() {
  return { disabledTools: [], autoApproveTools: [] } as const;
}

async function gitBin(cwd: string, args: string[]): Promise<number> {
  try {
    const result = await new Deno.Command("git", {
      cwd,
      args,
      stdout: "null",
      stderr: "null",
      env: {
        ...Deno.env.toObject(),
        GIT_AUTHOR_NAME: "Lullaby Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Lullaby Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).output();
    return result.code;
  } catch {
    return -1;
  }
}

Deno.test("agent file tools: terdaftar di katalog dengan approval yang benar", () => {
  const byName = new Map(CHAT_TOOL_CATALOG.map((entry) => [entry.name, entry]));
  for (const name of NEW_TOOLS) ok(byName.has(name), `${name} harus ada di CHAT_TOOL_CATALOG`);

  equal(byName.get("edit_file")?.requiresApproval, true);
  equal(byName.get("delete_file")?.requiresApproval, true);
  for (const name of READ_ONLY_NEW_TOOLS) {
    equal(byName.get(name)?.requiresApproval, false, `${name} read-only`);
  }
});

Deno.test("agent file tools: edit_file & delete_file lewat alur Review, bukan izin per-call", () => {
  equal(WRITE_TOOLS.has("write_file"), true);
  equal(WRITE_TOOLS.has("edit_file"), true);
  equal(WRITE_TOOLS.has("delete_file"), true);
  // Ada di katalog approval (badge UI) tapi tidak pernah memicu prompt.
  equal(APPROVAL_REQUIRED_TOOLS.has("edit_file"), true);
  equal(APPROVAL_REQUIRED_TOOLS.has("delete_file"), true);

  for (const name of ["edit_file", "delete_file", ...READ_ONLY_NEW_TOOLS]) {
    equal(needsToolPermission({ ...denyBase(), toolName: name }), false, name);
  }
});

Deno.test("agent file tools: Build dapat semua tool, Plan hanya git read-only", () => {
  const build = toolsFor("/tmp/lullaby-workspace", "build", false).map((tool) => tool.name);
  for (const name of NEW_TOOLS) ok(build.includes(name), `${name} harus ada di mode Build`);
  // tool file lama tetap ada (regresi)
  ok(build.includes("read_file"));
  ok(build.includes("write_file"));

  const plan = toolsFor("/tmp/lullaby-workspace", "plan", false).map((tool) => tool.name);
  for (const name of GIT_TOOLS) ok(plan.includes(name), `${name} harus ada di mode Plan`);
  equal(plan.includes("edit_file"), false);
  equal(plan.includes("delete_file"), false);
  equal(plan.includes("find_files"), false);
  equal(plan.includes("search_files"), false);

  // Tanpa workspace tidak ada tool file/git sama sekali.
  const withoutWorkspace = toolsFor(null, "build", false).map((tool) => tool.name);
  for (const name of NEW_TOOLS) equal(withoutWorkspace.includes(name), false, name);
});

Deno.test("find_files: glob sederhana mencocokkan path relatif", () => {
  ok(globToRegExp("*.ts").test("src/a.ts"));
  ok(globToRegExp("*.ts").test("a.ts"));
  equal(globToRegExp("*.ts").test("a.js"), false);

  ok(globToRegExp("src/**/*.ts").test("src/a/b/c.ts"));
  ok(globToRegExp("src/**/*.ts").test("src/c.ts"));
  equal(globToRegExp("src/*.ts").test("src/a/b.ts"), false);
  ok(globToRegExp("**/*.{ts,tsx}").test("web/src/App.tsx"));
  ok(globToRegExp("").test("any/file.txt"));
});

Deno.test("edit_file: gagal jelas saat old_string tidak ada / tidak unik", () => {
  const missing = applyEditToContent("alpha\nbeta\n", "gamma", "x");
  equal(missing.ok, false);
  if (!missing.ok) {
    ok(missing.error.includes("tidak ditemukan"), missing.error);
  }

  const ambiguous = applyEditToContent("a\na\n", "a", "b");
  equal(ambiguous.ok, false);
  if (!ambiguous.ok) {
    ok(ambiguous.error.includes("2x"), ambiguous.error);
    ok(ambiguous.error.includes("replace_all"), ambiguous.error);
  }

  const replaceAll = applyEditToContent("a\na\n", "a", "b", true);
  equal(replaceAll.ok, true);
  if (replaceAll.ok) {
    equal(replaceAll.content, "b\nb\n");
    equal(replaceAll.replacements, 2);
  }

  const single = applyEditToContent("alpha\nbeta\n", "beta", "gamma");
  equal(single.ok, true);
  if (single.ok) equal(single.content, "alpha\ngamma\n");

  equal(applyEditToContent("alpha\n", "", "x").ok, false);
});

Deno.test("find_files: daftar file dari indeks workspace + limit", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(root, "src", "deep"), { recursive: true });
    await Deno.writeTextFile(join(root, "src", "a.ts"), "const a = 1;\n");
    await Deno.writeTextFile(join(root, "src", "deep", "b.ts"), "const b = 2;\n");
    await Deno.writeTextFile(join(root, "README.md"), "# doc\n");

    const run = makeRun(root);
    const payload = JSON.parse(
      await executeTool(run, toolCall("1", "find_files", { glob: "**/*.ts" })),
    ) as { total: number; files: string[]; truncated: boolean };
    equal(payload.total, 2);
    ok(payload.files.includes("src/a.ts"));
    ok(payload.files.includes("src/deep/b.ts"));
    equal(payload.truncated, false);

    const limited = JSON.parse(
      await executeTool(run, toolCall("2", "find_files", { glob: "**/*", limit: 1 })),
    ) as { files: string[]; truncated: boolean };
    equal(limited.files.length, 1);
    equal(limited.truncated, true);

    const none = JSON.parse(
      await executeTool(run, toolCall("3", "find_files", { glob: "**/*.rs" })),
    ) as { total: number; files: string[] };
    equal(none.total, 0);
    equal(none.files.length, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("search_files: literal, regex, filter path, dan limit", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(root, "docs"), { recursive: true });
    await Deno.writeTextFile(join(root, "total.ts"), "const total = 1;\nconst TOTAL = 2;\n");
    await Deno.writeTextFile(join(root, "docs", "notes.md"), "total di docs\n");

    const run = makeRun(root);
    const literal = JSON.parse(
      await executeTool(run, toolCall("1", "search_files", { query: "total" })),
    ) as { total: number; matches: Array<{ path: string }> };
    equal(literal.total, 3);

    const regex = JSON.parse(
      await executeTool(
        run,
        toolCall("2", "search_files", {
          query: "TOTAL\\s*=",
          regex: true,
          caseSensitive: true,
        }),
      ),
    ) as { total: number; matches: Array<{ path: string; line: number }> };
    equal(regex.total, 1);
    equal(regex.matches[0].path, "total.ts");
    equal(regex.matches[0].line, 2);

    const scoped = JSON.parse(
      await executeTool(
        run,
        toolCall("3", "search_files", {
          query: "total",
          path: "docs",
        }),
      ),
    ) as { total: number; matches: Array<{ path: string }> };
    equal(scoped.total, 1);
    equal(scoped.matches[0].path, "docs/notes.md");

    const limited = JSON.parse(
      await executeTool(run, toolCall("4", "search_files", { query: "total", limit: 1 })),
    ) as { matches: unknown[]; truncated: boolean };
    equal(limited.matches.length, 1);
    equal(limited.truncated, true);

    const badRegex = await executeTool(
      run,
      toolCall("5", "search_files", {
        query: "([a-z",
        regex: true,
      }),
    );
    ok(badRegex.startsWith("Error:"), badRegex);
    ok(badRegex.includes("Regex tidak valid"), badRegex);

    const emptyQuery = await executeTool(run, toolCall("6", "search_files", { query: "   " }));
    ok(emptyQuery.startsWith("Error:"), emptyQuery);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("edit_file: gagal jelas lewat prepareWriteChange (tidak ada / ambigu)", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "dup.txt"), "x\nx\n");
    const run = makeRun(root);

    const missing = await prepareWriteChange(
      run,
      toolCall("1", "edit_file", { path: "dup.txt", old_string: "zzz", new_string: "y" }),
    );
    equal(missing.change, undefined);
    ok(missing.result.startsWith("Error:"), missing.result);
    ok(missing.result.includes("tidak ditemukan"), missing.result);

    const ambiguous = await prepareWriteChange(
      run,
      toolCall("2", "edit_file", { path: "dup.txt", old_string: "x", new_string: "y" }),
    );
    equal(ambiguous.change, undefined);
    ok(ambiguous.result.includes("2x"), ambiguous.result);
    ok(ambiguous.result.includes("replace_all"), ambiguous.result);

    const replaceAll = await prepareWriteChange(
      run,
      toolCall("3", "edit_file", {
        path: "dup.txt",
        old_string: "x",
        new_string: "y",
        replace_all: true,
      }),
    );
    if (!replaceAll.change) throw new Error(replaceAll.result || "no_change");
    equal(replaceAll.change.after, "y\ny\n");

    // Tidak ada perubahan isi → tidak ada hunk.
    const noop = await prepareWriteChange(
      run,
      toolCall("4", "edit_file", { path: "dup.txt", old_string: "x\nx", new_string: "x\nx" }),
    );
    equal(noop.change, undefined);
    equal(noop.result, "Tidak ada perubahan.");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("edit_file: hunk muncul di Review sebelum diterapkan, revert memulihkan isi", async () => {
  const root = await Deno.makeTempDir();
  try {
    const before = "alpha\nbeta\ngamma\n";
    await Deno.writeTextFile(join(root, "note.txt"), before);
    const run = makeRun(root);
    setRun(run);

    const call = toolCall("1", "edit_file", {
      path: "note.txt",
      old_string: "beta",
      new_string: "BETA",
    });
    const prepared = await prepareWriteChange(run, call);
    if (!prepared.change) throw new Error(prepared.result || "no_change");
    equal(prepared.change.action, "update");
    equal(prepared.change.after, "alpha\nBETA\ngamma\n");
    ok(prepared.change.hunks.length >= 1, "harus ada hunk untuk tab Review");
    // Belum ada yang ditulis ke disk saat review disiapkan.
    equal(await Deno.readTextFile(join(root, "note.txt")), before);

    run.pendingChanges.set(call.id, prepared.change);
    await applyWriteFile(root, call, prepared.change);
    await recordAppliedWrite(run, prepared.change, true);
    equal(await Deno.readTextFile(join(root, "note.txt")), "alpha\nBETA\ngamma\n");

    const response = await decideAllChatChanges(run.id, false);
    equal(response.status, "done");
    equal(await Deno.readTextFile(join(root, "note.txt")), before);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("edit_file: mode `before` baru menulis file setelah hunk diterima", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "note.txt"), "satu\ndua\n");
    const run = makeRun(root);
    setRun(run);

    const call = toolCall("1", "edit_file", {
      path: "note.txt",
      old_string: "dua",
      new_string: "DUA",
    });
    const prepared = await prepareWriteChange(run, call);
    if (!prepared.change) throw new Error(prepared.result || "no_change");
    run.pendingChanges.set(call.id, prepared.change);
    equal(await Deno.readTextFile(join(root, "note.txt")), "satu\ndua\n");

    const response = await decideAllChatChanges(run.id, true);
    equal(response.status, "done");
    equal(await Deno.readTextFile(join(root, "note.txt")), "satu\nDUA\n");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("delete_file: butuh file ada, muncul sebagai hunk, revert memulihkan file", async () => {
  const root = await Deno.makeTempDir();
  try {
    const before = "hapus saya\nbaris dua\n";
    await Deno.writeTextFile(join(root, "old.txt"), before);
    const run = makeRun(root);
    setRun(run);

    const missing = await prepareWriteChange(
      run,
      toolCall("1", "delete_file", { path: "tidak-ada.txt" }),
    );
    equal(missing.change, undefined);
    ok(missing.result.startsWith("Error:"), missing.result);
    ok(missing.result.includes("tidak ditemukan"), missing.result);

    const call = toolCall("2", "delete_file", { path: "old.txt" });
    const prepared = await prepareWriteChange(run, call);
    if (!prepared.change) throw new Error(prepared.result || "no_change");
    equal(prepared.change.action, "delete");
    equal(prepared.change.after, "");
    ok(prepared.change.hunks.length >= 1, "penghapusan harus muncul sebagai hunk");
    equal(await Deno.readTextFile(join(root, "old.txt")), before);

    run.pendingChanges.set(call.id, prepared.change);
    await applyWriteFile(root, call, prepared.change);
    await recordAppliedWrite(run, prepared.change, true);
    const gone = await Deno.stat(join(root, "old.txt")).then(() => false).catch(() => true);
    equal(gone, true, "file harus terhapus setelah diterapkan");

    const response = await decideAllChatChanges(run.id, false);
    equal(response.status, "done");
    equal(await Deno.readTextFile(join(root, "old.txt")), before);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("delete_file: mode `before` menghapus file hanya setelah hunk diterima", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "old.txt"), "isi\n");
    const run = makeRun(root);
    setRun(run);

    const call = toolCall("1", "delete_file", { path: "old.txt" });
    const prepared = await prepareWriteChange(run, call);
    if (!prepared.change) throw new Error(prepared.result || "no_change");
    run.pendingChanges.set(call.id, prepared.change);
    equal(await Deno.readTextFile(join(root, "old.txt")), "isi\n");

    const response = await decideAllChatChanges(run.id, true);
    equal(response.status, "done");
    const gone = await Deno.stat(join(root, "old.txt")).then(() => false).catch(() => true);
    equal(gone, true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("git tools: status/diff/log read-only di repo sementara", async () => {
  const root = await Deno.makeTempDir();
  const plain = await Deno.makeTempDir();
  try {
    const init = await gitBin(root, ["init", "-q"]);
    if (init !== 0) return; // git tidak tersedia di mesin ini → lewati

    await Deno.writeTextFile(join(root, "a.txt"), "satu\n");
    equal(await gitBin(root, ["add", "-A"]), 0);
    equal(await gitBin(root, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "awal"]), 0);
    await Deno.writeTextFile(join(root, "a.txt"), "satu\ndua\n");
    await Deno.writeTextFile(join(root, "baru.txt"), "baru\n");

    const run = makeRun(root);
    const status = JSON.parse(
      await executeTool(run, toolCall("1", "git_status", {})),
    ) as {
      branch: string;
      untracked: string[];
      unstaged: string[];
      clean: boolean;
    };
    ok(status.branch.length > 0, "branch harus terisi");
    equal(status.clean, false);
    ok(status.unstaged.some((line) => line.includes("a.txt")), "a.txt harus unstaged");
    ok(status.untracked.includes("baru.txt"));

    const diff = await executeTool(run, toolCall("2", "git_diff", { path: "a.txt" }));
    ok(diff.includes("+dua"), diff);
    ok(!diff.includes("baru.txt"), "diff dengan path hanya menyentuh file itu");

    const log = JSON.parse(
      await executeTool(run, toolCall("3", "git_log", { limit: 5 })),
    ) as { count: number; commits: Array<{ subject: string }> };
    equal(log.count, 1);
    equal(log.commits[0].subject, "awal");

    // Path di luar workspace ditolak sebelum menyentuh git.
    const escaped = await executeTool(run, toolCall("4", "git_diff", { path: "../etc/passwd" }));
    ok(escaped.startsWith("Error:"), escaped);

    // Read-only: tidak ada commit/index/working tree yang berubah karena tool.
    const logAfter = JSON.parse(
      await executeTool(run, toolCall("5", "git_log", {})),
    ) as { count: number };
    equal(logAfter.count, 1);
    const statusAfter = JSON.parse(
      await executeTool(run, toolCall("6", "git_status", {})),
    ) as { unstaged: string[]; untracked: string[] };
    equal(statusAfter.unstaged.length, status.unstaged.length);
    equal(statusAfter.untracked.length, status.untracked.length);

    // Workspace yang bukan repo git → pesan error yang bisa dibaca model.
    const notRepo = await executeTool(makeRun(plain), toolCall("7", "git_status", {}));
    ok(notRepo.startsWith("Error:"), notRepo);

    // Tanpa workspace → error, bukan crash.
    const noWorkspace = await executeTool(makeRun(null), toolCall("8", "git_log", {}));
    ok(noWorkspace.startsWith("Error:"), noWorkspace);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(plain, { recursive: true });
  }
});

Deno.test({
  name: "agent file tools: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const { closeDb } = await import("../src/db/db.ts");
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
