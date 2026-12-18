/**
 * NEXT-5 (LOCAL-C20B45) — Inline AI edit (`Cmd/Ctrl+K`) + Quick Fix Problems.
 *
 * Helper murni (bisa diuji tanpa Monaco/DOM — `inline-ai-edit.test.ts`):
 * - `inlineEditDiffLines` — hunk Review → baris diff untuk **diff sementara** di
 *   widget inline (belum menulis apa pun ke disk).
 * - `decideInlineEditApply` — kapan hasil yang sudah di-Accept perlu diterapkan
 *   ke buffer Monaco (buffer bisa sudah tersinkron lewat auto-reload VSX-3 atau
 *   berubah karena user mengetik).
 * - `buildProblemFixInstruction` / `buildProblemsFixPrompt` — prompt Quick Fix
 *   yang membawa path, baris, kolom, dan pesan diagnostic.
 * - Store permintaan Quick Fix (`requestInlineQuickFix` / `consumeInlineQuickFix`)
 *   supaya panel Problems bisa membuka widget inline tanpa prop baru ke shell.
 */
import type { PendingHunk } from "@/lib/api";
import type { Problem } from "@/lib/problems";

export interface InlineDiffLine {
  type: " " | "+" | "-" | "…";
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

/** Hunk dari antrean Review → baris diff sementara (hunk dipisah `…`). */
export function inlineEditDiffLines(hunks: readonly PendingHunk[] | null | undefined): InlineDiffLine[] {
  const out: InlineDiffLine[] = [];
  (hunks ?? []).forEach((hunk, index) => {
    if (index > 0) out.push({ type: "…", text: "", oldLine: null, newLine: null });
    for (const line of hunk.lines ?? []) {
      out.push({
        type: line.type,
        text: line.text,
        oldLine: line.oldLine ?? null,
        newLine: line.newLine ?? null,
      });
    }
  });
  return out;
}

/** Ringkasan `+n −n` untuk header widget. */
export function inlineEditSummary(added: number, removed: number): string {
  return `+${Math.max(0, Math.trunc(added))} −${Math.max(0, Math.trunc(removed))}`;
}

export type InlineEditApplyDecision = "apply" | "already" | "diverged";

/**
 * Putuskan apakah hasil yang sudah di-Accept perlu diterapkan ke buffer:
 * - buffer masih sama dengan `before` → terapkan (`apply`);
 * - buffer sudah sama dengan `after` (auto-reload VSX-3 / user menyimpan) → lewati;
 * - buffer sudah berubah lain → jangan timpa (`diverged`); disk tetap sumber benar.
 */
export function decideInlineEditApply(input: {
  current: string;
  before: string;
  after: string;
}): InlineEditApplyDecision {
  if (input.current === input.after) return "already";
  if (input.current === input.before) return "apply";
  return "diverged";
}

function problemLocation(problem: Problem): string {
  return `${problem.path}:${problem.line}:${problem.column}`;
}

function problemLine(problem: Problem): string {
  const source = problem.source ? ` (${problem.source})` : "";
  return `- ${problemLocation(problem)} [${problem.severity}]${source} ${problem.message}`;
}

/** Instruksi satu baris untuk widget inline (path + baris + pesan diagnostic). */
export function buildProblemFixInstruction(problem: Problem): string {
  return `Perbaiki ${problem.severity} di ${problemLocation(problem)}: ${problem.message}`;
}

/** Prompt Quick Fix satu file untuk Build chat (semua diagnostics file itu). */
export function buildProblemsFixPrompt(input: {
  path: string;
  problems: readonly Problem[];
}): string {
  const lines = input.problems.map(problemLine);
  return [
    `Perbaiki masalah (diagnostics) berikut di file \`${input.path}\`.`,
    "",
    "Diagnostics:",
    ...lines,
    "",
    "Baca file dengan read_file bila butuh konteks tambahan, terapkan perbaikan lewat edit_file,",
    "lalu jelaskan singkat apa yang diubah. Jangan mengubah perilaku lain di luar masalah itu.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Permintaan Quick Fix → widget inline (`MonacoViewer` yang mendengarkan).
// ---------------------------------------------------------------------------
export interface InlineQuickFixRequest {
  path: string;
  /** Baris awal rentang yang mau diperbaiki (1-based). */
  line: number;
  /** Baris akhir rentang (default = `line`). */
  endLine?: number;
  /** Instruksi awal di widget inline. */
  instruction: string;
}

const quickFixes = new Map<string, InlineQuickFixRequest>();
const quickFixListeners = new Set<(request: InlineQuickFixRequest) => void>();

/**
 * Minta widget inline dibuka untuk satu masalah. Panel Problems tidak memegang
 * editor maupun state shell, jadi permintaan dititipkan di sini: `MonacoViewer`
 * yang sedang menampilkan `path` itu yang mengambilnya.
 */
export function requestInlineQuickFix(request: InlineQuickFixRequest): void {
  quickFixes.set(request.path, request);
  for (const listener of [...quickFixListeners]) listener(request);
}

export function subscribeInlineQuickFix(
  listener: (request: InlineQuickFixRequest) => void,
): () => void {
  quickFixListeners.add(listener);
  return () => {
    quickFixListeners.delete(listener);
  };
}

/** Ambil (dan hapus) permintaan yang menunggu untuk `path`; `null` bila tidak ada. */
export function consumeInlineQuickFix(path: string): InlineQuickFixRequest | null {
  const request = quickFixes.get(path) ?? null;
  if (request) quickFixes.delete(path);
  return request;
}
