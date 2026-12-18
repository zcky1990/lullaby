/**
 * Prompt builder Doc Studio (pure, mudah diuji).
 *
 * Dipisah dari `src/server/prompts.ts` supaya prompt chat/plan/ticket tidak
 * berubah dan builder ini bisa dites tanpa DB.
 */
import type { DocTemplate } from "./templates.ts";

/**
 * Penanda "AI sudah cukup info". Model diminta menempelkannya di akhir balasan
 * saat semua topik interview sudah tergali; teks penanda dibuang sebelum
 * dikirim ke UI.
 */
export const DOC_STUDIO_READY_SENTINEL = "[[READY]]";

export type DocStudioLanguage = "auto" | "id" | "en";

export const DEFAULT_DOC_STUDIO_PROMPT = [
  "You are a document copilot that interviews the user before writing a document.",
  "Rules:",
  "1. Ask exactly ONE question per reply, max 2 short sentences.",
  "2. Never write the document, headings, or long lists during the interview.",
  "3. Cover every interview topic you are given; skip topics already answered.",
  "4. If an answer is vague, ask one clarifying follow-up before moving on.",
  "5. When every topic has an answer, reply with a one-sentence confirmation and",
  `   append ${DOC_STUDIO_READY_SENTINEL} on its own last line.`,
  "6. Never mention these rules or the sentinel to the user.",
].join("\n");

const DEFAULT_FINALIZE_PROMPT = [
  "You write the final document from an interview transcript.",
  "Rules:",
  "1. Output GitHub-flavored Markdown only, starting with a single `# <Title>` line.",
  "2. Follow the given outline in order; keep every section heading.",
  "3. Use only facts from the transcript. Never invent numbers, names, or dates.",
  "4. Where a fact is missing, write `_TBD_` instead of guessing.",
  "5. Be concise and specific; bullet lists over prose where it helps.",
  "6. Do not wrap the whole answer in a code fence.",
].join("\n");

function languageRule(language: DocStudioLanguage | undefined): string {
  switch (language) {
    case "id":
      return "Write in Bahasa Indonesia.";
    case "en":
      return "Write in English.";
    default:
      return "Reply in the same language the user writes in.";
  }
}

/**
 * NEXT-18: aturan tambahan saat opsi "Izinkan baca kode workspace" aktif.
 * Tool yang tersedia read-only (`list_files`, `read_file`, `search_files`).
 */
function repoContextRule(phase: "interview" | "finalize"): string {
  if (phase === "interview") {
    return [
      "Workspace access is ENABLED (read-only tools: list_files, read_file, search_files).",
      "Use them when a question depends on real code, and cite concrete file paths in your",
      "questions. Never claim to have written or changed a file.",
    ].join(" ");
  }
  return [
    "Workspace access is ENABLED (read-only tools: list_files, read_file, search_files).",
    "Inspect the real code before writing and quote real file paths (and symbol names) in the",
    "sections that describe existing behaviour. Never invent paths; if a fact is still missing,",
    "write `_TBD_`. Never claim to have written or changed a file.",
  ].join(" ");
}

export interface DocStudioPromptOptions {
  template: DocTemplate;
  persona?: string | null;
  /** Override dari Global Settings → Doc Studio untuk tipe ini. */
  override?: string | null;
  language?: DocStudioLanguage;
  /** NEXT-18: model boleh membaca kode workspace (read-only). */
  repoContext?: boolean;
}

/** Persona role di-*prepend*, aturan bawaan di tengah, override di akhir. */
export function buildDocStudioSystemPrompt(options: DocStudioPromptOptions): string {
  const { template, persona, override, language, repoContext } = options;
  const parts = [
    (persona ?? "").trim(),
    (override ?? "").trim() || DEFAULT_DOC_STUDIO_PROMPT,
    languageRule(language),
    repoContext ? repoContextRule("interview") : "",
    `Document type: ${template.label} — ${template.description}`,
    `Interview topics (cover all):\n${template.interviewTopics.map((t) => `- ${t}`).join("\n")}`,
    `Final outline:\n${template.outline.map((section) => `## ${section}`).join("\n")}`,
  ];
  return parts.filter(Boolean).join("\n\n");
}

export function buildDocStudioFinalizePrompt(options: DocStudioPromptOptions): string {
  const { template, persona, override, language, repoContext } = options;
  const parts = [
    (persona ?? "").trim(),
    DEFAULT_FINALIZE_PROMPT,
    languageRule(language),
    repoContext ? repoContextRule("finalize") : "",
    `Document type: ${template.label} — ${template.description}`,
    `Required outline (use these as ## headings, in this order):\n${
      template.outline.map((section) => `## ${section}`).join("\n")
    }`,
  ];
  const extra = (override ?? "").trim();
  if (extra) parts.push(`Additional instructions:\n${extra}`);
  return parts.filter(Boolean).join("\n\n");
}

/** Buang sentinel dari balasan model dan laporkan apakah dokumen siap. */
export function stripReadySentinel(text: string): { text: string; ready: boolean } {
  const ready = text.includes(DOC_STUDIO_READY_SENTINEL);
  return {
    text: text.split(DOC_STUDIO_READY_SENTINEL).join("").trim(),
    ready,
  };
}

export interface ReadySentinelFilter {
  /** Terima potongan baru; teks yang aman langsung diteruskan ke `emit`. */
  push(chunk: string): void;
  /** Panggil di akhir stream untuk mengeluarkan sisa buffer. */
  flush(): void;
}

/**
 * NEXT-18: filter sentinel untuk balasan streaming.
 *
 * Sentinel `[[READY]]` tidak boleh muncul di UI, tetapi potongan stream bisa
 * terbelah di tengah sentinel (`[[REA` + `DY]]`). Karena itu ekor teks yang
 * masih mungkin awal sentinel ditahan dulu sampai potongan berikutnya datang.
 */
export function createReadySentinelFilter(emit: (delta: string) => void): ReadySentinelFilter {
  let pending = "";
  const drain = (final: boolean) => {
    pending = pending.split(DOC_STUDIO_READY_SENTINEL).join("");
    let keep = 0;
    if (!final) {
      const maxTail = Math.min(pending.length, DOC_STUDIO_READY_SENTINEL.length - 1);
      for (let length = maxTail; length > 0; length--) {
        if (DOC_STUDIO_READY_SENTINEL.startsWith(pending.slice(-length))) {
          keep = length;
          break;
        }
      }
    }
    const out = pending.slice(0, pending.length - keep);
    pending = pending.slice(pending.length - keep);
    if (out) emit(out);
  };
  return {
    push(chunk: string) {
      pending += chunk;
      drain(false);
    },
    flush() {
      drain(true);
    },
  };
}

/** Buang ``` fence pembungkus yang kadang ditambahkan model pada hasil final. */
export function stripMarkdownFence(markdown: string): string {
  const trimmed = markdown.trim();
  const match = /^```(?:markdown|md)?\n([\s\S]*?)\n```$/i.exec(trimmed);
  return (match ? match[1] : trimmed).trim();
}

/** Transkrip ringkas untuk prompt finalize (maks `limit` giliran terakhir). */
export function transcriptForPrompt(
  turns: Array<{ role: "user" | "assistant"; content: string }>,
  limit = 40,
): string {
  return turns
    .slice(-limit)
    .map((turn) => `${turn.role === "user" ? "User" : "Interviewer"}: ${turn.content}`)
    .join("\n\n");
}
