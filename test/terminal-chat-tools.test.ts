import { equal, ok } from "node:assert/strict";
import { APPROVAL_REQUIRED_TOOLS, needsToolPermission } from "../src/server/chat/approval.ts";
import {
  CHAT_TOOL_CATALOG,
  executeTool,
  toolsFor,
  WRITE_TOOLS,
} from "../src/server/chat/tools.ts";
import {
  closeAllTerminalSessions,
  createTerminalSession,
  pushTerminalOutput,
  setTerminalStatus,
} from "../src/server/terminal-sessions.ts";
import type { Run } from "../src/server/chat/types.ts";

const base = { disabledTools: [], autoApproveTools: [] } as const;
const WORKSPACE = "/tmp/terminal-tools-workspace";

Deno.test("terminal tools: terdaftar di katalog dengan approval yang benar", () => {
  const byName = new Map(CHAT_TOOL_CATALOG.map((entry) => [entry.name, entry]));
  equal(byName.get("list_terminals")?.requiresApproval, false);
  equal(byName.get("read_terminal")?.requiresApproval, false);
  equal(byName.get("write_terminal")?.requiresApproval, true);
});

Deno.test("terminal tools: write_terminal butuh izin, tapi bukan write-tool file", () => {
  equal(WRITE_TOOLS.has("write_terminal"), false, "tidak boleh masuk alur diff file");
  equal(APPROVAL_REQUIRED_TOOLS.has("write_terminal"), true);
  equal(needsToolPermission({ ...base, toolName: "write_terminal" }), true);
  equal(needsToolPermission({ ...base, toolName: "read_terminal" }), false);
  equal(needsToolPermission({ ...base, toolName: "list_terminals" }), false);
});

Deno.test("terminal tools: hanya di mode Build dan bila workspace tersedia", () => {
  const build = toolsFor(WORKSPACE, "build", false).map((tool) => tool.name);
  ok(build.includes("list_terminals"));
  ok(build.includes("read_terminal"));
  ok(build.includes("write_terminal"));
  // tool file lama tetap ada (regresi: sempat hilang dari daftar)
  ok(build.includes("read_file"));
  ok(build.includes("write_file"));

  const plan = toolsFor(WORKSPACE, "plan", false).map((tool) => tool.name);
  equal(plan.includes("write_terminal"), false);

  const withoutWorkspace = toolsFor(null, "build", false).map((tool) => tool.name);
  equal(withoutWorkspace.includes("read_terminal"), false);
});

function fakeRun(workspace: string | null): Run {
  return {
    id: "run-1",
    workspace,
    projectId: "project-1",
    sessionId: "session-1",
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
  } as unknown as Run;
}

Deno.test("terminal tools: agent bisa membaca sesi terminal yang sedang berjalan", async () => {
  closeAllTerminalSessions();
  const session = createTerminalSession({
    workspace: WORKSPACE,
    shell: "/bin/zsh",
    shellKind: "zsh",
    cols: 80,
    rows: 24,
  });
  setTerminalStatus(session, "ready");
  pushTerminalOutput(
    session,
    new TextEncoder().encode("\u001b[32m$ npm test\u001b[0m\n2 tests passed\n"),
  );

  const run = fakeRun(WORKSPACE);
  const listed = await executeTool(run, { id: "1", name: "list_terminals", arguments: "{}" });
  ok(listed.includes(session.id), "list_terminals harus menyebut id sesi");

  const read = await executeTool(run, {
    id: "2",
    name: "read_terminal",
    arguments: JSON.stringify({ tailLines: 2 }),
  });
  const payload = JSON.parse(read) as { output: string; session: string; offset: number };
  equal(payload.session, session.id);
  ok(payload.output.includes("2 tests passed"));
  ok(!payload.output.includes("\u001b["), "ANSI harus dibuang secara default");
  ok(payload.offset > 0);

  closeAllTerminalSessions();
});

Deno.test("terminal tools: tanpa sesi, agent diberi pesan yang jelas", async () => {
  closeAllTerminalSessions();
  const run = fakeRun(WORKSPACE);
  const read = await executeTool(run, {
    id: "3",
    name: "read_terminal",
    arguments: "{}",
  });
  ok(read.startsWith("Error:"), "harus berupa error yang bisa dibaca model");
  ok(read.includes("terminal"), "pesan menyebut cara membuka terminal");
});

Deno.test("terminal tools: write_terminal menolak sesi yang sudah exited", async () => {
  closeAllTerminalSessions();
  const session = createTerminalSession({
    workspace: WORKSPACE,
    shell: "/bin/zsh",
    shellKind: "zsh",
    cols: 80,
    rows: 24,
  });
  setTerminalStatus(session, "exited", { exitCode: 0 });

  const run = fakeRun(WORKSPACE);
  const result = await executeTool(run, {
    id: "4",
    name: "write_terminal",
    arguments: JSON.stringify({ session: session.id, input: "ls" }),
  });
  ok(result.startsWith("Error:"));
  closeAllTerminalSessions();
});

Deno.test("terminal tools: sesi milik workspace lain tidak bisa dibaca", async () => {
  closeAllTerminalSessions();
  const session = createTerminalSession({
    workspace: "/tmp/lain",
    shell: "/bin/zsh",
    shellKind: "zsh",
    cols: 80,
    rows: 24,
  });
  setTerminalStatus(session, "ready");

  const run = fakeRun(WORKSPACE);
  const result = await executeTool(run, {
    id: "5",
    name: "read_terminal",
    arguments: JSON.stringify({ session: session.id }),
  });
  ok(result.startsWith("Error:"));
  closeAllTerminalSessions();
});
