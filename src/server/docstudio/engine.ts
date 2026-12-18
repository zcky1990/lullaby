/**
 * Mesin interview + finalize Doc Studio.
 *
 * NEXT-18:
 * - Interview bisa di-stream (`docStudioInterviewStream`) supaya model besar
 *   menampilkan token bertahap; `docStudioInterview` tetap ada untuk klien
 *   lama (satu balasan utuh).
 * - Opsi "Izinkan baca kode workspace" (`useWorkspace`) membuka tiga tool
 *   read-only (`list_files`, `read_file`, `search_files`) lewat
 *   `workspace-tools.ts`; tidak pernah memakai tool tulis milik chat.
 */
import type { LlmProviderRow } from "../../db/db.ts";
import { complete, completeStream, safeParse } from "../chat/llm.ts";
import type { ChatTurn } from "../chat/types.ts";
import {
  buildDocStudioFinalizePrompt,
  buildDocStudioSystemPrompt,
  createReadySentinelFilter,
  type DocStudioLanguage,
  stripMarkdownFence,
  stripReadySentinel,
  transcriptForPrompt,
} from "./prompts.ts";
import type { DocTemplate } from "./templates.ts";
import { DOC_STUDIO_READ_TOOLS, executeDocStudioTool } from "./workspace-tools.ts";

export interface DocStudioTurn {
  role: "user" | "assistant";
  content: string;
}

export interface DocStudioContext {
  provider: LlmProviderRow;
  template: DocTemplate;
  persona?: string | null;
  promptOverride?: string | null;
  language?: DocStudioLanguage;
  /** NEXT-18: root workspace project (untuk tool baca kode). */
  workspace?: string | null;
  /** NEXT-18: opsi "Izinkan baca kode workspace" dari UI. */
  useWorkspace?: boolean;
}

/** Transkrip yang dikirim ke model dipangkas agar konteks tidak membengkak. */
const MAX_CONTEXT_TURNS = 24;

/** Batas putaran tool supaya biaya/LLM call tetap terbatas. */
const MAX_TOOL_ROUNDS = 3;

/** Data kecil untuk interview (pertanyaan saja), besar untuk finalize. */
const INTERVIEW_MAX_TOKENS = 1_024;
const FINALIZE_MAX_TOKENS = 8_192;

function contextTurns(transcript: DocStudioTurn[]): DocStudioTurn[] {
  return transcript.slice(-MAX_CONTEXT_TURNS).map((turn) => ({
    role: turn.role,
    content: turn.content.slice(0, 8_000),
  }));
}

/** true = model boleh membaca kode workspace (opsi aktif + workspace ada). */
export function repoContextEnabled(ctx: DocStudioContext): boolean {
  return Boolean(ctx.useWorkspace && ctx.workspace?.trim());
}

function toChatTurns(ctx: DocStudioContext, transcript: DocStudioTurn[]): ChatTurn[] {
  return [
    {
      role: "system",
      content: buildDocStudioSystemPrompt({
        template: ctx.template,
        persona: ctx.persona,
        override: ctx.promptOverride,
        language: ctx.language,
        repoContext: repoContextEnabled(ctx),
      }),
    },
    ...contextTurns(transcript),
  ];
}

function interviewTurns(
  ctx: DocStudioContext,
  transcript: DocStudioTurn[],
  userMessage?: string,
): { turns: ChatTurn[]; next: DocStudioTurn[] } {
  const next: DocStudioTurn[] = [...transcript];
  if (userMessage?.trim()) {
    next.push({ role: "user", content: userMessage.trim().slice(0, 8_000) });
  }
  const turns = toChatTurns(ctx, next);
  if (!next.length) {
    turns.push({
      role: "user",
      content: `Start the interview for a ${ctx.template.label}. Ask your first question now.`,
    });
  }
  return { turns, next };
}

/**
 * Jalankan satu putaran tool read-only (bila opsi workspace aktif).
 *
 * Mengembalikan `text` bila model sudah menjawab tanpa tool, atau `null` bila
 * semua putaran habis dan masih perlu panggilan terakhir tanpa tool.
 */
async function runToolRounds(
  ctx: DocStudioContext,
  turns: ChatTurn[],
  temperature: number,
  maxTokens: number,
): Promise<{ turns: ChatTurn[]; text: string | null }> {
  const current = [...turns];
  if (!repoContextEnabled(ctx)) return { turns: current, text: null };
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await complete(
      ctx.provider,
      current,
      DOC_STUDIO_READ_TOOLS,
      temperature,
      maxTokens,
    );
    if (!result.toolCalls.length) return { turns: current, text: result.text };
    current.push({ role: "assistant", content: result.text, toolCalls: result.toolCalls });
    for (const call of result.toolCalls) {
      const output = await executeDocStudioTool(
        ctx.workspace ?? null,
        call.name,
        safeParse(call.arguments),
      );
      current.push({ role: "tool", content: output, toolCallId: call.id });
    }
  }
  return { turns: current, text: null };
}

/** Satu completion; bila opsi workspace aktif, model boleh membaca file dulu. */
async function completeForDocStudio(
  ctx: DocStudioContext,
  turns: ChatTurn[],
  temperature: number,
  maxTokens: number,
): Promise<string> {
  if (!repoContextEnabled(ctx)) {
    const result = await complete(ctx.provider, turns, [], temperature, maxTokens);
    return result.text;
  }
  const tooled = await runToolRounds(ctx, turns, temperature, maxTokens);
  if (tooled.text !== null) return tooled.text;
  const final = await complete(ctx.provider, tooled.turns, [], temperature, maxTokens);
  return final.text;
}

/**
 * Satu giliran interview.
 *
 * `userMessage` kosong dipakai untuk pertanyaan pembuka (memory: transcript
 * kosong). Balasan dikembalikan tanpa sentinel + flag `ready`.
 */
export async function docStudioInterview(
  ctx: DocStudioContext,
  transcript: DocStudioTurn[],
  userMessage?: string,
): Promise<{ reply: string; ready: boolean; transcript: DocStudioTurn[] }> {
  const { turns, next } = interviewTurns(ctx, transcript, userMessage);
  const text = await completeForDocStudio(ctx, turns, 0.4, INTERVIEW_MAX_TOKENS);
  const { text: clean, ready } = stripReadySentinel(text);
  const reply = clean || "Bisa ceritakan lebih detail?";
  return {
    reply,
    ready,
    transcript: [...next, { role: "assistant", content: reply }],
  };
}

export interface DocStudioStreamOptions {
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

/**
 * NEXT-18: giliran interview versi streaming.
 *
 * Teks dikirim bertahap lewat `onDelta` (sentinel `[[READY]]` disaring supaya
 * tidak bocor ke UI) dan pemanggilan bisa dibatalkan lewat `signal`. Transkrip
 * hasil akhir sama dengan versi non-streaming.
 */
export async function docStudioInterviewStream(
  ctx: DocStudioContext,
  transcript: DocStudioTurn[],
  userMessage: string | undefined,
  options: DocStudioStreamOptions = {},
): Promise<{ reply: string; ready: boolean; transcript: DocStudioTurn[]; cancelled: boolean }> {
  const { turns, next } = interviewTurns(ctx, transcript, userMessage);
  const temperature = 0.4;
  let streamTurns = turns;

  // Opsi workspace: kumpulkan hasil tool dulu (non-streaming), lalu jawaban
  // akhirnya tetap di-stream supaya token muncul bertahap.
  if (repoContextEnabled(ctx)) {
    const tooled = await runToolRounds(ctx, turns, temperature, INTERVIEW_MAX_TOKENS);
    if (tooled.text !== null) {
      const { text: clean, ready } = stripReadySentinel(tooled.text);
      const reply = clean || "Bisa ceritakan lebih detail?";
      if (reply) options.onDelta?.(reply);
      return {
        reply,
        ready,
        transcript: [...next, { role: "assistant", content: reply }],
        cancelled: false,
      };
    }
    streamTurns = tooled.turns;
  }

  const filter = createReadySentinelFilter((delta) => options.onDelta?.(delta));
  let result: Awaited<ReturnType<typeof completeStream>>;
  try {
    result = await completeStream(ctx.provider, streamTurns, {
      temperature,
      maxTokens: INTERVIEW_MAX_TOKENS,
      signal: options.signal,
      onDelta: (delta) => filter.push(delta),
    });
  } catch (error) {
    if (options.signal?.aborted) {
      return {
        reply: "",
        ready: false,
        transcript: [...transcript],
        cancelled: true,
      };
    }
    throw error;
  }
  filter.flush();

  const { text, ready } = stripReadySentinel(result.text);
  const reply = text || "Bisa ceritakan lebih detail?";
  return {
    reply,
    ready,
    transcript: [...next, { role: "assistant", content: reply }],
    cancelled: false,
  };
}

export interface DocStudioFinalizeResult {
  title: string;
  markdown: string;
}

function deriveTitle(markdown: string, fallback: string): string {
  const heading = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim();
  if (heading) return heading.slice(0, 200);
  return fallback.slice(0, 200) || "Dokumen";
}

/** Satu panggilan LLM: transkrip → markdown final sesuai outline tipe dokumen. */
export async function docStudioFinalize(
  ctx: DocStudioContext,
  transcript: DocStudioTurn[],
): Promise<DocStudioFinalizeResult> {
  const answered = transcript.filter((turn) => turn.role === "user");
  const body = transcriptForPrompt(transcript.length ? transcript : [], 40);
  const turns: ChatTurn[] = [
    {
      role: "system",
      content: buildDocStudioFinalizePrompt({
        template: ctx.template,
        persona: ctx.persona,
        override: ctx.promptOverride,
        language: ctx.language,
        repoContext: repoContextEnabled(ctx),
      }),
    },
    {
      role: "user",
      content: answered.length
        ? `Interview transcript:\n\n${body}\n\nWrite the final ${ctx.template.label} document now.`
        : `No interview answers were collected. Write a ${ctx.template.label} skeleton with ` +
          `_TBD_ in every section.`,
    },
  ];
  const text = await completeForDocStudio(ctx, turns, 0.3, FINALIZE_MAX_TOKENS);
  const markdown = stripMarkdownFence(stripReadySentinel(text).text);
  const title = deriveTitle(markdown, `${ctx.template.label} document`);
  const body2 = /^#\s+/m.test(markdown) ? markdown : `# ${title}\n\n${markdown}`;
  return { title, markdown: body2 };
}
