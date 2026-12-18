/**
 * NEXT-2 (LOCAL-78B1CF): Project Settings → **Project rules & memory**.
 *
 * Modul mandiri (pola `routes/chat-sessions.ts`): mengembalikan `null` bila
 * path bukan milik modul ini, lalu dirangkai di `main.ts` sebelum router inti —
 * jadi `router.ts` tidak perlu diubah.
 *
 * - `GET    /api/projects/:id/project-context`
 *     → sakelar + daftar file aturan yang terdeteksi + semua memori project.
 * - `PUT    /api/projects/:id/project-context`  body `{ rulesEnabled?, memoryEnabled? }`
 *     → menyimpan sakelar, mengembalikan payload yang sama seperti GET.
 * - `POST   /api/projects/:id/project-memories` body `{ content }`
 *     → menambah memori (dedup isi identik, batas panjang/jumlah).
 * - `DELETE /api/projects/:id/project-memories/:memoryId`
 *     → menghapus satu memori.
 */
import {
  addProjectMemory,
  deleteProjectMemory,
  MAX_MEMORIES_PER_PROJECT,
  MAX_MEMORY_CHARS,
  writeProjectContextSettings,
} from "../../db/project-memories.ts";
import { getProject } from "../../db/db.ts";
import {
  loadProjectContext,
  MAX_INJECTED_MEMORIES,
  MAX_INJECTED_MEMORY_CHARS,
} from "../chat/project-context.ts";
import {
  MAX_RULE_FILE_CHARS,
  MAX_RULE_FILES,
  MAX_RULES_TOTAL_CHARS,
  PROJECT_RULE_CANDIDATES,
  PROJECT_RULES_DIR,
} from "../chat/project-rules.ts";
import { isAuthorized, json, readJson, record } from "../http.ts";

const CONTEXT_PATTERN = /^\/api\/projects\/([^/]+)\/project-context$/;
const MEMORIES_PATTERN = /^\/api\/projects\/([^/]+)\/project-memories$/;
const MEMORY_PATTERN = /^\/api\/projects\/([^/]+)\/project-memories\/([^/]+)$/;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type ProjectContextRoute =
  | { kind: "context"; projectId: string }
  | { kind: "memories"; projectId: string }
  | { kind: "memory"; projectId: string; memoryId: string };

export function matchProjectContextRoute(pathname: string): ProjectContextRoute | null {
  const context = CONTEXT_PATTERN.exec(pathname);
  if (context) return { kind: "context", projectId: safeDecode(context[1]) };
  const memories = MEMORIES_PATTERN.exec(pathname);
  if (memories) return { kind: "memories", projectId: safeDecode(memories[1]) };
  const memory = MEMORY_PATTERN.exec(pathname);
  if (memory) {
    return { kind: "memory", projectId: safeDecode(memory[1]), memoryId: safeDecode(memory[2]) };
  }
  return null;
}

function boolOrUndefined(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

async function contextPayload(projectId: string, workspace: string | null): Promise<Response> {
  const state = await loadProjectContext(projectId, workspace, "");
  return json({
    rulesEnabled: state.rulesEnabled,
    memoryEnabled: state.memoryEnabled,
    rules: {
      files: state.rules.files,
      truncated: state.rules.truncated,
      skipped: state.rules.skipped,
      chars: state.rules.text.length,
      candidates: PROJECT_RULE_CANDIDATES,
      directory: PROJECT_RULES_DIR,
    },
    memories: state.memories.map((row) => ({
      id: row.id,
      content: row.content,
      createdAt: row.created_at,
    })),
    limits: {
      maxRuleFileChars: MAX_RULE_FILE_CHARS,
      maxRulesTotalChars: MAX_RULES_TOTAL_CHARS,
      maxRuleFiles: MAX_RULE_FILES,
      maxMemoryChars: MAX_MEMORY_CHARS,
      maxMemoriesPerProject: MAX_MEMORIES_PER_PROJECT,
      maxInjectedMemories: MAX_INJECTED_MEMORIES,
      maxInjectedMemoryChars: MAX_INJECTED_MEMORY_CHARS,
    },
  });
}

async function handleContext(projectId: string, req: Request): Promise<Response> {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "PUT") return json({ error: "method_not_allowed" }, 405);
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);
  if (method === "GET") return await contextPayload(project.id, project.workspace_path);

  const body = (await readJson(req).catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "invalid_input", message: "Body harus berupa objek JSON." }, 400);
  }
  const rulesEnabled = boolOrUndefined(body.rulesEnabled);
  const memoryEnabled = boolOrUndefined(body.memoryEnabled);
  if (rulesEnabled === undefined && memoryEnabled === undefined) {
    return json({
      error: "invalid_input",
      message: "Isi minimal salah satu dari rulesEnabled atau memoryEnabled (boolean).",
    }, 400);
  }
  const saved = await writeProjectContextSettings(project.id, { rulesEnabled, memoryEnabled });
  await record("project.context_updated", { projectId: project.id, ...saved });
  return await contextPayload(project.id, project.workspace_path);
}

async function handleMemories(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);
  const body = (await readJson(req).catch(() => null)) as { content?: unknown } | null;
  if (typeof body?.content !== "string" || !body.content.trim()) {
    return json({ error: "invalid_input", message: "content (string) wajib diisi." }, 400);
  }
  if (body.content.length > MAX_MEMORY_CHARS * 4) {
    return json({
      error: "invalid_input",
      message: `Memori terlalu panjang (maks ${MAX_MEMORY_CHARS} karakter).`,
    }, 400);
  }
  try {
    const memory = await addProjectMemory(project.id, body.content);
    await record("project.memory_added", { projectId: project.id, memoryId: memory.id });
    return await contextPayload(project.id, project.workspace_path);
  } catch (error) {
    const message = (error as Error).message;
    const status = message.startsWith("Batas ") ? 409 : 400;
    return json({ error: "invalid_input", message }, status);
  }
}

async function handleMemoryDelete(projectId: string, memoryId: string): Promise<Response> {
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);
  const deleted = await deleteProjectMemory(project.id, memoryId);
  if (deleted) {
    await record("project.memory_deleted", { projectId: project.id, memoryId });
  }
  return await contextPayload(project.id, project.workspace_path);
}

export async function handleProjectContextRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const route = matchProjectContextRoute(url.pathname);
  if (!route) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  try {
    if (route.kind === "context") {
      return await handleContext(route.projectId, req);
    }
    if (route.kind === "memories") {
      return await handleMemories(route.projectId, req);
    }
    if (req.method.toUpperCase() !== "DELETE") {
      return json({ error: "method_not_allowed" }, 405);
    }
    return await handleMemoryDelete(route.projectId, route.memoryId);
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
