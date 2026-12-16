export type CanonicalTicketColumn =
  | "Backlog"
  | "To Do"
  | "In Progress"
  | "Test"
  | "Done";

const CANONICAL: { title: CanonicalTicketColumn; matcher: RegExp }[] = [
  { title: "Backlog", matcher: /backlog|icebox/i },
  { title: "To Do", matcher: /to ?do|todo|open|new|selected|refine/i },
  { title: "In Progress", matcher: /progress|doing|develop|implement/i },
  { title: "Test", matcher: /test|qa|review|verify|staging|uat/i },
  { title: "Done", matcher: /done|complete|closed|resolve|finish|release|deploy/i },
];

export function canonicalTicketColumn(status?: string | null): string {
  if (!status) return "Backlog";
  for (const column of CANONICAL) {
    if (column.matcher.test(status)) return column.title;
  }
  return status;
}

/**
 * Apakah string ini salah satu kolom kanonik?
 *
 * Dipakai provider eksternal (mis. Linear, PROD-6) untuk tahu apakah status
 * hasil mapping sudah dikenali, atau perlu fallback ke tipe state provider.
 */
export function isCanonicalTicketColumn(value?: string | null): value is CanonicalTicketColumn {
  return CANONICAL.some((column) => column.title === value);
}

export function isTodoToInProgress(fromStatus: string, toStatus: string): boolean {
  return canonicalTicketColumn(fromStatus) === "To Do" &&
    canonicalTicketColumn(toStatus) === "In Progress";
}

/** Key tampilan tiket lokal: `jira_key` (bila sudah synced) atau `LOCAL-xxxxxx`. */
export function ticketKeyOf(row: { id: string; jira_key?: string | null }): string {
  return row.jira_key ?? `LOCAL-${row.id.slice(0, 6).toUpperCase()}`;
}

export function buildAutoBuildPrompt(input: {
  key: string;
  summary: string;
  description?: string;
}): string {
  const lines = [
    `Kerjakan tiket ${input.key}: ${input.summary}`,
    "",
  ];
  const description = input.description?.trim();
  if (description) {
    lines.push(description, "");
  }
  lines.push(
    "Implementasikan perubahan di workspace project ini. Jelaskan singkat apa yang kamu ubah.",
  );
  return lines.join("\n");
}

/**
 * Kebalikan `buildAutoBuildPrompt`: ambil key tiket dari baris pertama prompt
 * (`Kerjakan tiket LOCAL-721787: <summary>`).
 *
 * Dipakai PROD-5 supaya run auto-build bisa dikenali tanpa field tambahan di
 * request chat — prompt-nya memang sudah membawa key tiket.
 */
export function ticketKeyFromPrompt(text?: string | null): string | undefined {
  const match = /^\s*Kerjakan tiket\s+([A-Za-z][A-Za-z0-9_]*-\d+)\s*:/m.exec(text ?? "");
  return match?.[1];
}

/** Key tiket milik sebuah run: field eksplisit dulu, lalu prompt auto-build. */
export function ticketKeyForRun(input: {
  ticketKey?: string | null;
  prompt?: string | null;
}): string | undefined {
  const explicit = input.ticketKey?.trim();
  if (explicit) return explicit;
  return ticketKeyFromPrompt(input.prompt);
}

/* ------------------------------------------------------------------ *
 * PROD-5 — automation penuh: transisi status setelah Build + Review.
 *
 * Semua keputusan ada di sini (pure) supaya matriksnya bisa diuji tanpa
 * DB/LLM: `test/automation-status.test.ts`.
 * ------------------------------------------------------------------ */

/** Label yang menandai tiket tidak punya langkah test → target langsung `Done`. */
const SKIP_TEST_LABELS: ReadonlySet<string> = new Set([
  "no-test",
  "no_test",
  "skip-test",
  "skip_test",
  "tanpa-test",
  "tanpa_test",
]);

const SKIP_TEST_PATTERN = /\b(no[- ]?test|skip[- ]?test|tanpa test|tidak perlu test|no qa)\b/i;

/**
 * Apakah tiket punya langkah test (QA/verifikasi)?
 *
 * Default `true` → tiket mendarat di kolom **Test**. `false` (label
 * `no-test`/`skip-test`/`tanpa-test` atau deskripsi menyebut "tanpa test" /
 * "no test") → tiket langsung ke **Done**.
 */
export function hasTestStep(input: {
  labels?: readonly string[] | null;
  description?: string | null;
}): boolean {
  const labels = (input.labels ?? []).map((label) => label.trim().toLowerCase());
  if (labels.some((label) => SKIP_TEST_LABELS.has(label))) return false;
  if (SKIP_TEST_PATTERN.test(input.description ?? "")) return false;
  return true;
}

/** Hasil review sebuah run Build. */
export type ReviewOutcome = "accepted" | "rejected" | "pending" | "cancelled";

/** Petakan state run → hasil review (dipakai hook `agent.ts` / `review.ts`). */
export function reviewOutcomeOf(input: {
  cancelled?: boolean;
  /** Jumlah perubahan yang belum diputuskan di tab Review. */
  pendingChanges?: number;
  /** true bila ada hunk yang ditolak pengguna. */
  rejected?: boolean;
}): ReviewOutcome {
  if (input.cancelled) return "cancelled";
  if ((input.pendingChanges ?? 0) > 0) return "pending";
  if (input.rejected) return "rejected";
  return "accepted";
}

export interface AutoTransitionInput {
  /** Global Settings → Automation → `autoTransitionAfterBuild`. */
  enabled: boolean;
  mode: "plan" | "build";
  outcome: ReviewOutcome;
  /** Status tiket sekarang (bebas: dipetakan lewat `canonicalTicketColumn`). */
  currentStatus?: string | null;
  /** Perubahan yang belum diputuskan di Review (guard kedua selain `outcome`). */
  pendingChanges?: number;
  /** false = tiket tanpa langkah test → langsung `Done`. */
  hasTestStep?: boolean;
}

export type AutoTransitionDecision =
  | { action: "none"; reason: string }
  | { action: "transition"; from: CanonicalTicketColumn; to: "Test" | "Done"; reason: string };

/**
 * Matriks keputusan transisi otomatis.
 *
 * Guard (berurutan): setting off → bukan Build → run dibatalkan → review belum
 * selesai → review ditolak → status sekarang bukan In Progress (idempotent).
 */
export function decideAutoTransition(input: AutoTransitionInput): AutoTransitionDecision {
  if (!input.enabled) return { action: "none", reason: "setting_off" };
  if (input.mode !== "build") return { action: "none", reason: "not_build" };
  if (input.outcome === "cancelled") return { action: "none", reason: "run_cancelled" };
  if ((input.pendingChanges ?? 0) > 0 || input.outcome === "pending") {
    return { action: "none", reason: "review_pending" };
  }
  if (input.outcome === "rejected") return { action: "none", reason: "review_rejected" };

  const from = canonicalTicketColumn(input.currentStatus) as CanonicalTicketColumn;
  if (from !== "In Progress") return { action: "none", reason: "status_not_in_progress" };

  return {
    action: "transition",
    from,
    to: input.hasTestStep === false ? "Done" : "Test",
    reason: "build_and_review_accepted",
  };
}
