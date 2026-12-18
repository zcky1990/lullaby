/**
 * NEXT-2 (LOCAL-78B1CF): konteks project yang disuntikkan ke system prompt.
 *
 * Dua bagian, keduanya bisa dimatikan per project di Project Settings:
 * 1. **Project rules** — `AGENTS.md`, `CLAUDE.md`, `.lullaby/rules.md`,
 *    `.lullaby/rules/*.md` (lihat `project-rules.ts`; ada batas per file + total).
 * 2. **Project memory** — fakta/preferensi yang disimpan user di
 *    `project_memories` (lihat `db/project-memories.ts`), dipilih berdasarkan
 *    relevansi terhadap pesan terakhir + dibatasi jumlah dan karakter.
 *
 * `buildProjectContextPrompt()` tidak pernah melempar: kegagalan DB/berkas
 * berarti konteks tidak disuntikkan, chat tetap jalan.
 */
import {
  listProjectMemories,
  type ProjectMemoryRow,
  readProjectContextSettings,
} from "../../db/project-memories.ts";
import {
  loadProjectRules,
  type ProjectRules,
  type ProjectRulesOptions,
  projectRulesPrompt,
} from "./project-rules.ts";

export const MAX_INJECTED_MEMORIES = 12;
export const MAX_INJECTED_MEMORY_CHARS = 2_000;

const MIN_TOKEN_LENGTH = 4;
const STOPWORDS = new Set([
  "yang",
  "dan",
  "untuk",
  "dengan",
  "dari",
  "pada",
  "atau",
  "dalam",
  "adalah",
  "this",
  "that",
  "with",
  "from",
  "have",
  "will",
  "your",
  "please",
  "tolong",
]);

export interface InjectedMemory {
  id: string;
  content: string;
  created_at: string;
}

export interface ProjectContextState {
  rulesEnabled: boolean;
  memoryEnabled: boolean;
  rules: ProjectRules;
  /** Semua memori project (untuk UI). */
  memories: ProjectMemoryRow[];
  /** Memori yang benar-benar disuntikkan ke prompt (sudah dibatasi). */
  injected: InjectedMemory[];
  prompt: string;
}

export interface ProjectContextOptions {
  rules?: ProjectRulesOptions;
  maxMemories?: number;
  maxMemoryChars?: number;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

function tokenize(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < MIN_TOKEN_LENGTH) continue;
    if (STOPWORDS.has(raw)) continue;
    out.add(raw);
  }
  return [...out];
}

function relevanceScore(content: string, queryTokens: string[]): number {
  if (!queryTokens.length) return 0;
  const haystack = content.toLowerCase();
  let score = 0;
  for (const token of queryTokens) {
    if (haystack.includes(token)) score += 1;
  }
  return score;
}

/**
 * Pilih memori yang disuntikkan: skor relevansi terhadap pesan terakhir dulu,
 * lalu yang terbaru. Jumlah item dan total karakter dibatasi supaya context
 * window tetap efisien walau project punya ratusan memori.
 */
export function selectMemories(
  memories: ReadonlyArray<Pick<ProjectMemoryRow, "id" | "content" | "created_at">>,
  query: string,
  options: { maxItems?: number; maxChars?: number } = {},
): InjectedMemory[] {
  const maxItems = clampInt(options.maxItems, MAX_INJECTED_MEMORIES, 1, 200);
  const maxChars = clampInt(options.maxChars, MAX_INJECTED_MEMORY_CHARS, 200, 50_000);
  const queryTokens = tokenize(query ?? "");
  const ranked = memories.map((memory, index) => ({
    memory: { id: memory.id, content: memory.content, created_at: memory.created_at },
    score: relevanceScore(memory.content, queryTokens),
    index,
  }));
  ranked.sort((a, b) =>
    b.score - a.score ||
    b.memory.created_at.localeCompare(a.memory.created_at) ||
    a.index - b.index
  );

  const out: InjectedMemory[] = [];
  let used = 0;
  for (const item of ranked) {
    if (out.length >= maxItems) break;
    const remaining = maxChars - used;
    if (remaining <= 0) break;
    const content = item.memory.content.slice(0, remaining).trim();
    if (!content) continue;
    out.push({ ...item.memory, content });
    used += content.length;
  }
  return out;
}

export function projectMemoriesPrompt(memories: InjectedMemory[]): string {
  if (!memories.length) return "";
  const lines = memories
    .map((memory) => `- ${memory.content.replace(/\s*\n\s*/g, " ").trim()}`)
    .join("\n");
  return `\n\n## Project memory (saved facts & preferences for this project)\n` +
    `These notes were saved by the user and persist across chat sessions. Respect them unless ` +
    `the user says otherwise.\n${lines}`;
}

export async function loadProjectContext(
  projectId: string,
  workspace: string | null,
  query = "",
  options: ProjectContextOptions = {},
): Promise<ProjectContextState> {
  const settings = await readProjectContextSettings(projectId);
  const rules = settings.rulesEnabled
    ? await loadProjectRules(workspace, options.rules)
    : { files: [], text: "", truncated: false, skipped: [] };
  const memories = await listProjectMemories(projectId);
  const injected = settings.memoryEnabled
    ? selectMemories(memories, query, {
      maxItems: options.maxMemories,
      maxChars: options.maxMemoryChars,
    })
    : [];
  const prompt = `${projectRulesPrompt(rules)}${projectMemoriesPrompt(injected)}`;
  return {
    rulesEnabled: settings.rulesEnabled,
    memoryEnabled: settings.memoryEnabled,
    rules,
    memories,
    injected,
    prompt,
  };
}

/** Prompt siap tempel (string kosong bila tidak ada aturan/memori atau dimatikan). */
export async function buildProjectContextPrompt(
  projectId: string,
  workspace: string | null,
  query = "",
  options: ProjectContextOptions = {},
): Promise<string> {
  try {
    return (await loadProjectContext(projectId, workspace, query, options)).prompt;
  } catch {
    return "";
  }
}
