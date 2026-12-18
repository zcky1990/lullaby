/**
 * BG-6: journal langkah run chat + aturan idempotency untuk resume.
 *
 * Kenapa ada modul sendiri:
 * - Ring buffer `run-stream.ts` hanya di memory (400 langkah) → riwayat langkah
 *   hilang begitu proses mati. Journal menulis setiap frame langkah, setiap
 *   `turn` percakapan, dan setiap tool call (mulai → hasil) ke tabel
 *   `chat_run_steps` **sinkron dengan** frame yang di-publish `run-stream.ts`.
 * - Resume butuh aturan main yang eksplisit: tool mana yang boleh diulang,
 *   tool mana yang harus ditandai `needs_review`, dan bagaimana memastikan
 *   `write_file` tidak ditulis dua kali. Semua itu ada di sini (murni + bisa
 *   diuji tanpa LLM).
 *
 * Kunci idempotency: `UNIQUE (run_id, tool_call_id)` — satu tool call = satu
 * baris journal yang statusnya `tool_call` → `tool_result`. Saat resume, tool
 * call yang sudah punya `tool_result` **di-skip** (hasil lamanya dipakai ulang).
 */

import { appendChatRunStep, listChatRunSteps } from "../../db/db.ts";
import { readWorkspaceFile } from "../../fs/workspace.ts";
import { log } from "../../core/logger.ts";
import { safeParse } from "./llm.ts";
import type { ChatStepEvent, ChatTurn, Run, ToolCall } from "./types.ts";

/** Tool yang tidak boleh diulang otomatis setelah crash. */
export const NON_IDEMPOTENT_TOOLS = new Set([
  // `write_terminal` bisa berisi `git commit`, `npm install`, `rm -rf`, ...
  "write_terminal",
  // LOCAL-9E4116: perintah shell di isolate tidak boleh diulang otomatis.
  "run_terminal_command",
  "terminal",
  // Ticket & integrasi: menjalankan dua kali = tiket/issue duplikat.
  "create_ticket",
  "update_ticket",
  "delete_ticket",
  "sync_ticket",
  "transition_ticket",
  // Menu API & dokumen: mutasi langsung diterapkan (tanpa review).
  "create_api_request",
  "update_api_request",
  "create_document",
  "update_document",
  "sync_document",
  // Efek samping di luar kendali kita.
  "spawn_agent",
  "call_mcp_tool",
]);

/** Nama file yang ditulis tool tulis file (dasar cek hash saat resume). */
const WRITE_TOOL_NAMES = new Set(["write_file", "edit_file", "delete_file"]);

export interface ToolJournalEntry {
  toolCallId: string;
  toolName: string;
  call: ToolCall;
  state: "pending" | "result";
  result?: string;
  /** `write_file`: sha256 isi file sebelum & sesudah ditulis. */
  preHash?: string;
  postHash?: string;
}

export interface RunJournal {
  /** Frame langkah untuk mengisi ulang ring buffer (UI reattach). */
  steps: ChatStepEvent[];
  /** Percakapan yang sudah terjadi (`ChatTurn`). */
  turns: ChatTurn[];
  /** Tool call yang pernah dimulai, per `tool_call_id`. */
  tools: Map<string, ToolJournalEntry>;
  /** Tool yang sengaja tidak diulang saat resume. */
  needsReview: Array<{ toolCallId: string; toolName: string; reason: string }>;
}

/** Keputusan untuk satu tool call saat resume. */
export type ResumeDecision =
  | { kind: "execute" }
  | { kind: "skip"; result: string }
  | { kind: "needs_review"; reason: string };

export async function hashText(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Antrean tulis per run: urutan `seq` journal harus sama dengan urutan frame. */
const queues = new Map<string, Promise<void>>();

/** Child run (`spawn_agent`) sementara — journal-nya tidak bisa di-resume. */
function journalable(run: Run): boolean {
  return !run.parentRunId;
}

function enqueue(run: Run, task: () => Promise<void>): Promise<void> {
  if (!journalable(run)) return Promise.resolve();
  const previous = queues.get(run.id) ?? Promise.resolve();
  const next = previous.then(task, task).catch((error) => {
    log.warn("chat run journal skipped", { runId: run.id, error: String(error) });
  });
  queues.set(run.id, next);
  void next.then(() => {
    if (queues.get(run.id) === next) queues.delete(run.id);
  });
  return next;
}

/** Tunggu semua tulis journal yang menggantung (dipakai test / sebelum kill). */
export async function flushRunJournal(runId: string): Promise<void> {
  await (queues.get(runId) ?? Promise.resolve());
}

/** Tulis frame langkah ke journal — dipanggil dari `emitChatStep` (steps.ts). */
export function journalStep(run: Run, event: ChatStepEvent): void {
  enqueue(run, async () => {
    await appendChatRunStep({ runId: run.id, type: "step", payload: event });
  });
}

/** Tulis satu `ChatTurn` (system/user/assistant/tool) ke journal. */
export function journalTurn(run: Run, turn: ChatTurn): Promise<void> {
  return enqueue(run, async () => {
    await appendChatRunStep({ runId: run.id, type: "turn", payload: turn });
  });
}

/** Tandai tool call mulai dieksekusi (state `tool_call`, belum ada hasil). */
export function journalToolStart(
  run: Run,
  call: ToolCall,
  extra: { preHash?: string; postHash?: string } = {},
): Promise<void> {
  return enqueue(run, async () => {
    const hashes = run.toolHashes?.get(call.id) ?? {};
    await appendChatRunStep({
      runId: run.id,
      type: "tool_call",
      toolCallId: call.id,
      payload: {
        call,
        toolName: call.name,
        ...hashes,
        ...extra,
      },
    });
  });
}

/** Simpan hash isi file (sebelum/sesudah) untuk `write_file` sebelum ditulis. */
export function journalToolHashes(
  run: Run,
  call: ToolCall,
  hashes: { preHash?: string; postHash?: string },
): Promise<void> {
  const current = run.toolHashes?.get(call.id) ?? {};
  run.toolHashes?.set(call.id, { ...current, ...hashes });
  return enqueue(run, async () => {
    await appendChatRunStep({
      runId: run.id,
      type: "tool_call",
      toolCallId: call.id,
      payload: {
        call,
        toolName: call.name,
        ...(run.toolHashes?.get(call.id) ?? {}),
      },
    });
  });
}

/** Tool call selesai: hasilnya ikut ditulis (state `tool_result`). */
export function journalToolResult(run: Run, call: ToolCall, result: string): Promise<void> {
  return enqueue(run, async () => {
    const hashes = run.toolHashes?.get(call.id) ?? {};
    await appendChatRunStep({
      runId: run.id,
      type: "tool_result",
      toolCallId: call.id,
      payload: { call, toolName: call.name, result, ...hashes },
    });
  });
}

/** Catat tool non-idempoten yang tidak diulang saat resume. */
export function journalNeedsReview(
  run: Run,
  call: ToolCall,
  reason: string,
): Promise<void> {
  return enqueue(run, async () => {
    await appendChatRunStep({
      runId: run.id,
      type: "needs_review",
      payload: { toolCallId: call.id, toolName: call.name, reason },
    });
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Muat journal lengkap satu run (urut `seq`). */
export async function loadRunJournal(runId: string): Promise<RunJournal> {
  const rows = await listChatRunSteps(runId);
  const journal: RunJournal = { steps: [], turns: [], tools: new Map(), needsReview: [] };
  for (const row of rows) {
    const payload = parseJson(row.payload_json);
    if (row.type === "step") {
      if (payload && typeof payload === "object") journal.steps.push(payload as ChatStepEvent);
      continue;
    }
    if (row.type === "turn") {
      if (payload && typeof payload === "object") journal.turns.push(payload as ChatTurn);
      continue;
    }
    if (row.type === "needs_review") {
      const entry = payload as { toolCallId?: string; toolName?: string; reason?: string } | null;
      if (entry?.toolCallId) {
        journal.needsReview.push({
          toolCallId: entry.toolCallId,
          toolName: entry.toolName ?? "",
          reason: entry.reason ?? "butuh review manual",
        });
      }
      continue;
    }
    if (row.type === "tool_call" || row.type === "tool_result") {
      const toolCallId = row.tool_call_id;
      if (!toolCallId) continue;
      const entry = (payload ?? {}) as Partial<ToolJournalEntry> & {
        call?: ToolCall;
        result?: string;
      };
      const call: ToolCall = entry.call ?? {
        id: toolCallId,
        name: entry.toolName ?? "",
        arguments: "{}",
      };
      journal.tools.set(toolCallId, {
        toolCallId,
        toolName: entry.toolName ?? call.name,
        call,
        state: row.type === "tool_result" ? "result" : "pending",
        ...(typeof entry.result === "string" ? { result: entry.result } : {}),
        ...(typeof entry.preHash === "string" ? { preHash: entry.preHash } : {}),
        ...(typeof entry.postHash === "string" ? { postHash: entry.postHash } : {}),
      });
    }
  }
  return journal;
}

/**
 * Tool call milik turn terakhir yang belum punya `tool` turn di percakapan.
 *
 * Build mode mendorong `tool` turn **setelah** seluruh batch selesai, jadi
 * crash di tengah batch berarti: assistant turn (dengan `toolCalls`) sudah ada
 * di journal tetapi `tool` turn-nya belum. Itulah batch yang harus dilanjutkan
 * saat resume — bukan memanggil model lagi (yang akan menghasilkan
 * `tool_call_id` baru dan memicu eksekusi ganda).
 */
export function pendingBatchOf(turns: ChatTurn[]): ToolCall[] {
  let index = -1;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.role === "assistant" && (turn.toolCalls?.length ?? 0) > 0) {
      index = i;
      break;
    }
  }
  if (index < 0) return [];
  const calls = turns[index].toolCalls ?? [];
  const answered = new Set(
    turns.slice(index + 1).filter((turn) => turn.role === "tool").map((turn) =>
      turn.toolCallId ?? ""
    ),
  );
  if (calls.every((call) => answered.has(call.id))) return [];
  return calls;
}

/** Buang assistant turn yang belum selesai (dipakai mode Plan: cukup ulang rencana). */
export function dropIncompleteAssistantTurn(turns: ChatTurn[]): ChatTurn[] {
  const pending = pendingBatchOf(turns);
  if (pending.length === 0) return turns;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.role === "assistant" && (turn.toolCalls?.length ?? 0) > 0) {
      return turns.slice(0, i);
    }
  }
  return turns;
}

async function diskHashOf(workspace: string | null, path: string): Promise<string | null> {
  if (!workspace || !path) return null;
  try {
    const file = await readWorkspaceFile(workspace, path);
    return await hashText(file.binary ? "" : file.content);
  } catch {
    // File belum ada (aksi `create`) → hash isi kosong.
    return await hashText("");
  }
}

/**
 * Apa yang harus dilakukan pada satu tool call saat resume?
 *
 * - `skip` — journal sudah punya `tool_result`: jangan eksekusi ulang.
 * - `needs_review` — journal hanya punya `tool_call` (proses mati saat tool
 *   berjalan) dan tool-nya non-idempoten → jangan diulang otomatis.
 * - `execute` — aman dijalankan (tool call baru dari model, atau `write_file`
 *   yang isi file di disk masih sama dengan sebelum eksekusi).
 */
export async function resumeDecisionFor(run: Run, call: ToolCall): Promise<ResumeDecision> {
  const journal = run.journal;
  if (!journal) return { kind: "execute" };
  const entry = journal.tools.get(call.id);
  // Tidak ada jejak di journal = tool call baru (model lanjut setelah resume).
  if (!entry) return { kind: "execute" };
  if (entry.state === "result") {
    return { kind: "skip", result: entry.result ?? "Tidak dijalankan." };
  }

  if (NON_IDEMPOTENT_TOOLS.has(call.name)) {
    return {
      kind: "needs_review",
      reason: `Tool "${call.name}" tidak idempoten dan mungkin sudah berjalan sebelum crash.`,
    };
  }

  if (WRITE_TOOL_NAMES.has(call.name)) {
    const path = String(safeParse(call.arguments).path ?? "");
    const diskHash = await diskHashOf(run.workspace, path);
    if (entry.postHash && diskHash === entry.postHash) {
      return {
        kind: "skip",
        result: `File ${path} sudah berisi hasil tulis sebelum crash; penulisan tidak diulang.`,
      };
    }
    if (!entry.preHash || diskHash === entry.preHash) return { kind: "execute" };
    return {
      kind: "needs_review",
      reason: `Isi ${path} di disk sudah berubah setelah crash; penulisan tidak diulang otomatis.`,
    };
  }

  return { kind: "execute" };
}
