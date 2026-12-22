const MAX_PREVIEW = 240;
const MAX_MESSAGE = 20_000;
const MAX_TITLE = 80;

const WRAPPER_TAGS = [
  "user_info",
  "timestamp",
  "system_reminder",
  "message_address",
  "git_status",
  "agent_transcripts",
  "rules",
  "always_applied_workspace_rules",
  "always_applied_workspace_rule",
  "user_rules",
  "user_rule",
  "available_subagent_types",
  "available_subagent_models",
  "agent_skills",
  "available_skills",
  "agent_skill",
  "dynamic_tool_catalog",
  "dynamic_tool_namespaces",
  "open_and_recently_viewed_files",
  "communication",
  "citing_code",
  "terminal_files_information",
  "browser_verification",
  "attached_files",
  "image_files",
  "additional_data",
  "current_file",
];

export function clip(text: string, max: number): string {
  const value = text.replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

export function clipMessage(text: string): string {
  if (text.length <= MAX_MESSAGE) return text;
  return `${text.slice(0, MAX_MESSAGE)}\n…`;
}

function stripKnownWrappers(text: string): string {
  let out = text;
  for (const tag of WRAPPER_TAGS) {
    const pattern = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, "gi");
    let previous = "";
    while (out !== previous) {
      previous = out;
      out = out.replace(pattern, "");
    }
  }
  return out;
}

function lastLabeledBlock(text: string, label: string): string | null {
  const needle = `\n${label}`;
  const index = text.toLowerCase().lastIndexOf(needle);
  if (index < 0) return null;
  const rest = text.slice(index + needle.length).replace(/^[:\s]*/, "").trim();
  return rest || null;
}

function stripAppBoilerplate(text: string): string {
  if (/Additional instructions from the application:/i.test(text)) {
    const runtime = text.toLowerCase().lastIndexOf("runtime note:");
    if (runtime >= 0) {
      const after = text.slice(runtime);
      const split = after.search(/\n\s*\n/);
      if (split >= 0) {
        const rest = after.slice(split).trim();
        if (rest) return rest;
      }
    }
    const labeled = lastLabeledBlock(text, "user:");
    if (labeled) return labeled;
    const parts = text.trim().split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
    const last = parts.at(-1) ?? text;
    if (last && !/^additional instructions from the application:/i.test(last)) return last;
  }
  if (/You are in PLAN mode/i.test(text)) {
    const labeled = lastLabeledBlock(text, "user:");
    if (labeled) return labeled;
  }
  return text;
}

export function isNoiseUserText(text: string): boolean {
  const value = text.replace(/\s+/g, " ").trim();
  if (!value) return true;
  if (/^\[t0u\]$/i.test(value)) return true;
  if (/^available subagent_types\b/i.test(value)) return true;
  if (/^the rules section has a number of/i.test(value)) return true;
  if (/^you are an ai coding assistant\b/i.test(value)) return true;
  if (/^you are in plan mode\b/i.test(value)) return true;
  if (/^additional instructions from the application:/i.test(value)) return true;
  return false;
}

export function extractUserQuery(text: string): string {
  const match = text.match(/<user_query>\s*([\s\S]*?)\s*<\/user_query>/i);
  const source = match?.[1] ?? text;
  const cleaned = stripAppBoilerplate(stripKnownWrappers(source))
    .replace(/^\[[^\]]+\]\s*/g, "")
    .trim();
  return isNoiseUserText(cleaned) ? "" : cleaned;
}

export function workspaceFromUserInfo(text: string): string | null {
  const match = text.match(/Workspace Path:\s*(.+)/i);
  const path = match?.[1]?.trim();
  return path || null;
}

export function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === "string") {
      parts.push(item);
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const row = item as { type?: unknown; text?: unknown };
    if (typeof row.text === "string" && (row.type === undefined || row.type === "text")) {
      parts.push(row.text);
    }
  }
  return parts.join("\n");
}

export function titleFromText(text: string, fallback: string): string {
  const cleaned = extractUserQuery(text).replace(/<\/?[a-z0-9_-]+>/gi, " ");
  const line = cleaned.split("\n").map((part) => part.trim()).find(Boolean);
  if (!line) return fallback;
  return clip(line, MAX_TITLE);
}

export function previewFromText(text: string): string {
  return clip(extractUserQuery(text), MAX_PREVIEW);
}

export function toIso(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1_000_000_000_000 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && /^\d+$/.test(value.trim())) return toIso(numeric);
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}
