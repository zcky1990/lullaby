/**
 * PROD-8 (LOCAL-8703B4) — PRD → breakdown epic/story/task + dependency.
 *
 * Satu panggilan LLM (non-streaming, tanpa tool) yang diminta mengembalikan
 * JSON; hasilnya divalidasi (`validateBreakdownBatch`: ref unik, parent ada,
 * kedalaman ≤ 3, tanpa siklus) lalu ditulis sebagai SATU batch transaksional
 * (`createLocalTicketsBatch` → rollback total bila satu baris gagal).
 *
 * Prompt bisa di-override dari Global Settings → Prompts
 * (`app_settings.breakdown_prompt`).
 *
 * Ketahanan terhadap jawaban model yang "tidak rapi" (sumber error
 * "Model tidak mengembalikan daftar tiket JSON yang bisa dibaca"):
 * 1. `response_format: json_object` untuk provider OpenAI-compatible (fallback
 *    sekali lagi tanpa field itu bila provider menolaknya);
 * 2. parser toleran: pagar markdown, prosa pembuka/penutup, JSON terpotong
 *    (`finish_reason: length`), JSON per baris, dan bentuk bersarang
 *    (`epics → stories → tasks` dihubungkan otomatis ke `parentRef`);
 * 3. satu giliran perbaikan ke model bila parse/validasi tetap gagal.
 */
import { getAppSetting, listLocalTickets, type LlmProviderRow } from "../db/db.ts";
import { createLocalTicketsBatch } from "../db/db.ts";
import { complete, type CompleteResult, VARIANT_TEMPERATURE } from "../server/chat/llm.ts";
import type { ChatTurn } from "../server/chat/types.ts";
import {
  type BreakdownTicketInput,
  validateBreakdownBatch,
  validateDependencies,
} from "./graph.ts";
import { ticketKeyOf } from "./status.ts";

export const BREAKDOWN_PROMPT_KEY = "breakdown_prompt";
export const MAX_BREAKDOWN_TICKETS = 30;
export const BREAKDOWN_MAX_TOKENS = 4_096;
/** Percobaan pertama + satu giliran perbaikan (hemat waktu, cukup untuk kasus umum). */
export const BREAKDOWN_MAX_ATTEMPTS = 2;

export const UNREADABLE_BREAKDOWN_ERROR =
  "Model tidak mengembalikan daftar tiket JSON yang bisa dibaca.";
export const EMPTY_BREAKDOWN_ERROR = "Model tidak mengembalikan jawaban apa pun.";

export const DEFAULT_BREAKDOWN_PROMPT =
  "You break a PRD into an implementation backlog with dependencies. Reply with ONLY minified " +
  "JSON, no prose, no markdown fence, in this shape: " +
  '{"tickets":[{"ref":"E1","title":"…","description":"…","type":"Story","priority":"High",' +
  '"status":"To Do","parentRef":null,"dependsOnRefs":[]}]}. ' +
  "Rules: (1) hierarchy max 3 levels — epic (level 1, type Story), story (level 2), task (level 3); " +
  "(2) parentRef must point to another ref in the same list; (3) dependsOnRefs lists the refs that " +
  "must be finished BEFORE this ticket (never point to itself, never form a cycle); " +
  "(4) type is Task|Bug|Story, priority is Low|Medium|High|Urgent, status is 'To Do' or 'Backlog'; " +
  "(5) each description holds context + acceptance criteria; (6) produce 3-20 tickets covering the " +
  "whole PRD, one epic per major outcome; (7) use ONE flat array — never nest stories/tasks " +
  "inside another ticket object, and never print anything after the closing brace.";

export async function readBreakdownPrompt(): Promise<string> {
  const stored = (await getAppSetting(BREAKDOWN_PROMPT_KEY))?.trim();
  return stored || DEFAULT_BREAKDOWN_PROMPT;
}

const TYPES = ["Task", "Bug", "Story"] as const;
const PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const;
const STATUSES = ["Backlog", "To Do", "In Progress", "Test", "Done"] as const;

/** Bandingkan longgar: `in_progress`, `In Progress`, `inprogress` dianggap sama. */
function normalizeToken(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z]/g, "");
}

export function pickLoose<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  const wanted = normalizeToken(value);
  if (!wanted) return fallback;
  return options.find((option) => normalizeToken(option) === wanted) ?? fallback;
}

/** `type` longgar: epic/feature → Story, defect → Bug, chore/sub-task → Task. */
function normalizeType(value: unknown): string {
  const wanted = normalizeToken(value);
  if (!wanted) return "Task";
  if (wanted.includes("bug") || wanted.includes("defect")) return "Bug";
  if (wanted.includes("story") || wanted.includes("epic") || wanted.includes("feature")) {
    return "Story";
  }
  if (wanted.includes("task") || wanted.includes("chore") || wanted.includes("sub")) return "Task";
  return pickLoose(TYPES, value, "Task");
}

function stripFences(text: string): string {
  return String(text ?? "").replace(/```(?:json|jsonc|json5)?/gi, "").trim();
}

/** Buang pagar markdown lalu ambil objek/array JSON pertama yang seimbang. */
export function extractJsonBlock(text: string): string | null {
  const cleaned = stripFences(text);
  if (!cleaned) return null;
  const starts = [cleaned.indexOf("{"), cleaned.indexOf("[")].filter((index) => index >= 0);
  if (starts.length === 0) return null;
  const start = Math.min(...starts);
  const balanced = scanBalancedJson(cleaned, start);
  if (balanced) return balanced;
  // Jawaban terpotong (`finish_reason: length`): tutup kontainer yang masih
  // terbuka pada batas nilai terakhir yang utuh supaya sisa tiket tetap terpakai.
  return repairTruncatedJson(cleaned.slice(start));
}

function scanBalancedJson(text: string, start: number): string | null {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{" || char === "[") {
      stack.push(char);
      continue;
    }
    if (char === "}" || char === "]") {
      const open = stack.pop();
      if (open === undefined) return null;
      if (stack.length === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

function repairTruncatedJson(text: string): string | null {
  const stack: string[] = [];
  let snapshot: string[] | null = null;
  let cut = -1;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{" || char === "[") {
      stack.push(char);
      continue;
    }
    if (char === "}" || char === "]") {
      stack.pop();
      cut = index + 1;
      snapshot = [...stack];
    }
  }
  if (cut < 0 || !snapshot) return null;
  const closers = snapshot
    .reverse()
    .map((open) => (open === "{" ? "}" : "]"))
    .join("");
  return `${text.slice(0, cut)}${closers}`;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? "").trim()).filter(Boolean);
}

/** JSON hasil LLM → daftar tiket mentah (belum divalidasi graf). */
export function parseBreakdownTickets(text: string): BreakdownTicketInput[] {
  const collected: BreakdownTicketInput[] = [];
  for (const parsed of parseJsonCandidates(text)) {
    const list = pickTicketArray(parsed);
    if (!list) continue;
    const candidates: BreakdownCandidate[] = [];
    collectCandidates(list, null, candidates, true, 0);
    for (const [index, candidate] of candidates.entries()) {
      const ticket = toTicketInput(candidate, index);
      if (ticket) collected.push(ticket);
    }
    if (collected.length) break;
  }
  return collected.slice(0, MAX_BREAKDOWN_TICKETS);
}

/* ------------------------------------------------------------------ *
 * Parser toleran: bentuk JSON apa pun yang masuk akal tetap dipakai
 * ------------------------------------------------------------------ */

const TITLE_KEYS = ["title", "summary", "name", "heading", "task"] as const;
const REF_KEYS = ["ref", "id", "key", "slug", "code"] as const;
const PARENT_KEYS = ["parentRef", "parent", "parent_ref", "parentId", "parent_id"] as const;
const DEPENDS_KEYS = [
  "dependsOnRefs",
  "dependsOn",
  "depends_on",
  "dependsOnRef",
  "dependencies",
  "blockedBy",
] as const;
const DESCRIPTION_KEYS = [
  "description",
  "details",
  "detail",
  "body",
  "context",
  "acceptanceCriteria",
] as const;

/** Key yang dipakai sebagai daftar tiket oleh model (bukan array acak lain). */
const LIST_KEYS = new Set([
  "tickets",
  "items",
  "issues",
  "ticketlist",
  "backlog",
  "tasks",
  "stories",
  "epics",
  "data",
  "result",
  "results",
  "breakdown",
]);

/** Anak yang bukan tiket (edge/label) — jangan ikut di-flatten. */
const SKIP_CHILD_KEYS = new Set([
  "dependsonrefs",
  "dependson",
  "depends_on",
  "dependsonref",
  "dependencies",
  "blockedby",
  "labels",
  "tags",
  "acceptancecriteria",
  "acceptance_criteria",
  "childrenrefs",
  "references",
]);

/** Objek di luar array hanya dianggap tiket bila punya field khas tiket. */
const STRICT_TICKET_KEYS = new Set([
  "ref",
  "type",
  "kind",
  "priority",
  "status",
  "description",
  "parentref",
  "parent_ref",
  "parent",
  "parentid",
  "dependsonrefs",
  "dependson",
  "depends_on",
  "acceptancecriteria",
  "children",
  "stories",
  "tasks",
  "subtasks",
]);

interface BreakdownCandidate {
  item: Record<string, unknown>;
  /** Ref induk hasil bentuk bersarang (`epics → stories → tasks`). */
  parentRef: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function firstString(source: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Ambil blok JSON utama, lalu (bila gagal) JSON per baris hasil model. */
function parseJsonCandidates(text: string): unknown[] {
  const out: unknown[] = [];
  const block = extractJsonBlock(text);
  if (block) {
    const parsed = tryParseJson(block) ??
      tryParseJson(block.replace(/,\s*([}\]])/g, "$1"));
    if (parsed !== undefined) out.push(parsed);
  }
  // JSONL: satu objek tiket per baris tanpa pembungkus — digabung jadi satu daftar.
  const jsonl: unknown[] = [];
  for (const line of stripFences(text).split(/\r?\n/)) {
    const trimmed = line.trim().replace(/,$/, "");
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) continue;
    const parsed = tryParseJson(trimmed) ?? tryParseJson(trimmed.replace(/,\s*([}\]])/g, "$1"));
    if (parsed !== undefined) jsonl.push(parsed);
  }
  if (jsonl.length) out.push(jsonl);
  return out;
}

/** Pilih array tiket: key yang lazim lebih dulu, lalu array terbesar yang masuk akal. */
function pickTicketArray(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (!isRecord(parsed)) return null;

  for (const [key, value] of Object.entries(parsed)) {
    if (!LIST_KEYS.has(key.toLowerCase())) continue;
    if (Array.isArray(value)) return value;
    if (isRecord(value)) {
      const nested = Object.values(value).find((entry) => Array.isArray(entry));
      if (Array.isArray(nested)) return nested;
      // Bentuk map: {"tickets": {"E1": {...}, "S1": {...}}}
      const entries = Object.values(value).filter(isRecord);
      if (entries.length) return entries;
    }
  }

  let best: unknown[] | null = null;
  const visit = (value: unknown, depth: number) => {
    if (depth > 4) return;
    if (Array.isArray(value)) {
      const hasTitles = value.some((entry) =>
        isRecord(entry) && Boolean(firstString(entry, TITLE_KEYS))
      );
      if (hasTitles && (!best || value.length > best.length)) best = value;
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    if (isRecord(value)) { for (const child of Object.values(value)) visit(child, depth + 1); }
  };
  visit(parsed, 0);
  return best;
}

/** Kumpulkan objek tiket, sekaligus menautkan anak bersarang ke induknya. */
function collectCandidates(
  value: unknown,
  parentRef: string | null,
  out: BreakdownCandidate[],
  insideArray: boolean,
  depth: number,
): void {
  if (depth > 8) return;
  if (Array.isArray(value)) {
    for (const entry of value) collectCandidates(entry, parentRef, out, true, depth + 1);
    return;
  }
  if (!isRecord(value)) return;

  const title = firstString(value, TITLE_KEYS);
  const looksLikeTicket = Boolean(title) &&
    (insideArray || Object.keys(value).some((key) => STRICT_TICKET_KEYS.has(key.toLowerCase())));

  let selfRef: string | null = parentRef;
  if (looksLikeTicket) {
    const ref = firstString(value, REF_KEYS) ?? `T${out.length + 1}`;
    out.push({ item: value, parentRef });
    selfRef = ref;
  }

  for (const [key, child] of Object.entries(value)) {
    if (!Array.isArray(child) && !isRecord(child)) continue;
    const lower = key.toLowerCase();
    if (SKIP_CHILD_KEYS.has(lower) || lower.includes("depend")) continue;
    collectCandidates(child, selfRef, out, false, depth + 1);
  }
}

function toTicketInput(candidate: BreakdownCandidate, index: number): BreakdownTicketInput | null {
  const item = candidate.item;
  const title = firstString(item, TITLE_KEYS);
  if (!title) return null;
  const ref = firstString(item, REF_KEYS) ?? `T${index + 1}`;
  const explicitParent = firstString(item, PARENT_KEYS) ?? candidate.parentRef;
  const parentRef = explicitParent && explicitParent !== ref ? explicitParent : null;
  const dependsRaw = DEPENDS_KEYS.map((key) => item[key]).find((value) => value !== undefined);
  return {
    ref,
    title: title.slice(0, 200),
    description: (firstString(item, DESCRIPTION_KEYS) ?? "").slice(0, 20_000),
    type: normalizeType(item.type ?? item.kind ?? item.issueType),
    priority: pickLoose(PRIORITIES, item.priority ?? item.severity, "Medium"),
    status: pickLoose(STATUSES, item.status ?? item.state, "To Do"),
    parentRef,
    dependsOnRefs: asStringList(dependsRaw).filter((dep) => dep !== ref),
  };
}

export interface BreakdownResult {
  ok: boolean;
  error?: string;
  tickets: Array<
    { id: string; key: string; title: string; parentId: string | null; dependsOn: string[] }
  >;
  message: string;
}

/**
 * Rapikan batch sebelum divalidasi: ref duplikat dibuat unik, `parentRef` yang
 * menunjuk ref tak dikenal / membentuk siklus / melewati 3 level diperbaiki,
 * dan edge `dependsOnRefs` yang tak dikenal atau membentuk siklus dibuang.
 *
 * Satu kesalahan kecil model tidak boleh membatalkan seluruh breakdown;
 * `validateBreakdownBatch` tetap menjadi penjaga terakhir sebelum DB ditulis.
 */
export function sanitizeBreakdownBatch(
  items: readonly BreakdownTicketInput[],
): BreakdownTicketInput[] {
  const unique: Array<BreakdownTicketInput & { ref: string }> = [];
  const used = new Set<string>();
  for (const [index, item] of items.entries()) {
    const base = String(item.ref ?? `T${index + 1}`).trim() || `T${index + 1}`;
    let ref = base;
    let suffix = 1;
    while (used.has(ref)) ref = `${base}-${++suffix}`;
    used.add(ref);
    unique.push({ ...item, ref, dependsOnRefs: [...(item.dependsOnRefs ?? [])] });
  }

  const byRef = new Map(unique.map((item) => [item.ref, item]));
  for (const item of unique) {
    const chain: string[] = [];
    let cursor = item.parentRef ?? null;
    let looped = false;
    while (cursor) {
      if (!byRef.has(cursor)) break;
      if (cursor === item.ref || chain.includes(cursor)) {
        looped = true;
        break;
      }
      chain.push(cursor);
      cursor = byRef.get(cursor)?.parentRef ?? null;
    }
    if (looped || (item.parentRef && chain.length === 0)) item.parentRef = null;
    // Terlalu dalam (level ≥ 4): tempelkan ke kakek supaya jadi level 3.
    else if (chain.length > 2) item.parentRef = chain[1];
  }

  const nodes = unique.map((item) => ({
    id: item.ref,
    key: item.ref,
    parentId: item.parentRef ?? null,
    dependsOn: [] as string[],
  }));
  const nodeByRef = new Map(nodes.map((node) => [node.id, node]));
  for (const item of unique) {
    const node = nodeByRef.get(item.ref);
    if (!node) continue;
    for (const dep of item.dependsOnRefs ?? []) {
      if (dep === item.ref || !nodeByRef.has(dep)) continue;
      const candidate = [...node.dependsOn, dep];
      if (!validateDependencies(nodes, item.ref, candidate).ok) continue;
      node.dependsOn = candidate;
    }
  }
  for (const item of unique) {
    item.dependsOnRefs = nodeByRef.get(item.ref)?.dependsOn ?? [];
  }
  return unique;
}

/**
 * PRD → tiket (satu batch).
 *
 * Validasi dijalankan SEBELUM menulis ke DB; `createLocalTicketsBatch`
 * membungkus semua insert dalam satu transaksi sehingga kegagalan di tengah
 * jalan me-rollback seluruh batch (tidak ada tiket setengah jadi).
 *
 * Jawaban model yang tidak terbaca diparse ulang dengan `parseBreakdownTickets`
 * + `sanitizeBreakdownBatch`; bila tetap gagal, satu giliran perbaikan dikirim
 * ke model (maks `BREAKDOWN_MAX_ATTEMPTS` panggilan LLM).
 */
export async function breakdownTicketsFromDocument(input: {
  projectId: string;
  provider: LlmProviderRow;
  title: string;
  content: string;
  variant?: keyof typeof VARIANT_TEMPERATURE;
}): Promise<BreakdownResult> {
  const systemPrompt = await readBreakdownPrompt();
  const turns: ChatTurn[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Document: ${input.title}\n\n${input.content.slice(0, 30_000)}` },
  ];
  const temperature = VARIANT_TEMPERATURE[input.variant ?? "medium"];

  let lastError = UNREADABLE_BREAKDOWN_ERROR;
  let lastSnippet = "";

  for (let attempt = 1; attempt <= BREAKDOWN_MAX_ATTEMPTS; attempt++) {
    const response = await completeBreakdownJson(input.provider, turns, temperature);
    const truncated = isTruncatedFinish(response.finishReason);
    const reply = response.text.trim();
    // Model reasoning kadang mengosongkan `content` dan menaruh JSON di
    // `reasoning`; dipakai sebagai penyelamat terakhir sebelum menyerah.
    const source = reply || (response.reasoning ?? "").trim();
    const items = sanitizeBreakdownBatch(parseBreakdownTickets(source));

    if (items.length > 0) {
      const validation = validateBreakdownBatch(items);
      if (validation.ok) {
        const created = await createLocalTicketsBatch(
          input.projectId,
          validation.tickets.map((ticket) => ({
            ref: ticket.ref,
            title: ticket.title,
            description: ticket.description ?? "",
            status: ticket.status,
            priority: ticket.priority ?? null,
            type: ticket.type,
            parentRef: ticket.parentRef,
            dependsOnRefs: ticket.dependsOnRefs,
          })),
        );
        return {
          ok: true,
          tickets: created.map((row) => ({
            id: row.id,
            key: ticketKeyOf(row),
            title: row.title,
            parentId: row.parent_id ?? null,
            dependsOn: parseDependsOnSafe(row.depends_on),
          })),
          message: `${created.length} tiket dibuat dari breakdown PRD.`,
        };
      }
      lastError = validation.error;
      lastSnippet = snippetOf(source);
    } else if (!source) {
      lastError = EMPTY_BREAKDOWN_ERROR;
      lastSnippet = "";
    } else {
      lastError = UNREADABLE_BREAKDOWN_ERROR;
      lastSnippet = snippetOf(source);
    }

    if (attempt === BREAKDOWN_MAX_ATTEMPTS) break;
    if (reply) turns.push({ role: "assistant", content: reply.slice(0, 6_000) });
    turns.push({
      role: "user",
      content: repairInstruction({ reason: lastError, truncated, empty: !reply }),
    });
  }

  const detail = lastSnippet ? ` (balasan model: "${lastSnippet}")` : "";
  return {
    ok: false,
    error: `${lastError}${detail}`,
    tickets: [],
    message: `${lastError}${detail}`,
  };
}

/** Satu panggilan LLM mode JSON; provider yang menolak `response_format` diulang. */
async function completeBreakdownJson(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  temperature: number | undefined,
): Promise<CompleteResult> {
  try {
    return await complete(provider, turns, [], temperature, BREAKDOWN_MAX_TOKENS, {
      jsonMode: true,
    });
  } catch (error) {
    if (!isJsonModeRejected(error)) throw error;
    return await complete(provider, turns, [], temperature, BREAKDOWN_MAX_TOKENS);
  }
}

function isJsonModeRejected(error: unknown): boolean {
  const message = String((error as Error)?.message ?? "");
  if (/response_format|json_object|json.?mode/i.test(message)) return true;
  return /LLM HTTP (400|404|415|422)\b/.test(message);
}

function isTruncatedFinish(reason: string | undefined): boolean {
  return /length|max_tokens|max_output/i.test(reason ?? "");
}

function snippetOf(text: string, limit = 120): string {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

function repairInstruction(input: {
  reason: string;
  truncated: boolean;
  empty: boolean;
}): string {
  return [
    input.empty
      ? "Your previous reply was empty."
      : `Your previous reply could not be used: ${input.reason}`,
    input.truncated
      ? "It was cut off by the output limit — use at most 12 tickets and keep each description " +
        "under 30 words."
      : "",
    'Reply again with ONLY the minified JSON object {"tickets":[...]} and nothing else: no prose, ' +
    "no markdown fence, no text after the closing brace.",
    "Use one flat array (never nest stories/tasks inside another ticket); every parentRef and " +
    "dependsOnRefs entry must be a ref that exists in that same array, and no ref may duplicate " +
    "another.",
  ]
    .filter(Boolean)
    .join(" ");
}

function parseDependsOnSafe(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** Ringkasan graf proyek untuk konteks prompt / tool chat. */
export async function projectTicketKeys(projectId: string): Promise<string[]> {
  const rows = await listLocalTickets(projectId);
  return rows.map((row) => ticketKeyOf(row));
}
