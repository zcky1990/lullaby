import { equal, ok, throws } from "node:assert/strict";
import { join } from "node:path";
import {
  applyCliStreamEvent,
  buildCliArgv,
  completeCli,
  flattenTurnsToPrompt,
  isCliLlmProvider,
  listCliProviderModels,
  parseCliStreamLine,
  resolveCliCommand,
  runCliAgent,
  testCliProvider,
} from "../src/server/chat/cli-provider.ts";
import { complete, completeStream } from "../src/server/chat/llm.ts";
import type { LlmProviderRow } from "../src/db/db.ts";

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
db.closeDb();
const { createLlmProvider, getLlmProvider, updateLlmProvider } = db;
const { serializeLlm } = await import("../src/server/serializers.ts");
const { testIntegration } = await import("../src/integrations/index.ts");

async function writeStub(): Promise<string> {
  const path = join(dataDir, "cli-stub");
  const source = `#!/bin/sh
set -eu
if [ "\${1:-}" = "--version" ]; then
  echo "cli-stub 1.0.0"
  exit 0
fi
if [ "\${1:-}" = "status" ]; then
  echo "Logged in as stub"
  exit 0
fi
if [ "\${1:-}" = "models" ] || [ "\${1:-}" = "--list-models" ]; then
  echo "stub-model-a"
  echo "stub-model-b"
  exit 0
fi
resume=""
prev=""
prompt=""
for arg in "$@"; do
  if [ "$prev" = "--resume" ] || [ "$prev" = "--conversation" ]; then
    resume="$arg"
  fi
  prev="$arg"
  prompt="$arg"
done
if [ "$resume" = "missing-session" ]; then
  echo "session not found" >&2
  exit 2
fi
if [ "$prompt" = "SLEEP" ]; then
  exec sleep 20
fi
if [ "$prompt" = "WRITE" ]; then
  printf 'hello-from-cli\\n' > cli-stub-out.txt
fi
sid="sess-123"
if [ -n "$resume" ]; then
  sid="$resume"
fi
printf '%s\\n' "{\\"type\\":\\"system\\",\\"subtype\\":\\"init\\",\\"session_id\\":\\"$sid\\"}"
printf '%s\\n' "{\\"type\\":\\"stream\\",\\"delta\\":\\"Hello \\",\\"session_id\\":\\"$sid\\"}"
printf '%s\\n' "{\\"type\\":\\"assistant\\",\\"message\\":{\\"content\\":[{\\"type\\":\\"text\\",\\"text\\":\\"Hello CLI\\"}]},\\"session_id\\":\\"$sid\\"}"
printf '%s\\n' "{\\"type\\":\\"tool_call\\",\\"subtype\\":\\"completed\\",\\"name\\":\\"write_file\\",\\"summary\\":\\"wrote file\\"}"
printf '%s\\n' "{\\"type\\":\\"result\\",\\"subtype\\":\\"success\\",\\"result\\":\\"Hello CLI\\",\\"session_id\\":\\"$sid\\",\\"usage\\":{\\"input_tokens\\":3,\\"output_tokens\\":2}}"
`;
  await Deno.writeTextFile(path, source);
  await Deno.chmod(path, 0o755);
  return path;
}

const stubPath = await writeStub();

function providerRow(overrides: Partial<LlmProviderRow> = {}): LlmProviderRow {
  return {
    id: "cli-1",
    name: "Stub CLI",
    provider: "cursor-cli",
    model: "stub-model-a",
    base_url: null,
    api_key: "secret-cli-key",
    mode: "cli",
    config: JSON.stringify({ command: stubPath, timeoutSec: 30 }),
    created_at: "",
    updated_at: "",
    ...overrides,
  };
}

Deno.test("cli provider: argv Cursor plan vs build", () => {
  const plan = buildCliArgv({
    kind: "cursor-cli",
    model: "gpt-5",
    workspace: "/tmp/ws",
    mode: "plan",
    timeoutSec: 120,
    config: {},
  });
  ok(plan.includes("--mode"));
  ok(plan.includes("plan"));
  ok(plan.includes("--workspace"));
  ok(!plan.includes("--force"));
  ok(!plan.join(" ").includes("secret"));

  const build = buildCliArgv({
    kind: "cursor-cli",
    model: "gpt-5",
    workspace: "/tmp/ws",
    mode: "build",
    resumeId: "abc",
    timeoutSec: 120,
    config: { sandbox: "enabled", extraArgs: ["--verbose"] },
    endpoint: "https://example.test",
  });
  ok(build.includes("--force"));
  ok(build.includes("--sandbox"));
  ok(build.includes("enabled"));
  ok(build.includes("--resume"));
  ok(build.includes("abc"));
  ok(build.includes("--endpoint"));
  ok(build.includes("--verbose"));
});

Deno.test("cli provider: argv Antigravity plan vs build + effort", () => {
  const plan = buildCliArgv({
    kind: "antigravity-cli",
    model: "gemini",
    workspace: "/tmp/ws",
    mode: "plan",
    effort: "low",
    jsonMode: true,
    timeoutSec: 90,
    config: {},
  });
  ok(plan.includes("--mode"));
  ok(plan.includes("plan"));
  ok(plan.includes("--effort"));
  ok(plan.includes("low"));
  ok(plan.includes("--json-schema"));
  ok(plan.includes("--print-timeout"));

  const build = buildCliArgv({
    kind: "antigravity-cli",
    mode: "build",
    resumeId: "conv-9",
    timeoutSec: 90,
    config: { sandbox: "enabled" },
  });
  ok(build.includes("accept-edits"));
  ok(build.includes("--dangerously-skip-permissions"));
  ok(build.includes("--sandbox"));
  ok(build.includes("--conversation"));
  ok(build.includes("conv-9"));
});

Deno.test("cli provider: NDJSON parser + fallback teks", () => {
  const init = parseCliStreamLine('{"type":"system","session_id":"s1"}');
  equal(init?.sessionId, "s1");

  const delta = parseCliStreamLine('{"type":"stream","delta":"Hi"}');
  equal(delta?.delta, "Hi");

  const tool = parseCliStreamLine(
    '{"type":"tool_call","name":"read_file","summary":"read"}',
  );
  equal(tool?.tool?.name, "read_file");

  const usage = parseCliStreamLine(
    '{"type":"result","result":"Done","usage":{"input_tokens":4,"output_tokens":1}}',
  );
  equal(usage?.done, true);
  equal(usage?.usage?.inputTokens, 4);

  const plain = parseCliStreamLine("not-json");
  equal(plain?.text, "not-json\n");

  const state = { text: "", toolLog: [] as Array<{ name: string; summary: string }> };
  const deltas: string[] = [];
  applyCliStreamEvent(state, { delta: "A" }, (value) => deltas.push(value));
  applyCliStreamEvent(state, { text: "AB", done: true }, (value) => deltas.push(value));
  equal(state.text, "AB");
  equal(deltas.join(""), "AB");
});

Deno.test("cli provider: complete + stream + models + health via stub", async () => {
  const row = providerRow();
  const deltas: string[] = [];
  const streamed = await completeCli(row, [{ role: "user", content: "ping" }], {
    onDelta: (value) => deltas.push(value),
  });
  ok(streamed.text.includes("Hello"));
  ok(deltas.join("").includes("Hello"));

  const viaComplete = await complete(row, [{ role: "user", content: "ping" }], []);
  equal(viaComplete.toolCalls.length, 0);
  ok(viaComplete.text.includes("Hello"));

  const viaStream = await completeStream(row, [{ role: "user", content: "ping" }]);
  ok(viaStream.text.includes("Hello"));

  const models = await listCliProviderModels({
    provider: "cursor-cli",
    command: stubPath,
  });
  equal(models.models[0]?.id, "stub-model-a");

  const health = await testCliProvider({
    provider: "cursor-cli",
    command: stubPath,
    apiKey: "x",
  });
  equal(health.ok, true);

  const integration = await testIntegration({
    kind: "llm",
    mode: "cli",
    config: { provider: "cursor-cli", command: stubPath, apiKey: "x" },
  });
  equal(integration.ok, true);
});

Deno.test("cli provider: resume fallback + abort", async () => {
  const row = providerRow();
  const resumed = await runCliAgent({
    provider: row,
    prompt: "again",
    mode: "plan",
    resumeId: "missing-session",
  }).catch((error) => error as Error);
  ok(resumed instanceof Error);

  const fallback = await (
    await import("../src/server/chat/cli-provider.ts")
  ).runCliAgentWithResumeFallback({
    provider: row,
    prompt: "again",
    mode: "plan",
    resumeId: "missing-session",
  });
  ok(fallback.text.includes("Hello"));

  const controller = new AbortController();
  const pending = runCliAgent({
    provider: row,
    prompt: "SLEEP",
    mode: "plan",
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 50);
  const canceled = await pending;
  equal(canceled.canceled, true);
});

Deno.test("cli provider: HTTP openai path tetap menolak cursor SDK, CLI dikenali", () => {
  equal(isCliLlmProvider({ provider: "openai", mode: "api" }), false);
  equal(isCliLlmProvider({ provider: "cursor-cli", mode: "cli" }), true);
  throws(
    () =>
      complete(
        providerRow({ provider: "cursor", mode: "api", config: "{}" }),
        [{ role: "user", content: "x" }],
        [],
      ),
    /Cursor SDK/,
  );
  const resolved = resolveCliCommand("cursor-cli", { command: stubPath });
  equal(resolved.resolved, stubPath);
  ok(flattenTurnsToPrompt([{ role: "user", content: "hi" }], true).includes("JSON"));
});

Deno.test("db: llm CLI config tersimpan dan serialize; update tanpa config tidak menghapus", async () => {
  const created = await createLlmProvider({
    id: crypto.randomUUID(),
    name: "Cursor Local",
    provider: "cursor-cli",
    model: "auto",
    mode: "cli",
    config: { command: stubPath, timeoutSec: 90, allowEdits: true },
  });
  const read = await getLlmProvider(created.id);
  const config = JSON.parse(read?.config ?? "{}") as { command?: string; timeoutSec?: number };
  equal(config.command, stubPath);
  equal(config.timeoutSec, 90);

  const serialized = serializeLlm(read!);
  equal(serialized.mode, "cli");
  equal((serialized.config as { command?: string }).command, stubPath);
  equal(serialized.apiKey, "");

  await updateLlmProvider(created.id, {
    name: "Cursor Local",
    provider: "cursor-cli",
    model: "gpt-5",
    mode: "cli",
  });
  const after = JSON.parse((await getLlmProvider(created.id))?.config ?? "{}") as {
    command?: string;
  };
  equal(after.command, stubPath);

  const http = await createLlmProvider({
    id: crypto.randomUUID(),
    name: "HTTP",
    provider: "openai",
    model: "gpt-test",
    baseUrl: "http://127.0.0.1:9",
    apiKey: "secret",
    mode: "api",
  });
  equal(http.provider, "openai");
  equal(http.mode, "api");
});

Deno.test("cli workspace: Build stub menulis file dan snapshot melihat perubahan", async () => {
  const workspace = await Deno.makeTempDir({ dir: dataDir, prefix: "cli-ws-" });
  const git = async (args: string[]) => {
    const result = await new Deno.Command("git", {
      cwd: workspace,
      args,
      stdout: "piped",
      stderr: "piped",
    }).output();
    if (result.code !== 0) {
      throw new Error(new TextDecoder().decode(result.stderr));
    }
  };
  await git(["init"]);
  await git(["config", "user.email", "cli@example.test"]);
  await git(["config", "user.name", "CLI Test"]);
  await Deno.writeTextFile(join(workspace, "README.md"), "base\n");
  await git(["add", "README.md"]);
  await git(["commit", "-m", "init"]);

  const { snapshotCliWorkspace, collectCliWorkspaceChanges } = await import(
    "../src/server/chat/cli-workspace.ts"
  );
  const snapshot = await snapshotCliWorkspace(workspace);
  await runCliAgent({
    provider: providerRow(),
    prompt: "WRITE",
    workspace,
    mode: "build",
  });
  const changes = await collectCliWorkspaceChanges(workspace, snapshot);
  ok(
    changes.some((item) =>
      item.path === "cli-stub-out.txt" && item.after.includes("hello-from-cli")
    ),
  );
});
