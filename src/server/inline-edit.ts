/**
 * NEXT-5 (LOCAL-C20B45) — Inline AI edit (`Cmd/Ctrl+K`).
 *
 * Satu panggilan `chat/completions` tanpa tool untuk mengganti rentang baris
 * pada buffer editor. Hasilnya **tidak** ditulis langsung ke disk: perubahan
 * masuk antrean `pendingChanges` milik run ephemeral, jadi Accept/Reject tetap
 * lewat API Review yang sudah ada (`POST /api/chat/change-all`). Tidak ada jalur
 * tulis kedua yang melewati Review.
 *
 * Modul murni + satu panggilan LLM supaya bisa diuji tanpa HTTP
 * (`test/inline-edit.test.ts`).
 */
import { getAppSetting, type LlmProviderRow } from "../db/db.ts";
import { readWorkspaceFile } from "../fs/workspace.ts";
import { complete, VARIANT_TEMPERATURE } from "./chat/llm.ts";
import { pendingChangesPayload } from "./chat/review.ts";
import { setRun } from "./chat/state.ts";
import type { ChatTurn, PendingChange, PendingHunk, Run, ToolCall } from "./chat/types.ts";
import { diffHunks } from "./diff.ts";

export const INLINE_EDIT_PROMPT_KEY = "inline_edit_prompt";

export const DEFAULT_INLINE_EDIT_PROMPT = [
  "Kamu asisten edit kode inline di dalam editor.",
  "Kamu menerima path file, rentang baris yang diganti, kode sekitarnya, dan instruksi user.",
  "Jawab HANYA dengan kode pengganti untuk baris itu: tanpa penjelasan, tanpa nomor baris,",
  "tanpa pagar kode. Pertahankan indentasi dan gaya kode sekitarnya.",
  "Bila tidak ada yang perlu diubah, jawab persis: NO_CHANGES.",
].join(" ");

/** Baris konteks di atas/bawah rentang yang diganti. */
const MAX_CONTEXT_LINES = 12;
const MAX_PROMPT_CHARS = 24_000;
const MAX_REPLY_TOKENS = 2_000;

export async function readInlineEditPrompt(): Promise<string> {
  const stored = (await getAppSetting(INLINE_EDIT_PROMPT_KEY))?.trim();
  return stored || DEFAULT_INLINE_EDIT_PROMPT;
}

export interface InlineEditPromptInput {
  path: string;
  content: string;
  startLine: number;
  endLine: number;
  instruction: string;
  /** Jawaban sebelumnya — dipakai saat user memberi instruksi lanjutan. */
  followUp?: { instruction: string; replacement: string };
}

function toLines(content: string): string[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Ganti baris `startLine..endLine` (1-based, inklusif) dengan `replacement`.
 * `\n` penutup file dipertahankan apa adanya supaya diff yang dihasilkan tidak
 * berisik.
 */
export function spliceLines(
  content: string,
  startLine: number,
  endLine: number,
  replacement: string,
): string {
  const trailingNewline = content.endsWith("\n");
  const lines = toLines(content);
  const total = lines.length;
  const from = Math.min(Math.max(Math.trunc(startLine) - 1, 0), total);
  const to = Math.min(Math.max(Math.trunc(endLine), from), total);
  const next = replacement.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  const replacementLines = next.length === 0 ? [] : next.split("\n");
  const merged = [...lines.slice(0, from), ...replacementLines, ...lines.slice(to)];
  if (merged.length === 0) return "";
  return `${merged.join("\n")}${trailingNewline ? "\n" : ""}`;
}

/** Baris bernomor untuk prompt; baris target ditandai `>`. */
function numberedContext(lines: string[], startLine: number, endLine: number): string {
  const from = Math.max(1, startLine - MAX_CONTEXT_LINES);
  const to = Math.min(lines.length, endLine + MAX_CONTEXT_LINES);
  const width = String(Math.max(to, 1)).length;
  const out: string[] = [];
  for (let line = from; line <= to; line++) {
    const marker = line >= startLine && line <= endLine ? ">" : " ";
    out.push(`${marker} ${String(line).padStart(width)}| ${lines[line - 1] ?? ""}`);
  }
  return out.join("\n");
}

/** System prompt + konteks file/rentang sebagai satu giliran user. */
export function buildInlineEditTurns(prompt: string, input: InlineEditPromptInput): ChatTurn[] {
  const lines = toLines(input.content);
  const selected = lines.slice(input.startLine - 1, input.endLine).join("\n");
  const context = numberedContext(lines, input.startLine, input.endLine);
  const range = `${input.startLine}-${input.endLine}`;
  const parts = [
    `File: ${input.path}`,
    `Baris diganti: ${range} (1-based, inklusif)`,
    `Konteks (tanda ">" = baris yang diganti):\n${context}`,
    `Kode yang diganti:\n${selected}`,
  ];
  if (input.followUp) {
    parts.push(
      [
        "Percobaan sebelumnya",
        `Instruksi: ${input.followUp.instruction}`,
        "Hasil sebelumnya:",
        input.followUp.replacement,
      ].join("\n"),
    );
  }
  parts.push(`Instruksi: ${input.instruction}`);
  return [
    { role: "system", content: prompt },
    { role: "user", content: parts.join("\n\n").slice(0, MAX_PROMPT_CHARS) },
  ];
}

/**
 * Bersihkan jawaban model menjadi kode pengganti siap pakai: ambil blok berpagar
 * bila ada, buang label pembuka, dan kembalikan `null` bila model menjawab
 * `NO_CHANGES` / kosong. Indentasi baris pertama **tidak** dipangkas.
 */
export function parseInlineEditResult(text: string): string | null {
  const label = /^(?:kode pengganti|pengganti|replacement code|replacement|code)\s*:\s*/i;
  let clean = String(text ?? "").replace(/\r\n/g, "\n");
  if (!clean.trim()) return null;
  const fenced = /```[a-zA-Z0-9+#-]*\n([\s\S]*?)```/.exec(clean);
  if (fenced) clean = fenced[1];
  clean = clean.replace(label, "");
  clean = clean.replace(/^\n+/, "").replace(/\s+$/, "");
  if (!clean) return null;
  if (/^NO_CHANGES$/i.test(clean.trim())) return null;
  return clean;
}

/**
 * Prefix `projectId` untuk run ephemeral: `pruneSupersededChatRuns` bekerja per
 * `project_id`, jadi run inline edit tidak boleh menghapus baris review milik
 * project yang sebenarnya.
 */
export function inlineEditProjectId(projectId: string): string {
  return `inline-edit:${projectId}`;
}

/** Run kosong (tanpa giliran model) yang menampung satu pending change. */
export function createInlineEditRun(input: {
  projectId: string;
  provider: LlmProviderRow;
  workspace: string | null;
}): Run {
  const id = crypto.randomUUID();
  return {
    id,
    provider: input.provider,
    workspace: input.workspace,
    sessionId: `inline-edit-${id}`,
    turns: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId: inlineEditProjectId(input.projectId),
    // `plan` supaya `scheduleSkillLearn` tidak menulis skill baru dari inline edit.
    mode: "plan",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
  };
}

/** Bedah `before` → `after` jadi hunk review (sumber diff sementara di editor). */
export function createInlineEditChange(input: {
  path: string;
  before: string;
  after: string;
  startLine: number;
  endLine: number;
}): PendingChange | null {
  const result = diffHunks(input.before, input.after);
  if (result.hunks.length === 0) return null;
  const args = {
    path: input.path,
    startLine: input.startLine,
    endLine: input.endLine,
  };
  const call: ToolCall = {
    id: crypto.randomUUID(),
    name: "edit_file",
    arguments: JSON.stringify(args),
  };
  return {
    call,
    path: input.path,
    action: "update",
    before: input.before,
    after: input.after,
    hunks: result.hunks,
    added: result.added,
    removed: result.removed,
    decisions: new Map(),
  };
}

export interface InlineEditSuccess {
  ok: true;
  runId: string;
  callId: string;
  path: string;
  startLine: number;
  endLine: number;
  replacement: string;
  added: number;
  removed: number;
  hunks: PendingHunk[];
  before: string;
  after: string;
}

export interface InlineEditFailure {
  ok: false;
  error: "no_workspace" | "file_not_found" | "no_changes" | "suggestion_failed";
  detail: string;
}

export type InlineEditResult = InlineEditSuccess | InlineEditFailure;

function noChanges(detail: string): InlineEditFailure {
  return { ok: false, error: "no_changes", detail };
}

/**
 * Minta satu edit inline. Bila berhasil, perubahan sudah masuk antrean review
 * run ephemeral (`runId`/`callId`) — pemanggil yang memutuskan Accept/Reject
 * lewat `decideAllChatChanges`.
 */
export async function suggestInlineEdit(input: {
  projectId: string;
  workspace: string | null;
  provider: LlmProviderRow;
  path: string;
  content?: string;
  startLine: number;
  endLine: number;
  instruction: string;
  followUp?: { instruction: string; replacement: string };
  variant?: keyof typeof VARIANT_TEMPERATURE;
}): Promise<InlineEditResult> {
  if (!input.workspace) {
    return {
      ok: false,
      error: "no_workspace",
      detail: "Project belum punya workspace.",
    };
  }

  let before = input.content;
  if (before === undefined) {
    try {
      const file = await readWorkspaceFile(input.workspace, input.path);
      if (file.binary) {
        return {
          ok: false,
          error: "file_not_found",
          detail: "File biner tidak bisa diedit AI.",
        };
      }
      before = file.content;
    } catch (error) {
      return {
        ok: false,
        error: "file_not_found",
        detail: (error as Error).message,
      };
    }
  }

  const startLine = Math.max(1, Math.trunc(input.startLine));
  const endLine = Math.max(startLine, Math.trunc(input.endLine));
  const prompt = await readInlineEditPrompt();
  const turns = buildInlineEditTurns(prompt, {
    path: input.path,
    content: before,
    startLine,
    endLine,
    instruction: input.instruction,
    followUp: input.followUp,
  });
  const temperature = VARIANT_TEMPERATURE[input.variant ?? "low"];

  let reply = "";
  try {
    const result = await complete(input.provider, turns, [], temperature, MAX_REPLY_TOKENS);
    reply = result.text;
  } catch (error) {
    return {
      ok: false,
      error: "suggestion_failed",
      detail: (error as Error).message,
    };
  }

  const replacement = parseInlineEditResult(reply);
  if (replacement === null) return noChanges("Model tidak mengubah apa pun.");
  const after = spliceLines(before, startLine, endLine, replacement);
  if (after === before) return noChanges("Tidak ada perubahan.");
  const change = createInlineEditChange({
    path: input.path,
    before,
    after,
    startLine,
    endLine,
  });
  if (!change) return noChanges("Tidak ada perubahan.");

  const run = createInlineEditRun({
    projectId: input.projectId,
    provider: input.provider,
    workspace: input.workspace,
  });
  run.pendingChanges.set(change.call.id, change);
  setRun(run);

  const payload = pendingChangesPayload(run)[0];
  return {
    ok: true,
    runId: run.id,
    callId: change.call.id,
    path: input.path,
    startLine,
    endLine,
    replacement,
    added: change.added,
    removed: change.removed,
    hunks: payload?.hunks ?? [],
    before,
    after,
  };
}
