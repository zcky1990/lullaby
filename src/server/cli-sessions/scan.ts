import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import {
  cliSessionRoots,
  dirExists,
  fileExists,
  fileUriToPath,
  isInsideRoot,
  isSafeSessionId,
  pathFromCursorSlug,
} from "./paths.ts";
import { readCursorStore, summarizeCursorMessages } from "./cursor-store.ts";
import {
  contentToText,
  extractUserQuery,
  previewFromText,
  titleFromText,
  toIso,
  workspaceFromUserInfo,
} from "./text.ts";
import type {
  CliSessionAgent,
  CliSessionDetail,
  CliSessionMessage,
  CliSessionStore,
  CliSessionSummary,
} from "./types.ts";

const MAX_SESSIONS = 500;
const MAX_JSONL_BYTES = 1_500_000;

interface CursorMetaFile {
  createdAtMs?: unknown;
  updatedAtMs?: unknown;
  cwd?: unknown;
  hasConversation?: unknown;
  isSubagent?: unknown;
}

async function readJsonFile(path: string): Promise<Record<string, unknown> | null> {
  try {
    const text = await Deno.readTextFile(path);
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

async function scanCursorCli(): Promise<CliSessionSummary[]> {
  const root = cliSessionRoots().cursorChats;
  if (!(await dirExists(root))) return [];
  const sessions: CliSessionSummary[] = [];
  for await (const hash of Deno.readDir(root)) {
    if (!hash.isDirectory || hash.name.startsWith(".")) continue;
    const hashDir = join(root, hash.name);
    if (!isInsideRoot(root, hashDir)) continue;
    for await (const entry of Deno.readDir(hashDir)) {
      if (!entry.isDirectory || !isSafeSessionId(entry.name)) continue;
      const sessionDir = join(hashDir, entry.name);
      if (!isInsideRoot(root, sessionDir)) continue;
      const meta = await readJsonFile(join(sessionDir, "meta.json")) as CursorMetaFile | null;
      if (!meta || meta.isSubagent === true || meta.hasConversation === false) continue;
      const store = await readCursorStore(sessionDir);
      if (store.messages.length === 0 && meta.hasConversation !== true) continue;
      const summary = summarizeCursorMessages(store.messages, store.meta.name);
      const cwd = typeof meta.cwd === "string" && meta.cwd.trim()
        ? meta.cwd.trim()
        : store.workspacePath;
      sessions.push({
        id: entry.name,
        agent: "cursor",
        store: "cursor-cli",
        title: summary.title,
        preview: summary.preview,
        workspacePath: cwd,
        updatedAt: toIso(meta.updatedAtMs) ?? toIso(store.meta.createdAtMs) ??
          new Date(0).toISOString(),
        createdAt: toIso(meta.createdAtMs) ?? toIso(store.meta.createdAtMs),
        resumeId: entry.name,
        canResume: true,
      });
      if (sessions.length >= MAX_SESSIONS) return sessions;
    }
  }
  return sessions;
}

function parseIdeLine(line: string): { role: "user" | "assistant"; raw: string } | null {
  try {
    const parsed = JSON.parse(line) as {
      role?: unknown;
      message?: { content?: unknown };
      content?: unknown;
    };
    const role = parsed.role === "user" || parsed.role === "assistant" ? parsed.role : null;
    if (!role) return null;
    const raw = contentToText(parsed.message?.content ?? parsed.content);
    return raw ? { role, raw } : null;
  } catch {
    return null;
  }
}

async function readIdeTranscript(path: string): Promise<{
  messages: CliSessionMessage[];
  workspacePath: string | null;
}> {
  const stat = await Deno.stat(path).catch(() => null);
  if (!stat?.isFile) return { messages: [], workspacePath: null };
  const bytes = await Deno.readFile(path);
  const text = new TextDecoder().decode(
    bytes.byteLength > MAX_JSONL_BYTES ? bytes.subarray(0, MAX_JSONL_BYTES) : bytes,
  );
  const messages: CliSessionMessage[] = [];
  let workspacePath: string | null = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const parsed = parseIdeLine(line);
    if (!parsed) continue;
    if (parsed.role === "user" && !workspacePath) {
      workspacePath = workspaceFromUserInfo(parsed.raw);
    }
    const content = parsed.role === "user" ? extractUserQuery(parsed.raw) : parsed.raw.trim();
    if (!content) continue;
    messages.push({ role: parsed.role, content });
    if (messages.length >= 200) break;
  }
  return { messages, workspacePath };
}

async function scanCursorIde(existing: Set<string>): Promise<CliSessionSummary[]> {
  const root = cliSessionRoots().cursorProjects;
  if (!(await dirExists(root))) return [];
  const sessions: CliSessionSummary[] = [];
  for await (const project of Deno.readDir(root)) {
    if (!project.isDirectory || project.name.startsWith(".")) continue;
    const transcripts = join(root, project.name, "agent-transcripts");
    if (!isInsideRoot(root, transcripts) || !(await dirExists(transcripts))) continue;
    for await (const entry of Deno.readDir(transcripts)) {
      if (!entry.isDirectory || !isSafeSessionId(entry.name) || existing.has(entry.name)) continue;
      const jsonl = join(transcripts, entry.name, `${entry.name}.jsonl`);
      if (!isInsideRoot(root, jsonl) || !(await fileExists(jsonl))) continue;
      const transcript = await readIdeTranscript(jsonl);
      if (transcript.messages.length === 0) continue;
      const firstUser = transcript.messages.find((item) => item.role === "user")?.content ?? "";
      const stat = await Deno.stat(jsonl);
      sessions.push({
        id: entry.name,
        agent: "cursor",
        store: "cursor-ide",
        title: titleFromText(firstUser, entry.name),
        preview: previewFromText(firstUser),
        workspacePath: transcript.workspacePath ?? pathFromCursorSlug(project.name),
        updatedAt: stat.mtime?.toISOString() ?? new Date(0).toISOString(),
        createdAt: stat.birthtime?.toISOString() ?? null,
        resumeId: entry.name,
        canResume: true,
      });
      existing.add(entry.name);
      if (existing.size >= MAX_SESSIONS) return sessions;
    }
  }
  return sessions;
}

function parseWorkspaceUris(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string") {
          const path = fileUriToPath(item);
          if (path) return path;
        }
      }
    }
  } catch {
    const path = fileUriToPath(raw);
    if (path) return path;
  }
  return null;
}

function openReadonly(path: string): DatabaseSync | null {
  try {
    return new DatabaseSync(path, { readOnly: true });
  } catch {
    try {
      return new DatabaseSync(path);
    } catch {
      return null;
    }
  }
}

async function scanAntigravityStore(
  root: string,
  store: CliSessionStore,
): Promise<CliSessionSummary[]> {
  if (!(await dirExists(root))) return [];
  const sessions: CliSessionSummary[] = [];
  const dbPath = join(root, "conversation_summaries.db");
  if (isInsideRoot(root, dbPath) && await fileExists(dbPath)) {
    const db = openReadonly(dbPath);
    if (db) {
      try {
        const rows = db.prepare(
          "SELECT conversation_id, title, preview, last_modified_time, workspace_uris, " +
            "parent_conversation_id, nesting_depth, killed FROM conversation_summaries",
        ).all() as Array<Record<string, unknown>>;
        for (const row of rows) {
          const id = typeof row.conversation_id === "string" ? row.conversation_id : "";
          if (!isSafeSessionId(id)) continue;
          if (row.killed === 1 || row.killed === true) continue;
          const parent = typeof row.parent_conversation_id === "string"
            ? row.parent_conversation_id.trim()
            : "";
          const depth = typeof row.nesting_depth === "number" ? row.nesting_depth : 0;
          if (parent || depth > 0) continue;
          const title = typeof row.title === "string" && row.title.trim()
            ? row.title.trim()
            : (typeof row.preview === "string" ? titleFromText(row.preview, id) : id);
          sessions.push({
            id,
            agent: "antigravity",
            store,
            title,
            preview: typeof row.preview === "string" ? previewFromText(row.preview) : "",
            workspacePath: parseWorkspaceUris(row.workspace_uris),
            updatedAt: toIso(row.last_modified_time) ?? new Date(0).toISOString(),
            createdAt: null,
            resumeId: id,
            canResume: true,
          });
          if (sessions.length >= MAX_SESSIONS) return sessions;
        }
      } catch {
        // tabel/skema bisa berubah antar versi CLI
      } finally {
        db.close();
      }
    }
  }

  const conversations = join(root, "conversations");
  if (!(await dirExists(conversations))) return sessions;
  const known = new Set(sessions.map((item) => item.id));
  for await (const entry of Deno.readDir(conversations)) {
    const id = entry.name.replace(/\.(json|db|sqlite)$/i, "");
    if (!isSafeSessionId(id) || known.has(id)) continue;
    const path = join(conversations, entry.name);
    if (!isInsideRoot(root, path)) continue;
    const stat = await Deno.stat(path).catch(() => null);
    if (!stat) continue;
    sessions.push({
      id,
      agent: "antigravity",
      store,
      title: id,
      preview: "",
      workspacePath: null,
      updatedAt: stat.mtime?.toISOString() ?? new Date(0).toISOString(),
      createdAt: stat.birthtime?.toISOString() ?? null,
      resumeId: id,
      canResume: true,
    });
    known.add(id);
    if (sessions.length >= MAX_SESSIONS) break;
  }
  return sessions;
}

export async function scanCliSessions(): Promise<CliSessionSummary[]> {
  const cursorCli = await scanCursorCli();
  const ids = new Set(cursorCli.map((item) => item.id));
  const cursorIde = await scanCursorIde(ids);
  const antigravityCli = await scanAntigravityStore(
    cliSessionRoots().antigravityCli,
    "antigravity-cli",
  );
  const antigravity = await scanAntigravityStore(cliSessionRoots().antigravity, "antigravity");
  const seen = new Set<string>();
  const merged: CliSessionSummary[] = [];
  for (const item of [...cursorCli, ...cursorIde, ...antigravityCli, ...antigravity]) {
    const key = `${item.agent}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  merged.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return merged.slice(0, MAX_SESSIONS);
}

async function locateCursorCliDir(id: string): Promise<string | null> {
  const root = cliSessionRoots().cursorChats;
  if (!(await dirExists(root))) return null;
  for await (const hash of Deno.readDir(root)) {
    if (!hash.isDirectory) continue;
    const dir = join(root, hash.name, id);
    if (isInsideRoot(root, dir) && await dirExists(dir)) return dir;
  }
  return null;
}

async function locateCursorIdeFile(id: string): Promise<string | null> {
  const root = cliSessionRoots().cursorProjects;
  if (!(await dirExists(root))) return null;
  for await (const project of Deno.readDir(root)) {
    if (!project.isDirectory) continue;
    const jsonl = join(root, project.name, "agent-transcripts", id, `${id}.jsonl`);
    if (isInsideRoot(root, jsonl) && await fileExists(jsonl)) return jsonl;
  }
  return null;
}

export async function getCliSessionDetail(
  agent: CliSessionAgent,
  id: string,
): Promise<CliSessionDetail | null> {
  if (!isSafeSessionId(id)) return null;
  const all = await scanCliSessions();
  const summary = all.find((item) => item.agent === agent && item.id === id);
  if (!summary) return null;
  if (agent === "cursor" && summary.store === "cursor-cli") {
    const dir = await locateCursorCliDir(id);
    const store = dir ? await readCursorStore(dir) : { messages: [] as CliSessionMessage[] };
    return { ...summary, messages: store.messages };
  }
  if (agent === "cursor") {
    const jsonl = await locateCursorIdeFile(id);
    const transcript = jsonl
      ? await readIdeTranscript(jsonl)
      : { messages: [] as CliSessionMessage[] };
    return { ...summary, messages: transcript.messages };
  }
  const preview = summary.preview || summary.title;
  return {
    ...summary,
    messages: preview ? [{ role: "user", content: preview }] : [],
  };
}
