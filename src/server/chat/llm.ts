import type { LlmProviderRow } from "../../db/db.ts";
import { request } from "../../integrations/http.ts";
import { completeCli, isCliLlmProvider } from "./cli-provider.ts";
import { extractStreamDelta, type LlmStreamKind, readSseEvents } from "./llm-stream.ts";
import type { ChatAttachment, ChatTurn, ToolCall, ToolDef } from "./types.ts";
import { type LlmUsage, normalizeUsage } from "./usage.ts";

export interface CompleteOptions {
  workspace?: string | null;
  signal?: AbortSignal;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /**
   * Minta provider OpenAI-compatible membalas JSON valid
   * (`response_format: { type: "json_object" }`). Provider yang menolak field
   * ini mengembalikan HTTP 400 — pemanggil wajib menyiapkan fallback tanpa
   * `jsonMode` (lihat `breakdown.ts`). Anthropic mengabaikannya.
   */
  jsonMode?: boolean;
  /** Provider CLI: effort Antigravity (`low|medium|high`). */
  effort?: "low" | "medium" | "high";
  /** Provider CLI: id sesi native untuk resume (opsional). */
  cliSessionId?: string;
}

export interface CompleteResult {
  text: string;
  toolCalls: ToolCall[];
  /**
   * NEXT-4: pemakaian token dari provider (OpenAI-compatible maupun Anthropic).
   * `undefined` bila provider tidak mengirim objek `usage`.
   */
  usage?: LlmUsage;
  /**
   * Alasan model berhenti (`length`/`max_tokens` = jawaban terpotong). Dipakai
   * pemanggil yang butuh JSON utuh (breakdown PRD) untuk memutuskan retry.
   */
  finishReason?: string;
  /** Teks penalaran model reasoning (`reasoning_content` / blok `thinking`). */
  reasoning?: string;
}

function asCompleteOptions(
  value: string | null | undefined | CompleteOptions,
): CompleteOptions {
  if (value && typeof value === "object") return value;
  return { workspace: value ?? null };
}

export function safeParse(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

const MAX_TEXT_ATTACHMENT = 200_000;

function attachmentText(attachments: ChatAttachment[] | undefined): string {
  if (!attachments?.length) return "";
  return attachments
    .filter((item) => item.type === "text")
    .map((item) => `\n\n--- ${item.name} ---\n${(item.data ?? "").slice(0, MAX_TEXT_ATTACHMENT)}`)
    .join("");
}

function parseImageDataUrl(data: string): { mediaType: string; base64: string } | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(data.trim());
  if (!match) return null;
  return { mediaType: match[1].toLowerCase(), base64: match[2].replace(/\s+/g, "") };
}

function openAiMessages(turns: ChatTurn[]) {
  return turns.map((turn) => {
    if (turn.role === "tool") {
      return { role: "tool", tool_call_id: turn.toolCallId, content: turn.content };
    }
    if (turn.role === "assistant" && turn.toolCalls?.length) {
      return {
        role: "assistant",
        content: turn.content || null,
        tool_calls: turn.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    if (turn.role === "user" && turn.attachments?.length) {
      const text = `${turn.content}${attachmentText(turn.attachments)}`;
      const images = turn.attachments.filter((item) => item.type === "image");
      if (!images.length) return { role: "user", content: text };
      return {
        role: "user",
        content: [
          ...(text ? [{ type: "text", text }] : []),
          ...images.map((image) => ({ type: "image_url", image_url: { url: image.data ?? "" } })),
        ],
      };
    }
    return { role: turn.role, content: turn.content };
  });
}

function openAiPayload(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  tools: ToolDef[],
  temperature?: number,
  maxTokens?: number,
  stream = false,
  jsonMode = false,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: provider.model ?? "",
    messages: openAiMessages(turns),
  };
  if (temperature !== undefined) body.temperature = temperature;
  if (maxTokens !== undefined) body.max_tokens = maxTokens;
  if (stream) body.stream = true;
  if (jsonMode) body.response_format = { type: "json_object" };
  if (tools.length) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
    body.tool_choice = "auto";
  }
  return body;
}

async function completeOpenAi(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  tools: ToolDef[],
  temperature?: number,
  maxTokens?: number,
  signal?: AbortSignal,
  jsonMode = false,
): Promise<CompleteResult> {
  const base = (provider.base_url ?? "").replace(/\/+$/, "");
  if (!base) throw new Error("baseUrl provider LLM belum diisi.");
  const body = openAiPayload(provider, turns, tools, temperature, maxTokens, false, jsonMode);
  const res = await request(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${provider.api_key ?? ""}`,
    },
    body: JSON.stringify(body),
    signal,
  }, 300_000);
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${res.text.slice(0, 300)}`);
  const json = JSON.parse(res.text || "{}") as {
    choices?: Array<{
      finish_reason?: string | null;
      message?: {
        content?: string | null;
        reasoning_content?: string | null;
        reasoning?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
    usage?: unknown;
  };
  const choice = json.choices?.[0];
  const message = choice?.message;
  const toolCalls = (message?.tool_calls ?? []).map((call, index) => ({
    id: call.id ?? `call_${index}`,
    name: call.function?.name ?? "",
    arguments: call.function?.arguments ?? "{}",
  }));
  // NEXT-4: `usage` (prompt/completion/cached tokens) ikut dikembalikan supaya
  // bisa disimpan ke SQLite + dihitung estimasi biayanya.
  const usage = json.usage ? normalizeUsage(json.usage, "openai") : undefined;
  // Model reasoning (DeepSeek-R1, o-series via gateway) menaruh penalaran di
  // field terpisah dan kadang mengosongkan `content`; keduanya dikembalikan
  // supaya pemanggil yang butuh JSON tetap bisa menyelamatkan jawaban.
  const reasoning = typeof message?.reasoning_content === "string"
    ? message.reasoning_content
    : typeof message?.reasoning === "string"
    ? message.reasoning
    : "";
  const finishReason = typeof choice?.finish_reason === "string" && choice.finish_reason
    ? choice.finish_reason
    : undefined;
  return {
    text: message?.content ?? "",
    toolCalls,
    ...(finishReason ? { finishReason } : {}),
    ...(reasoning ? { reasoning } : {}),
    ...(usage ? { usage } : {}),
  };
}

function anthropicPayload(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  tools: ToolDef[],
  temperature?: number,
  maxTokens?: number,
  stream = false,
): Record<string, unknown> {
  const system = turns
    .filter((turn) => turn.role === "system")
    .map((turn) => turn.content)
    .join("\n\n");

  type Block = Record<string, unknown>;
  const messages: Array<{ role: "user" | "assistant"; content: string | Block[] }> = [];
  for (const turn of turns) {
    if (turn.role === "system") continue;
    if (turn.role === "tool") {
      const block: Block = {
        type: "tool_result",
        tool_use_id: turn.toolCallId,
        content: turn.content,
      };
      const last = messages[messages.length - 1];
      if (last && last.role === "user" && Array.isArray(last.content)) {
        last.content.push(block);
      } else {
        messages.push({ role: "user", content: [block] });
      }
      continue;
    }
    if (turn.role === "user" && turn.attachments?.length) {
      const text = `${turn.content}${attachmentText(turn.attachments)}`;
      const blocks: Block[] = [];
      if (text) blocks.push({ type: "text", text });
      for (const image of turn.attachments) {
        if (image.type !== "image") continue;
        const parsed = parseImageDataUrl(image.data ?? "");
        if (parsed) {
          blocks.push({
            type: "image",
            source: { type: "base64", media_type: parsed.mediaType, data: parsed.base64 },
          });
        }
      }
      messages.push({ role: "user", content: blocks.length ? blocks : text });
      continue;
    }
    if (turn.role === "assistant" && turn.toolCalls?.length) {
      const content: Block[] = [];
      if (turn.content) content.push({ type: "text", text: turn.content });
      for (const call of turn.toolCalls) {
        content.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: safeParse(call.arguments),
        });
      }
      messages.push({ role: "assistant", content });
      continue;
    }
    messages.push({ role: turn.role, content: turn.content });
  }

  const body: Record<string, unknown> = {
    model: provider.model ?? "",
    max_tokens: maxTokens ?? 2048,
    system: system || undefined,
    messages,
  };
  if (temperature !== undefined) body.temperature = temperature;
  if (stream) body.stream = true;
  if (tools.length) {
    body.tools = tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }
  return body;
}

async function completeAnthropic(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  tools: ToolDef[],
  temperature?: number,
  maxTokens?: number,
  signal?: AbortSignal,
): Promise<CompleteResult> {
  const base = (provider.base_url ?? "").replace(/\/+$/, "");
  if (!base) throw new Error("baseUrl provider LLM belum diisi.");
  const body = anthropicPayload(provider, turns, tools, temperature, maxTokens);

  const res = await request(`${base}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": provider.api_key ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal,
  }, 300_000);
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${res.text.slice(0, 300)}`);
  const json = JSON.parse(res.text || "{}") as {
    stop_reason?: string | null;
    content?: Array<{
      type?: string;
      text?: string;
      thinking?: string;
      id?: string;
      name?: string;
      input?: unknown;
    }>;
    usage?: unknown;
  };
  let text = "";
  let reasoning = "";
  const toolCalls: ToolCall[] = [];
  for (const block of json.content ?? []) {
    if (block.type === "text" && block.text) text += block.text;
    if (block.type === "thinking" && block.thinking) reasoning += block.thinking;
    if (block.type === "tool_use") {
      toolCalls.push({
        id: block.id ?? `call_${toolCalls.length}`,
        name: block.name ?? "",
        arguments: JSON.stringify(block.input ?? {}),
      });
    }
  }
  // Anthropic: `input_tokens` + `cache_read_input_tokens` + `cache_creation_input_tokens`
  // dinormalkan di `normalizeUsage` supaya konteks & biaya tetap utuh.
  const usage = json.usage ? normalizeUsage(json.usage, "anthropic") : undefined;
  const finishReason = typeof json.stop_reason === "string" && json.stop_reason
    ? json.stop_reason
    : undefined;
  return {
    text,
    toolCalls,
    ...(finishReason ? { finishReason } : {}),
    ...(reasoning ? { reasoning } : {}),
    ...(usage ? { usage } : {}),
  };
}

export function complete(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  tools: ToolDef[],
  temperature?: number,
  maxTokens?: number,
  workspaceOrOptions?: string | null | CompleteOptions,
): Promise<CompleteResult> {
  const type = (provider.provider || "openai").toLowerCase();
  const options = asCompleteOptions(workspaceOrOptions);
  if (type === "cursor") {
    throw new Error(
      "Provider Cursor SDK telah dihapus. Gunakan cursor-cli, OpenAI, atau Anthropic.",
    );
  }
  if (isCliLlmProvider(provider)) {
    return completeCli(provider, turns, {
      workspace: options.workspace,
      signal: options.signal,
      jsonMode: options.jsonMode,
      effort: options.effort,
      temperature,
    }).then((result) => ({
      text: result.text,
      toolCalls: [],
      ...(result.usage ? { usage: result.usage } : {}),
    }));
  }
  return type === "anthropic"
    ? completeAnthropic(provider, turns, tools, temperature, maxTokens, options.signal)
    : completeOpenAi(
      provider,
      turns,
      tools,
      temperature,
      maxTokens,
      options.signal,
      options.jsonMode,
    );
}

export const VARIANT_TEMPERATURE: Record<string, number | undefined> = {
  low: 0.2,
  medium: 0.5,
  high: 0.9,
};

export interface StreamCompleteOptions {
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Dipanggil untuk setiap potongan teks (token) yang masuk. */
  onDelta?: (delta: string) => void;
}

const STREAM_TIMEOUT_MS = 300_000;

/**
 * NEXT-18: completion streaming (tanpa tool call).
 *
 * Dipakai interview Doc Studio supaya balasan model besar muncul bertahap dan
 * bisa dibatalkan (`options.signal` → fetch dibatalkan). `text` hasil akhir
 * sama dengan `complete()`; provider tanpa dukungan SSE akan gagal dengan
 * pesan HTTP yang jelas (ditangani sebagai error biasa oleh pemanggil).
 */
export async function completeStream(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  options: StreamCompleteOptions = {},
): Promise<CompleteResult> {
  const type = (provider.provider || "openai").toLowerCase();
  if (type === "cursor") {
    throw new Error(
      "Provider Cursor SDK telah dihapus. Gunakan cursor-cli, OpenAI, atau Anthropic.",
    );
  }
  if (isCliLlmProvider(provider)) {
    const result = await completeCli(provider, turns, {
      signal: options.signal,
      temperature: options.temperature,
      onDelta: options.onDelta,
    });
    return { text: result.text, toolCalls: [], ...(result.usage ? { usage: result.usage } : {}) };
  }
  const kind: LlmStreamKind = type === "anthropic" ? "anthropic" : "openai";
  const base = (provider.base_url ?? "").replace(/\/+$/, "");
  if (!base) throw new Error("baseUrl provider LLM belum diisi.");

  const url = kind === "anthropic" ? `${base}/messages` : `${base}/chat/completions`;
  let headers: Record<string, string>;
  let body: Record<string, unknown>;
  if (kind === "anthropic") {
    headers = {
      "content-type": "application/json",
      "x-api-key": provider.api_key ?? "",
      "anthropic-version": "2023-06-01",
    };
    body = anthropicPayload(provider, turns, [], options.temperature, options.maxTokens, true);
  } else {
    headers = {
      "content-type": "application/json",
      Authorization: `Bearer ${provider.api_key ?? ""}`,
    };
    body = openAiPayload(provider, turns, [], options.temperature, options.maxTokens, true);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS);
  const external = options.signal;
  const onAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`LLM HTTP ${res.status}: ${detail.slice(0, 300)}`);
    }
    if (!res.body) throw new Error("Provider tidak mengirim stream SSE.");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let done = false;
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const parsed = readSseEvents(buffer);
      buffer = parsed.rest;
      for (const event of parsed.events) {
        const extracted = extractStreamDelta(kind, event);
        if (extracted.delta) {
          text += extracted.delta;
          options.onDelta?.(extracted.delta);
        }
        if (extracted.done) {
          done = true;
          break;
        }
      }
    }
    if (buffer.trim()) {
      for (const event of readSseEvents(`${buffer}\n\n`).events) {
        const extracted = extractStreamDelta(kind, event);
        if (extracted.delta) {
          text += extracted.delta;
          options.onDelta?.(extracted.delta);
        }
      }
    }
    return { text, toolCalls: [] };
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", onAbort);
  }
}
