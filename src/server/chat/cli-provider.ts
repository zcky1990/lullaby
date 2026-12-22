/**
 * Provider LLM berbasis CLI lokal: Cursor (`cursor-agent` / `agent`) dan
 * Google Antigravity (`agy`).
 *
 * Provider HTTP (OpenAI/Anthropic) tidak memakai modul ini. Pemanggil
 * `complete()` / chat Build mendelegasikan ke sini hanya bila
 * `isCliLlmProvider(provider)` true.
 */
import { join } from "node:path";
import type { LlmProviderRow } from "../../db/db.ts";
import { isCliLlmProviderName, LlmCliConfig } from "../../config/schema.ts";
import type { TestResult } from "../../integrations/http.ts";
import { type LlmUsage, normalizeUsage } from "./usage.ts";
import type { ChatTurn } from "./types.ts";

export const CLI_DEFAULT_TIMEOUT_SEC = 300;
export const CLI_MAX_TIMEOUT_SEC = 1800;
export const CLI_MAX_OUTPUT_CHARS = 400_000;
const KILL_GRACE_MS = 1_000;
const PROBE_TIMEOUT_MS = 15_000;
const MAX_PROMPT_CHARS = 200_000;

export type CliProviderKind = "cursor-cli" | "antigravity-cli";
export type CliRunMode = "plan" | "build";
export type CliEffort = "low" | "medium" | "high";

export interface CliToolStep {
  name: string;
  summary: string;
}

export interface CliRunResult {
  text: string;
  sessionId?: string;
  usage?: LlmUsage;
  toolLog: CliToolStep[];
  canceled: boolean;
  exitCode: number | null;
  stderr: string;
}

export interface CliRunOptions {
  provider: LlmProviderRow;
  prompt: string;
  workspace?: string | null;
  mode: CliRunMode;
  resumeId?: string | null;
  jsonMode?: boolean;
  effort?: CliEffort;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onToolStep?: (step: CliToolStep) => void;
}

export class CliResumeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliResumeError";
  }
}

export function isCliLlmProvider(
  provider: { provider?: string | null; mode?: string | null },
): boolean {
  if (isCliLlmProviderName(provider.provider)) return true;
  return (provider.mode ?? "").toLowerCase() === "cli" &&
    isCliLlmProviderName(provider.provider);
}

export function cliKindOf(provider: { provider?: string | null }): CliProviderKind | null {
  const value = (provider.provider ?? "").trim().toLowerCase();
  if (value === "cursor-cli" || value === "antigravity-cli") return value;
  return null;
}

export function parseCliConfig(raw: unknown): LlmCliConfig {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw || "{}");
    } catch {
      value = {};
    }
  }
  const parsed = LlmCliConfig.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

export function cliConfigOf(provider: LlmProviderRow): LlmCliConfig {
  return parseCliConfig(provider.config);
}

export function cliTimeoutSec(config: LlmCliConfig): number {
  const value = config.timeoutSec ?? CLI_DEFAULT_TIMEOUT_SEC;
  if (!Number.isFinite(value)) return CLI_DEFAULT_TIMEOUT_SEC;
  return Math.min(CLI_MAX_TIMEOUT_SEC, Math.max(30, Math.floor(value)));
}

export function effortFromTemperature(temperature?: number): CliEffort | undefined {
  if (temperature === undefined || !Number.isFinite(temperature)) return undefined;
  if (temperature <= 0.3) return "low";
  if (temperature <= 0.6) return "medium";
  return "high";
}

function homeDir(): string {
  return Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE") ?? "";
}

function pathEntries(): string[] {
  const raw = Deno.env.get("PATH") ?? "";
  const sep = Deno.build.os === "windows" ? ";" : ":";
  const entries = raw.split(sep).filter(Boolean);
  const home = homeDir();
  if (home) {
    const localBin = join(home, ".local", "bin");
    if (!entries.includes(localBin)) entries.push(localBin);
  }
  return entries;
}

function isExecutableFile(path: string): boolean {
  try {
    const stat = Deno.statSync(path);
    return stat.isFile;
  } catch {
    return false;
  }
}

/** Cari binary di PATH (+ `~/.local/bin`). Path absolut/relatif dipakai apa adanya. */
export function findBinary(name: string): string | null {
  const wanted = name.trim();
  if (!wanted) return null;
  if (wanted.includes("/") || wanted.includes("\\")) {
    return isExecutableFile(wanted) ? wanted : null;
  }
  const exts = Deno.build.os === "windows" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of pathEntries()) {
    for (const ext of exts) {
      const candidate = join(dir, `${wanted}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

export function resolveCliCommand(
  kind: CliProviderKind,
  config: LlmCliConfig,
): { command: string; resolved: string | null } {
  if (config.command) {
    return { command: config.command, resolved: findBinary(config.command) ?? config.command };
  }
  const candidates = kind === "cursor-cli" ? ["cursor-agent", "agent"] : ["agy", "antigravity"];
  for (const name of candidates) {
    const found = findBinary(name);
    if (found) return { command: found, resolved: found };
  }
  return { command: candidates[0], resolved: null };
}

export interface CliArgvInput {
  kind: CliProviderKind;
  model?: string | null;
  workspace?: string | null;
  mode: CliRunMode;
  resumeId?: string | null;
  jsonMode?: boolean;
  effort?: CliEffort;
  timeoutSec: number;
  config: LlmCliConfig;
  endpoint?: string | null;
}

/** Susun argv tanpa prompt (prompt ditambahkan pemanggil sebagai argumen terakhir). */
export function buildCliArgv(input: CliArgvInput): string[] {
  const args: string[] = [];
  const allowEdits = input.mode === "build" && input.config.allowEdits !== false;
  const autoApprove = input.config.autoApprove === true ||
    (allowEdits && input.config.autoApprove !== false);

  if (input.kind === "cursor-cli") {
    args.push("-p", "--output-format", "stream-json", "--stream-partial-output");
    if (input.model?.trim()) args.push("--model", input.model.trim());
    if (input.workspace?.trim()) {
      args.push("--workspace", input.workspace.trim(), "--trust");
    }
    if (!allowEdits) {
      args.push("--mode", input.workspace?.trim() ? "plan" : "ask");
    } else if (input.config.autoApprove === false) {
      args.push("--auto-review");
    } else {
      args.push("--force");
    }
    if (input.config.sandbox === "enabled" || input.config.sandbox === "disabled") {
      args.push("--sandbox", input.config.sandbox);
    }
    if (input.resumeId?.trim()) args.push("--resume", input.resumeId.trim());
    if (input.endpoint?.trim()) args.push("--endpoint", input.endpoint.trim());
  } else {
    args.push("-p", "--output-format", "stream-json");
    args.push("--print-timeout", `${input.timeoutSec}s`);
    if (input.model?.trim()) args.push("--model", input.model.trim());
    if (input.effort) args.push("--effort", input.effort);
    if (!allowEdits) args.push("--mode", "plan");
    else args.push("--mode", "accept-edits");
    if (allowEdits && autoApprove) args.push("--dangerously-skip-permissions");
    if (input.config.sandbox === "enabled") args.push("--sandbox");
    if (input.jsonMode) {
      args.push("--json-schema", '{"type":"object"}');
    }
    if (input.resumeId?.trim()) args.push("--conversation", input.resumeId.trim());
  }

  for (const extra of input.config.extraArgs ?? []) {
    const value = extra.trim();
    if (value) args.push(value);
  }
  return args;
}

export function flattenTurnsToPrompt(turns: ChatTurn[], jsonMode = false): string {
  const parts: string[] = [];
  for (const turn of turns) {
    if (turn.role === "system") {
      if (turn.content.trim()) parts.push(turn.content.trim());
      continue;
    }
    if (turn.role === "user") {
      parts.push(`User:\n${turn.content}`.trim());
      continue;
    }
    if (turn.role === "assistant") {
      if (turn.content.trim()) parts.push(`Assistant:\n${turn.content.trim()}`);
      continue;
    }
    if (turn.role === "tool" && turn.content.trim()) {
      parts.push(`Tool result:\n${turn.content.trim()}`);
    }
  }
  if (jsonMode) {
    parts.push("Reply with a single JSON object only. No markdown fences, no prose.");
  }
  const text = parts.join("\n\n").trim();
  if (text.length <= MAX_PROMPT_CHARS) return text;
  return text.slice(text.length - MAX_PROMPT_CHARS);
}

export function lastUserPrompt(turns: ChatTurn[]): string {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.role === "user" && turn.content.trim()) return turn.content.trim();
  }
  return flattenTurnsToPrompt(turns);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function pickSessionId(obj: Record<string, unknown>): string | undefined {
  const keys = [
    "session_id",
    "sessionId",
    "chatId",
    "chat_id",
    "conversation_id",
    "conversationId",
    "conversation",
  ];
  for (const key of keys) {
    const value = asString(obj[key]).trim();
    if (value) return value;
  }
  const nested = asRecord(obj.session);
  for (const key of keys) {
    const value = asString(nested[key]).trim();
    if (value) return value;
  }
  return undefined;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const block of content) {
    if (typeof block === "string") {
      out += block;
      continue;
    }
    const rec = asRecord(block);
    if (typeof rec.text === "string") out += rec.text;
    else if (typeof rec.delta === "string") out += rec.delta;
  }
  return out;
}

function extractUsage(obj: Record<string, unknown>): LlmUsage | undefined {
  const raw = obj.usage ?? asRecord(obj.result).usage ?? asRecord(obj.message).usage;
  if (!raw) return undefined;
  const rec = asRecord(raw);
  if ("prompt_tokens" in rec || "completion_tokens" in rec) return normalizeUsage(raw, "openai");
  if ("input_tokens" in rec || "output_tokens" in rec) return normalizeUsage(raw, "anthropic");
  return normalizeUsage(raw, "openai");
}

export interface ParsedCliEvent {
  delta?: string;
  text?: string;
  sessionId?: string;
  usage?: LlmUsage;
  tool?: CliToolStep;
  done?: boolean;
  error?: string;
}

/** Parser satu baris NDJSON `stream-json`. Baris non-JSON dikembalikan sebagai teks. */
export function parseCliStreamLine(line: string): ParsedCliEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) {
    return { delta: `${trimmed}\n`, text: `${trimmed}\n` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { delta: `${trimmed}\n`, text: `${trimmed}\n` };
  }
  const obj = asRecord(parsed);
  const type = asString(obj.type).toLowerCase();
  const subtype = asString(obj.subtype).toLowerCase();
  const event: ParsedCliEvent = {};
  const sessionId = pickSessionId(obj);
  if (sessionId) event.sessionId = sessionId;
  const usage = extractUsage(obj);
  if (usage) event.usage = usage;

  if (type === "error" || obj.is_error === true || subtype === "error") {
    event.error = asString(obj.error) || asString(obj.message) || asString(obj.result) ||
      "CLI error";
    return event;
  }

  const toolName = asString(obj.tool) || asString(obj.tool_name) || asString(obj.name) ||
    asString(asRecord(obj.tool_call).name) || asString(asRecord(obj.toolCall).name);
  if (
    type.includes("tool") || type === "function_call" || subtype.includes("tool") ||
    Boolean(toolName)
  ) {
    const name = toolName || type || "tool";
    const summary = asString(obj.summary) || asString(obj.status) || subtype || name;
    event.tool = { name, summary: summary.slice(0, 200) };
  }

  const delta = asString(obj.delta) || asString(obj.partial) ||
    asString(asRecord(obj.delta).text);
  if (delta) event.delta = delta;

  const message = asRecord(obj.message);
  const assistantText = textFromContent(message.content) || textFromContent(obj.content) ||
    asString(obj.text);
  if (assistantText && (type === "assistant" || type === "message" || type === "agent_message")) {
    if (!event.delta) event.delta = assistantText;
    event.text = assistantText;
  }

  if (type === "result" || type === "final" || subtype === "success" || obj.done === true) {
    const resultText = asString(obj.result) || asString(obj.text) || assistantText;
    if (resultText) event.text = resultText;
    event.done = true;
  }

  if (type === "stream" && asString(obj.event) === "text" && asString(obj.data)) {
    event.delta = asString(obj.data);
  }

  return event;
}

export interface CliStreamState {
  text: string;
  sessionId?: string;
  usage?: LlmUsage;
  toolLog: CliToolStep[];
  error?: string;
}

export function applyCliStreamEvent(
  state: CliStreamState,
  event: ParsedCliEvent,
  onDelta?: (delta: string) => void,
  onToolStep?: (step: CliToolStep) => void,
): void {
  if (event.sessionId) state.sessionId = event.sessionId;
  if (event.usage) state.usage = event.usage;
  if (event.error) state.error = event.error;
  if (event.tool) {
    state.toolLog.push(event.tool);
    onToolStep?.(event.tool);
  }
  if (event.delta) {
    state.text += event.delta;
    onDelta?.(event.delta);
  } else if (event.done && event.text) {
    if (!state.text.trim()) {
      state.text = event.text;
      onDelta?.(event.text);
    } else if (event.text.length > state.text.length) {
      const extra = event.text.slice(state.text.length);
      if (extra) {
        state.text = event.text;
        onDelta?.(extra);
      }
    }
  }
}

function redact(text: string, secret?: string | null): string {
  if (!secret) return text;
  return text.split(secret).join("***");
}

function looksLikeResumeFailure(message: string): boolean {
  return /resume|conversation|session.+(not found|missing|unknown|expired)|no such (chat|session)/i
    .test(message);
}

async function readStreamLines(
  stream: ReadableStream<Uint8Array> | null,
  onLine: (line: string) => void,
  cap: { chars: number },
): Promise<string> {
  if (!stream) return "";
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let collected = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const text = decoder.decode(chunk.value, { stream: true });
      collected += text;
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (cap.chars >= CLI_MAX_OUTPUT_CHARS) continue;
        cap.chars += line.length;
        onLine(line);
      }
    }
    if (buffer.trim()) onLine(buffer);
  } finally {
    reader.releaseLock();
  }
  return collected;
}

async function killProcess(child: Deno.ChildProcess): Promise<void> {
  const pid = child.pid;
  const killTree = (signal: Deno.Signal) => {
    try {
      child.kill(signal);
    } catch {
      // already exited
    }
    // Bunuh juga proses cucu (mis. `sleep` di stub) supaya pipe stdout tertutup.
    if (Deno.build.os !== "windows" && pid > 0) {
      try {
        Deno.kill(pid, signal);
      } catch {
        // already exited
      }
    }
  };
  killTree("SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, KILL_GRACE_MS));
  killTree("SIGKILL");
}

async function runCommand(input: {
  command: string;
  args: string[];
  cwd?: string | null;
  env?: Record<string, string>;
  timeoutMs: number;
  signal?: AbortSignal;
  onStdoutLine?: (line: string) => void;
}): Promise<{ code: number | null; stdout: string; stderr: string; canceled: boolean }> {
  const command = new Deno.Command(input.command, {
    args: input.args,
    cwd: input.cwd?.trim() || undefined,
    env: input.env,
    stdout: "piped",
    stderr: "piped",
    stdin: "null",
  });
  const child = command.spawn();
  let canceled = false;
  const onAbort = () => {
    canceled = true;
    void killProcess(child);
  };
  if (input.signal) {
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    canceled = true;
    void killProcess(child);
  }, input.timeoutMs);

  const cap = { chars: 0 };
  try {
    const stdoutPromise = readStreamLines(child.stdout, input.onStdoutLine ?? (() => {}), cap);
    const stderrPromise = new Response(child.stderr).text();
    const [stdout, stderr, status] = await Promise.all([
      stdoutPromise,
      stderrPromise,
      child.status,
    ]);
    return {
      code: status.code,
      stdout,
      stderr,
      canceled: canceled || Boolean(input.signal?.aborted),
    };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);
  }
}

function envFor(provider: LlmProviderRow, kind: CliProviderKind): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(Deno.env.toObject())) env[key] = value;
  const apiKey = provider.api_key?.trim();
  if (kind === "cursor-cli" && apiKey) env.CURSOR_API_KEY = apiKey;
  return env;
}

export async function runCliAgent(options: CliRunOptions): Promise<CliRunResult> {
  const kind = cliKindOf(options.provider);
  if (!kind) throw new Error("Provider ini bukan provider CLI.");
  const config = cliConfigOf(options.provider);
  const timeoutSec = cliTimeoutSec(config);
  const resolved = resolveCliCommand(kind, config);
  if (!resolved.resolved && !config.command) {
    throw new Error(
      kind === "cursor-cli"
        ? "Binary Cursor CLI tidak ditemukan. Instal `cursor-agent` / `agent`, atau isi path binary."
        : "Binary Antigravity CLI tidak ditemukan. Instal `agy`, atau isi path binary.",
    );
  }
  const argv = buildCliArgv({
    kind,
    model: options.provider.model,
    workspace: options.workspace,
    mode: options.mode,
    resumeId: options.resumeId,
    jsonMode: options.jsonMode,
    effort: options.effort,
    timeoutSec,
    config,
    endpoint: options.provider.base_url,
  });
  const prompt = options.prompt.trim();
  if (!prompt) throw new Error("Prompt CLI kosong.");
  argv.push(prompt);

  const state: CliStreamState = { text: "", toolLog: [] };
  const secret = options.provider.api_key;
  const result = await runCommand({
    command: resolved.resolved ?? resolved.command,
    args: argv,
    cwd: options.workspace,
    env: envFor(options.provider, kind),
    timeoutMs: timeoutSec * 1000,
    signal: options.signal,
    onStdoutLine: (line) => {
      const event = parseCliStreamLine(line);
      if (!event) return;
      applyCliStreamEvent(state, event, options.onDelta, options.onToolStep);
    },
  });

  if (result.canceled) {
    return {
      text: state.text,
      sessionId: state.sessionId,
      usage: state.usage,
      toolLog: state.toolLog,
      canceled: true,
      exitCode: result.code,
      stderr: redact(result.stderr, secret),
    };
  }

  const stderr = redact(result.stderr, secret);
  const combinedError = `${state.error ?? ""}\n${stderr}`.trim();
  if (
    options.resumeId && (result.code !== 0 || state.error) && looksLikeResumeFailure(combinedError)
  ) {
    throw new CliResumeError(combinedError.slice(0, 400) || "Sesi CLI tidak bisa dilanjutkan.");
  }
  if (result.code !== 0 && !state.text.trim()) {
    throw new Error(
      `CLI ${kind} gagal (exit ${result.code ?? "?"}): ${
        (state.error || stderr || result.stdout).slice(0, 400)
      }`,
    );
  }
  if (state.error && !state.text.trim()) {
    throw new Error(state.error.slice(0, 400));
  }
  return {
    text: state.text.trim(),
    sessionId: state.sessionId,
    usage: state.usage,
    toolLog: state.toolLog,
    canceled: false,
    exitCode: result.code,
    stderr,
  };
}

export async function runCliAgentWithResumeFallback(
  options: CliRunOptions,
): Promise<CliRunResult> {
  if (!options.resumeId) return await runCliAgent(options);
  try {
    return await runCliAgent(options);
  } catch (error) {
    if (!(error instanceof CliResumeError)) throw error;
    return await runCliAgent({ ...options, resumeId: null });
  }
}

export async function completeCli(
  provider: LlmProviderRow,
  turns: ChatTurn[],
  options: {
    workspace?: string | null;
    signal?: AbortSignal;
    jsonMode?: boolean;
    effort?: CliEffort;
    temperature?: number;
    onDelta?: (delta: string) => void;
  } = {},
): Promise<{ text: string; usage?: LlmUsage }> {
  const result = await runCliAgent({
    provider,
    prompt: flattenTurnsToPrompt(turns, options.jsonMode),
    workspace: options.workspace,
    mode: "plan",
    jsonMode: options.jsonMode,
    effort: options.effort ?? effortFromTemperature(options.temperature),
    signal: options.signal,
    onDelta: options.onDelta,
  });
  if (result.canceled) throw new Error("Permintaan CLI dibatalkan.");
  return { text: result.text, usage: result.usage };
}

function parseModelsOutput(stdout: string): Array<{ id: string; label: string }> {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(asRecord(parsed).models)
      ? asRecord(parsed).models as unknown[]
      : [];
    const out: Array<{ id: string; label: string }> = [];
    for (const item of list) {
      if (typeof item === "string" && item.trim()) {
        out.push({ id: item.trim(), label: item.trim() });
        continue;
      }
      const rec = asRecord(item);
      const id = asString(rec.id) || asString(rec.model) || asString(rec.name);
      if (!id) continue;
      out.push({ id, label: asString(rec.label) || asString(rec.name) || id });
    }
    if (out.length) return out;
  } catch {
    // teks biasa
  }
  const out: Array<{ id: string; label: string }> = [];
  for (const raw of trimmed.split(/\r?\n/)) {
    const line = raw.replace(/^[\s>*-]+/, "").trim();
    if (!line) continue;
    if (/^(available|models?|id|name)\b/i.test(line) && line.split(/\s+/).length <= 3) continue;
    const id = line.split(/\s+/)[0]?.replace(/[,:]$/, "") ?? "";
    if (!id || id.startsWith("#")) continue;
    out.push({ id, label: line });
  }
  return out;
}

export async function listCliProviderModels(input: {
  provider: string;
  command?: string;
  apiKey?: string;
  timeoutSec?: number;
}): Promise<{ models: Array<{ id: string; label: string }>; command: string }> {
  const kind = cliKindOf({ provider: input.provider });
  if (!kind) throw new Error("Provider CLI tidak dikenali.");
  const config = parseCliConfig({ command: input.command });
  const resolved = resolveCliCommand(kind, config);
  if (!resolved.resolved && !config.command) {
    throw new Error("Binary CLI tidak ditemukan.");
  }
  const env = envFor(
    {
      id: "",
      name: "",
      provider: kind,
      model: null,
      base_url: null,
      api_key: input.apiKey ?? null,
      mode: "cli",
      config: "{}",
      created_at: "",
      updated_at: "",
    },
    kind,
  );
  const command = resolved.resolved ?? resolved.command;
  const attempts = kind === "cursor-cli" ? [["models"], ["--list-models"]] : [["models"]];
  let lastError = "";
  for (const args of attempts) {
    const result = await runCommand({
      command,
      args,
      env,
      timeoutMs: (input.timeoutSec ?? 20) * 1000,
    });
    if (result.code === 0) {
      return { models: parseModelsOutput(result.stdout || result.stderr), command };
    }
    lastError = (result.stderr || result.stdout).slice(0, 300);
  }
  throw new Error(lastError || "Gagal membaca daftar model dari CLI.");
}

export async function testCliProvider(cfg: {
  provider?: string;
  command?: string;
  apiKey?: string;
  providerId?: string;
  apiKeyFromStore?: string | null;
}): Promise<TestResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const kind = cliKindOf({ provider: cfg.provider });
  if (!kind) {
    return { ok: false, message: "Provider CLI tidak dikenali.", latencyMs: elapsed() };
  }
  const config = parseCliConfig({ command: cfg.command });
  const resolved = resolveCliCommand(kind, config);
  const binary = resolved.resolved;
  if (!binary) {
    return {
      ok: false,
      message: kind === "cursor-cli"
        ? "Binary Cursor CLI tidak ditemukan (`cursor-agent` / `agent`)."
        : "Binary Antigravity CLI tidak ditemukan (`agy`).",
      latencyMs: elapsed(),
    };
  }
  const apiKey = cfg.apiKey?.trim() || cfg.apiKeyFromStore?.trim() || "";
  const env = envFor(
    {
      id: "",
      name: "",
      provider: kind,
      model: null,
      base_url: null,
      api_key: apiKey || null,
      mode: "cli",
      config: "{}",
      created_at: "",
      updated_at: "",
    },
    kind,
  );
  try {
    const version = await runCommand({
      command: binary,
      args: ["--version"],
      env,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (version.code !== 0 && !version.stdout.trim()) {
      return {
        ok: false,
        message: `CLI tidak merespons --version: ${(version.stderr || "").slice(0, 200)}`,
        latencyMs: elapsed(),
      };
    }
    const versionText = (version.stdout || version.stderr).trim().split(/\r?\n/)[0] ?? "";
    if (kind === "cursor-cli") {
      const status = await runCommand({
        command: binary,
        args: ["status"],
        env,
        timeoutMs: PROBE_TIMEOUT_MS,
      });
      const statusText = (status.stdout || status.stderr).trim().slice(0, 200);
      const loggedIn = status.code === 0 || Boolean(apiKey);
      return {
        ok: loggedIn,
        message: loggedIn
          ? `Cursor CLI siap${versionText ? ` (${versionText})` : ""}.`
          : `Cursor CLI terpasang${versionText ? ` (${versionText})` : ""}, tetapi belum login.`,
        detail: statusText || undefined,
        latencyMs: elapsed(),
      };
    }
    const models = await runCommand({
      command: binary,
      args: ["models"],
      env,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    const ok = models.code === 0 || version.code === 0;
    return {
      ok,
      message: ok
        ? `Antigravity CLI siap${versionText ? ` (${versionText})` : ""}.`
        : `Antigravity CLI gagal: ${(models.stderr || models.stdout).slice(0, 200)}`,
      detail: (models.stdout || models.stderr).trim().slice(0, 200) || undefined,
      latencyMs: elapsed(),
    };
  } catch (error) {
    return {
      ok: false,
      message: `Gagal menjalankan CLI: ${(error as Error).message}`,
      latencyMs: elapsed(),
    };
  }
}
