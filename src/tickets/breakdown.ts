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
 */
import { getAppSetting, listLocalTickets, type LlmProviderRow } from "../db/db.ts";
import { createLocalTicketsBatch } from "../db/db.ts";
import { complete, VARIANT_TEMPERATURE } from "../server/chat/llm.ts";
import type { ChatTurn } from "../server/chat/types.ts";
import { type BreakdownTicketInput, validateBreakdownBatch } from "./graph.ts";
import { ticketKeyOf } from "./status.ts";

export const BREAKDOWN_PROMPT_KEY = "breakdown_prompt";
export const MAX_BREAKDOWN_TICKETS = 30;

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
  "whole PRD, one epic per major outcome.";

export async function readBreakdownPrompt(): Promise<string> {
  const stored = (await getAppSetting(BREAKDOWN_PROMPT_KEY))?.trim();
  return stored || DEFAULT_BREAKDOWN_PROMPT;
}

const TYPES = ["Task", "Bug", "Story"] as const;
const PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const;
const STATUSES = ["Backlog", "To Do", "In Progress", "Test", "Done"] as const;

function pick<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  const wanted = String(value ?? "").trim().toLowerCase();
  return options.find((option) => option.toLowerCase() === wanted) ?? fallback;
}

/** Buang pagar markdown lalu ambil objek/array JSON pertama yang seimbang. */
export function extractJsonBlock(text: string): string | null {
  const cleaned = String(text ?? "").replace(/```(?:json)?/gi, "").trim();
  if (!cleaned) return null;
  const objectStart = cleaned.indexOf("{");
  const arrayStart = cleaned.indexOf("[");
  const start = [objectStart, arrayStart].filter((index) => index >= 0).sort((a, b) => a - b)[0];
  if (start === undefined) return null;
  const open = cleaned[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < cleaned.length; index++) {
    const char = cleaned[index];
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
    if (char === open) depth++;
    else if (char === close) {
      depth--;
      if (depth === 0) return cleaned.slice(start, index + 1);
    }
  }
  return null;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? "").trim()).filter(Boolean);
}

/** JSON hasil LLM → daftar tiket mentah (belum divalidasi graf). */
export function parseBreakdownTickets(text: string): BreakdownTicketInput[] {
  const block = extractJsonBlock(text);
  if (!block) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(block);
  } catch {
    return [];
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { tickets?: unknown })?.tickets)
    ? (parsed as { tickets: unknown[] }).tickets
    : Array.isArray((parsed as { items?: unknown })?.items)
    ? (parsed as { items: unknown[] }).items
    : [];

  const out: BreakdownTicketInput[] = [];
  for (const [index, raw] of rawList.entries()) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const title = String(item.title ?? item.summary ?? "").trim();
    if (!title) continue;
    const ref = String(item.ref ?? item.id ?? `T${index + 1}`).trim() || `T${index + 1}`;
    const parentRef = item.parentRef ?? item.parent ?? null;
    out.push({
      ref,
      title: title.slice(0, 200),
      description: typeof item.description === "string" ? item.description.slice(0, 20_000) : "",
      type: pick(TYPES, item.type, "Task"),
      priority: pick(PRIORITIES, item.priority, "Medium"),
      status: pick(STATUSES, item.status, "To Do"),
      parentRef: parentRef ? String(parentRef).trim() : null,
      dependsOnRefs: asStringList(item.dependsOnRefs ?? item.dependsOn),
    });
  }
  return out.slice(0, MAX_BREAKDOWN_TICKETS);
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
 * PRD → tiket (satu batch).
 *
 * Validasi dijalankan SEBELUM menulis ke DB; `createLocalTicketsBatch`
 * membungkus semua insert dalam satu transaksi sehingga kegagalan di tengah
 * jalan me-rollback seluruh batch (tidak ada tiket setengah jadi).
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
  const response = await complete(input.provider, turns, [], temperature, 4_096);
  const items = parseBreakdownTickets(response.text);
  if (items.length === 0) {
    return {
      ok: false,
      error: "Model tidak mengembalikan daftar tiket JSON yang bisa dibaca.",
      tickets: [],
      message: "(tidak ada tiket yang dibuat)",
    };
  }

  const validation = validateBreakdownBatch(items);
  if (!validation.ok) {
    return { ok: false, error: validation.error, tickets: [], message: validation.error };
  }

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
