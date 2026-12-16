/**
 * Saran pesan commit dari diff git (satu kali `chat/completions`, tanpa tool).
 *
 * Modul pure + satu panggilan LLM, dipisah dari route
 * (`src/server/routes/git-commit-message.ts`) supaya bisa diuji tanpa HTTP.
 * Prompt bisa di-override lewat `app_settings.commit_message_prompt` (pola sama
 * seperti `breakdown_prompt` di `src/tickets/breakdown.ts`).
 */
import { getAppSetting, type LlmProviderRow } from "../db/db.ts";
import { checkGitRepository, getStatus, runGit } from "../integrations/git.ts";
import { complete, VARIANT_TEMPERATURE } from "./chat/llm.ts";
import type { ChatTurn } from "./chat/types.ts";

export const COMMIT_MESSAGE_PROMPT_KEY = "commit_message_prompt";

export const DEFAULT_COMMIT_MESSAGE_PROMPT = [
  "Kamu menulis pesan commit git dari diff yang diberikan.",
  "Jawab HANYA dengan pesan commit: tanpa penjelasan, tanpa pagar kode, tanpa tanda kutip.",
  "Baris pertama = ringkasan imperatif maksimal 72 karakter memakai Conventional Commits",
  "(feat|fix|docs|refactor|test|chore|perf|style|build|ci) + scope opsional,",
  'contoh: "feat(git): tambah saran pesan commit".',
  "Bila perubahan cukup besar, tambahkan satu baris kosong lalu 1-3 poin body singkat",
  "(alasan perubahan, bukan daftar file).",
  "Pakai bahasa yang sama dengan pesan commit repo bila terlihat, selain itu Bahasa Indonesia.",
].join(" ");

const MAX_DIFF_CHARS = 8_000;
const MAX_SUGGESTION_CHARS = 2_000;

export async function readCommitMessagePrompt(): Promise<string> {
  const stored = (await getAppSetting(COMMIT_MESSAGE_PROMPT_KEY))?.trim();
  return stored || DEFAULT_COMMIT_MESSAGE_PROMPT;
}

export function truncateCommitDiff(text: string, max = MAX_DIFF_CHARS): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max)}\n\n…(diff truncated)`;
}

export interface CommitSuggestionContext {
  branch: string;
  /** Baris `git status --porcelain` yang sudah diberi label (staged/unstaged/new). */
  files: string[];
  diff: string;
  /** true = diff dari index (`git diff --cached`), false = working tree. */
  staged: boolean;
}

export type CommitContextResult =
  | { ok: true; context: CommitSuggestionContext }
  | { ok: false; error: string; message: string };

/**
 * Kumpulkan konteks perubahan workspace: daftar file + diff.
 *
 * Diff yang dipakai adalah **staged** (`--cached`) karena itulah yang akan
 * di-commit; bila index kosong fallback ke diff working tree supaya tombol saran
 * tetap berguna sebelum file di-stage. Workspace tanpa perubahan sama sekali
 * ditolak (`no_changes`) agar tidak memanggil LLM tanpa bahan.
 */
export async function collectCommitSuggestionContext(
  workspace: string,
): Promise<CommitContextResult> {
  const check = await checkGitRepository(workspace);
  if (!check.ok) {
    return {
      ok: false,
      error: "git_unavailable",
      message: check.error ?? "Workspace bukan git repository.",
    };
  }
  const cwd = check.cwd;
  const status = await getStatus(cwd);
  const files = [
    ...status.staged.map((file) => `  staged   ${file.status.trim() || "M"} ${file.path}`),
    ...status.unstaged.map((file) => `  unstaged ${file.status.trim() || "M"} ${file.path}`),
    ...status.untracked.map((file) => `  new      ?? ${file.path}`),
  ];

  const stagedDiff = (await runGit(cwd, ["diff", "--cached", "--no-color"])).stdout;
  const hasStagedDiff = stagedDiff.trim().length > 0;
  let diff = stagedDiff;
  if (!hasStagedDiff) {
    diff = (await runGit(cwd, ["diff", "--no-color"])).stdout;
  }

  if (files.length === 0 && !diff.trim()) {
    return { ok: false, error: "no_changes", message: "Tidak ada perubahan untuk diringkas." };
  }

  return {
    ok: true,
    context: {
      branch: status.branch,
      files,
      diff: truncateCommitDiff(diff),
      staged: hasStagedDiff,
    },
  };
}

/** System prompt + konteks repo/diff sebagai satu giliran user. */
export function buildCommitSuggestionTurns(
  prompt: string,
  context: CommitSuggestionContext,
): ChatTurn[] {
  const parts = [
    `Branch: ${context.branch}`,
    `Diff source: ${context.staged ? "staged (index)" : "working tree"}`,
    context.files.length
      ? `Changed files:\n${context.files.join("\n")}`
      : "Changed files: (hanya diff, status tidak terbaca)",
  ];
  if (context.diff) parts.push(`## Diff\n\`\`\`diff\n${context.diff}\n\`\`\``);
  else parts.push("## Diff\n(tidak ada diff teks — kemungkinan file baru/untracked)");

  return [{ role: "system", content: prompt }, { role: "user", content: parts.join("\n\n") }];
}

/**
 * Bersihkan jawaban LLM menjadi pesan commit siap pakai: buang pagar kode,
 * label pembuka ("Commit message:"), dan kutip pembungkus. `null` bila kosong.
 */
export function parseCommitSuggestion(text: string): string | null {
  let clean = String(text ?? "").trim();
  if (!clean) return null;

  const fenced = /^```[a-zA-Z]*\n([\s\S]*?)\n?```$/.exec(clean);
  if (fenced) clean = fenced[1].trim();
  clean = clean.replace(/^(?:commit message|pesan commit|message)\s*:\s*/i, "").trim();

  const quote = clean[0];
  if ((quote === '"' || quote === "'" || quote === "`") && clean.length > 1) {
    if (clean.endsWith(quote)) clean = clean.slice(1, -1).trim();
  }

  if (!clean) return null;
  return clean.slice(0, MAX_SUGGESTION_CHARS).trimEnd();
}

export type SuggestCommitMessageResult =
  | { ok: true; message: string; staged: boolean }
  | { ok: false; error: string; detail: string };

export async function suggestCommitMessage(input: {
  workspace: string;
  provider: LlmProviderRow;
  variant?: keyof typeof VARIANT_TEMPERATURE;
}): Promise<SuggestCommitMessageResult> {
  const collected = await collectCommitSuggestionContext(input.workspace);
  if (!collected.ok) return { ok: false, error: collected.error, detail: collected.message };

  const prompt = await readCommitMessagePrompt();
  const turns = buildCommitSuggestionTurns(prompt, collected.context);
  const temperature = VARIANT_TEMPERATURE[input.variant ?? "low"];
  const result = await complete(input.provider, turns, [], temperature, 400);
  const message = parseCommitSuggestion(result.text);
  if (!message) {
    return {
      ok: false,
      error: "suggestion_failed",
      detail: "Model tidak mengembalikan pesan commit yang bisa dibaca.",
    };
  }
  return { ok: true, message, staged: collected.context.staged };
}
