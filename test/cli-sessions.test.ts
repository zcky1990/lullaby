import { equal, ok } from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { listCliSessions } from "../src/server/cli-sessions/query.ts";
import { resumeCliSession } from "../src/server/cli-sessions/resume.ts";
import { getCliSessionDetail, scanCliSessions } from "../src/server/cli-sessions/scan.ts";
import { decodeCursorMetaValue } from "../src/server/cli-sessions/cursor-store.ts";
import {
  normalizeFsPath,
  pathBelongsTo,
  pathFromCursorSlug,
} from "../src/server/cli-sessions/paths.ts";
import { extractUserQuery } from "../src/server/cli-sessions/text.ts";

const dataDir = await Deno.makeTempDir();
const chatsDir = await Deno.makeTempDir();
const projectsDir = await Deno.makeTempDir();
const antigravityCliDir = await Deno.makeTempDir();
const antigravityDir = await Deno.makeTempDir();
const workspaceA = await Deno.makeTempDir();
const workspaceB = await Deno.makeTempDir();

Deno.env.set("RND_APP_DATA_DIR", dataDir);
Deno.env.set("RND_CURSOR_CHATS_DIR", chatsDir);
Deno.env.set("RND_CURSOR_PROJECTS_DIR", projectsDir);
Deno.env.set("RND_ANTIGRAVITY_CLI_DIR", antigravityCliDir);
Deno.env.set("RND_ANTIGRAVITY_DIR", antigravityDir);

const db = await import("../src/db/db.ts");
db.closeDb();
const { createLlmProvider, createProject, listChatMessages, listChatSessions } = db;

function hexJson(value: unknown): string {
  return Array.from(new TextEncoder().encode(JSON.stringify(value)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function writeCursorCliSession(input: {
  id: string;
  cwd: string;
  title: string;
  user: string;
  assistant: string;
  subagent?: boolean;
}): Promise<void> {
  const hash = "testhash";
  const dir = join(chatsDir, hash, input.id);
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(
    join(dir, "meta.json"),
    JSON.stringify({
      schemaVersion: 1,
      createdAtMs: 1_700_000_000_000,
      updatedAtMs: 1_700_000_100_000,
      hasConversation: true,
      cwd: input.cwd,
      isSubagent: input.subagent ?? false,
    }),
  );
  const store = new DatabaseSync(join(dir, "store.db"));
  store.exec("CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB);");
  store.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);");
  store.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run(
    "0",
    hexJson({
      agentId: input.id,
      name: input.title,
      createdAt: 1_700_000_000_000,
      latestRootBlobId: "aa".repeat(32),
    }),
  );
  store.prepare("INSERT INTO blobs (id, data) VALUES (?, ?)").run(
    "userblob",
    JSON.stringify({
      role: "user",
      content:
        `<user_info>\nWorkspace Path: ${input.cwd}\n</user_info>\n<user_query>\n${input.user}\n</user_query>`,
    }),
  );
  store.prepare("INSERT INTO blobs (id, data) VALUES (?, ?)").run(
    "asstblob",
    JSON.stringify({ role: "assistant", content: input.assistant }),
  );
  store.close();
}

async function writeIdeTranscript(id: string, cwd: string, query: string): Promise<void> {
  const dir = join(projectsDir, "demo", "agent-transcripts", id);
  await Deno.mkdir(dir, { recursive: true });
  const line = JSON.stringify({
    role: "user",
    message: {
      content: [{
        type: "text",
        text:
          `<user_info>\nWorkspace Path: ${cwd}\n</user_info>\n<user_query>\n${query}\n</user_query>`,
      }],
    },
  });
  await Deno.writeTextFile(join(dir, `${id}.jsonl`), `${line}\n`);
}

function writeAntigravitySummary(id: string, cwd: string, title: string): void {
  const dbPath = join(antigravityCliDir, "conversation_summaries.db");
  const store = new DatabaseSync(dbPath);
  store.exec(`CREATE TABLE IF NOT EXISTS conversation_summaries (
    conversation_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT "",
    preview TEXT NOT NULL DEFAULT "",
    last_modified_time TEXT NOT NULL,
    workspace_uris TEXT NOT NULL,
    parent_conversation_id TEXT NOT NULL DEFAULT "",
    nesting_depth INTEGER NOT NULL DEFAULT 0,
    killed NUMERIC NOT NULL DEFAULT 0
  )`);
  store.prepare(
    "INSERT INTO conversation_summaries (conversation_id, title, preview, last_modified_time, workspace_uris) VALUES (?, ?, ?, ?, ?)",
  ).run(id, title, title, "2026-12-22T01:00:00.000Z", JSON.stringify([`file://${cwd}`]));
  store.close();
}

const cursorA = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const cursorB = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
const cursorSub = "cccccccc-3333-4333-8333-cccccccccccc";
const ideId = "dddddddd-4444-4444-8444-dddddddddddd";
const agyId = "eeeeeeee-5555-4555-8555-eeeeeeeeeeee";

await writeCursorCliSession({
  id: cursorA,
  cwd: workspaceA,
  title: "Perbaiki login",
  user: "Perbaiki login",
  assistant: "Siap, saya cek form login.",
});
await writeCursorCliSession({
  id: cursorB,
  cwd: workspaceB,
  title: "Tulis README",
  user: "Tulis README",
  assistant: "README sudah ada.",
});
await writeCursorCliSession({
  id: cursorSub,
  cwd: workspaceA,
  title: "Subagent",
  user: "abaikan",
  assistant: "abaikan",
  subagent: true,
});
await writeIdeTranscript(ideId, workspaceA, "Sesi dari Cursor IDE");
writeAntigravitySummary(agyId, workspaceA, "Rencana Antigravity");

const projectA = await createProject({
  id: crypto.randomUUID(),
  name: "Project A",
  workspacePath: workspaceA,
});
await createProject({
  id: crypto.randomUUID(),
  name: "Project B",
  workspacePath: workspaceB,
});
await createLlmProvider({
  id: crypto.randomUUID(),
  name: "Cursor CLI",
  provider: "cursor-cli",
  model: "auto",
  mode: "cli",
});

Deno.test("decode meta hex + ekstrak user_query", () => {
  const decoded = decodeCursorMetaValue(hexJson({ name: "Halo", createdAt: 1 }));
  equal(decoded?.name, "Halo");
  equal(extractUserQuery("<user_query>\nKerjakan tes\n</user_query>"), "Kerjakan tes");
  equal(
    extractUserQuery("<user_query>\n[t0u]\nfitur apa yang bisa ditambahkan\n</user_query>"),
    "fitur apa yang bisa ditambahkan",
  );
  equal(
    extractUserQuery(
      "<user_query>\nYou are in PLAN mode. Do NOT modify files.\n\nUser:\nbuat plan performa\n</user_query>",
    ),
    "buat plan performa",
  );
  equal(
    extractUserQuery(
      "<user_info>\nWorkspace Path: /tmp\n</user_info>\n<available_subagent_types>\nAvailable subagent_types and a quick description\n</available_subagent_types>",
    ),
    "",
  );
  ok(pathBelongsTo([workspaceA], join(workspaceA, "src")));
  ok(!pathBelongsTo([workspaceA], workspaceB));
  const slug = workspaceA.replace(/^\//, "").replaceAll("/", "-");
  equal(normalizeFsPath(pathFromCursorSlug(slug) ?? ""), normalizeFsPath(workspaceA));
});

Deno.test("scan melewati subagent dan menemukan Cursor + Antigravity", async () => {
  const sessions = await scanCliSessions();
  const ids = sessions.map((item) => item.id);
  ok(ids.includes(cursorA));
  ok(ids.includes(cursorB));
  ok(ids.includes(ideId));
  ok(ids.includes(agyId));
  ok(!ids.includes(cursorSub));
  const detail = await getCliSessionDetail("cursor", cursorA);
  equal(detail?.title, "Perbaiki login");
  equal(detail?.messages[0]?.content, "Perbaiki login");
  equal(detail?.messages[1]?.role, "assistant");
});

Deno.test("scope workspace/project/all menyaring sesi seperti Orca", async () => {
  const workspace = await listCliSessions({ scope: "workspace", projectId: projectA.id });
  equal(workspace.sessions.every((item) => item.workspacePath === workspaceA), true);
  ok(workspace.sessions.some((item) => item.id === cursorA));
  ok(!workspace.sessions.some((item) => item.id === cursorB));

  const project = await listCliSessions({ scope: "project", projectId: projectA.id });
  ok(project.sessions.some((item) => item.id === cursorA));
  ok(project.sessions.some((item) => item.id === agyId));
  ok(!project.sessions.some((item) => item.id === cursorB));

  const all = await listCliSessions({ scope: "all" });
  ok(all.sessions.some((item) => item.id === cursorA));
  ok(all.sessions.some((item) => item.id === cursorB));
});

Deno.test("resume mengimpor transkrip dan menautkan sesi CLI", async () => {
  const first = await resumeCliSession({ agent: "cursor", id: cursorA });
  equal(first.projectId, projectA.id);
  equal(first.nativeResume, true);
  equal(first.created, true);
  const messages = await listChatMessages(first.sessionId);
  equal(messages[0]?.content, "Perbaiki login");
  const linked = (await listChatSessions(projectA.id)).find((row) => row.id === first.sessionId);
  equal(linked?.cli_session_id, cursorA);

  const second = await resumeCliSession({ agent: "cursor", id: cursorA });
  equal(second.sessionId, first.sessionId);
  equal(second.created, false);
  equal((await listChatMessages(first.sessionId)).length, messages.length);
});
