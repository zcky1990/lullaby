/**
 * Helper murni untuk PR Inbox (NEXT-7 · LOCAL-95E5B8).
 *
 * Dipisah dari komponen (`components/git/GitPrInbox.tsx`) supaya prompt aksi
 * AI dan pemetaan status CI bisa diuji tanpa render React.
 */
import type {
  GithubChecksSummary,
  GithubCheckRunDetail,
  GithubPullRequestRow,
  GithubReviewComment,
} from "@/lib/github-pr-api";

const MAX_PROMPT_CHARS = 12_000;
const MAX_COMMENT_BODY = 1_200;
const MAX_COMMENT_HUNK = 1_200;
const MAX_CHECK_TEXT = 2_500;

export type CiBadgeState = "passed" | "failed" | "pending" | "none";

/** `checks.state` GitHub (`success`/`failure`/…) → label UI (`passed`/`failed`/…). */
export function ciBadgeState(checks: GithubChecksSummary | undefined): CiBadgeState {
  switch (checks?.state) {
    case "success":
      return "passed";
    case "failure":
      return "failed";
    case "pending":
      return "pending";
    default:
      return "none";
  }
}

export function ciBadgeKey(checks: GithubChecksSummary | undefined): string {
  return `git.pr.inbox.ci.${ciBadgeState(checks)}`;
}

export type MergeableBadge = "clean" | "conflict" | "blocked" | "unknown";

export function mergeableBadge(pr: GithubPullRequestRow): MergeableBadge {
  if (pr.mergeable === true) return "clean";
  if (pr.mergeable === false) return "conflict";
  if (pr.mergeableState && pr.mergeableState !== "unknown") return "blocked";
  return "unknown";
}

export function mergeableBadgeKey(pr: GithubPullRequestRow): string {
  return `git.pr.inbox.mergeable.${mergeableBadge(pr)}`;
}

/** Cabang bisa di-merge: belum merged, `mergeable` true, CI tidak merah. */
export function canMergePullRequest(pr: GithubPullRequestRow): boolean {
  if (pr.merged || pr.state !== "open") return false;
  if (pr.mergeable !== true) return false;
  return ciBadgeState(pr.checks) !== "failed";
}

export interface PrMergeDetail {
  mergeable: boolean | null;
  mergeableState: string;
}

/**
 * Timpa `mergeable`/`mergeableState` baris daftar dengan nilai dari detail PR
 * (`GET /github/pulls/:n/checks`).
 *
 * `GET /repos/:org/:repo/pulls` (daftar) sering mengembalikan `mergeable: null`
 * karena GitHub menghitungnya asinkron; hanya detail yang memberi nilai
 * sebenarnya. Tanpa ini tombol Merge tetap terkunci (`canMergePullRequest`
 * butuh `mergeable === true`) walau PR sudah bersih.
 */
export function applyMergeDetail(
  pr: GithubPullRequestRow,
  detail: PrMergeDetail | undefined,
  checks?: GithubChecksSummary,
): GithubPullRequestRow {
  return {
    ...pr,
    mergeable: typeof detail?.mergeable === "boolean" ? detail.mergeable : pr.mergeable,
    mergeableState: detail?.mergeableState || pr.mergeableState,
    checks: checks ?? pr.checks,
  };
}

const CLIP_MARKER = "\n…(dipotong)";

function clip(text: string, max: number): string {
  const trimmed = (text ?? "").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - CLIP_MARKER.length))}${CLIP_MARKER}`;
}

function commentLocation(comment: GithubReviewComment): string {
  if (!comment.path) return comment.kind === "review" ? "(diff)" : "(percakapan)";
  return comment.line === null ? comment.path : `${comment.path}:${comment.line}`;
}

/**
 * Prompt Build chat untuk aksi **"Tangani komentar dengan AI"**.
 *
 * Sengaja TIDAK diawali `Kerjakan tiket <KEY>:` supaya server tidak mengira
 * ini run tiket (`ticketKeyFromPrompt`) dan menjalankan automation PROD-5.
 */
export function buildReviewCommentsPrompt(input: {
  number: number;
  title: string;
  head?: string;
  comments: GithubReviewComment[];
}): string {
  const lines = [
    `Tangani komentar review pada PR #${input.number}: ${input.title}`,
    "",
  ];
  if (input.head) lines.push(`Branch PR: ${input.head}`, "");

  lines.push(`Komentar review (${input.comments.length}):`);
  input.comments.forEach((comment, index) => {
    lines.push(
      `${index + 1}. [${comment.kind}] ${commentLocation(comment)}${
        comment.author ? ` — @${comment.author}` : ""
      }`,
    );
    const body = clip(comment.body, MAX_COMMENT_BODY);
    if (body) lines.push(...body.split("\n").map((line) => `   ${line}`));
    if (comment.diffHunk) {
      lines.push("   ```diff");
      lines.push(...clip(comment.diffHunk, MAX_COMMENT_HUNK).split("\n").map((line) => `   ${line}`));
      lines.push("   ```");
    }
  });

  lines.push(
    "",
    "Terapkan perubahan yang diminta komentar tersebut di workspace project ini, " +
      "lalu jelaskan singkat apa yang kamu ubah.",
  );
  return clip(lines.join("\n"), MAX_PROMPT_CHARS);
}

/** Prompt Build chat untuk aksi **"Analisis & perbaiki CI gagal"**. */
export function buildFailedChecksPrompt(input: {
  number: number;
  title: string;
  head?: string;
  failed: GithubCheckRunDetail[];
}): string {
  const lines = [
    `Analisis dan perbaiki CI yang gagal pada PR #${input.number}: ${input.title}`,
    "",
  ];
  if (input.head) lines.push(`Branch PR: ${input.head}`, "");

  lines.push(`Check yang gagal (${input.failed.length}):`);
  input.failed.forEach((run, index) => {
    lines.push(`${index + 1}. ${run.name} (${run.conclusion || run.status || "gagal"})`);
    if (run.title) lines.push(`   ${clip(run.title, 300)}`);
    if (run.summary) {
      lines.push(...clip(run.summary, MAX_COMMENT_BODY).split("\n").map((line) => `   ${line}`));
    }
    if (run.text) {
      lines.push("   ```");
      lines.push(...clip(run.text, MAX_CHECK_TEXT).split("\n").map((line) => `   ${line}`));
      lines.push("   ```");
    }
    for (const note of run.annotations ?? []) {
      lines.push(
        `   - ${note.path}${note.line ? `:${note.line}` : ""}: ${
          note.message || note.title
        }`,
      );
    }
    if (run.detailsUrl) lines.push(`   Detail: ${run.detailsUrl}`);
  });

  lines.push(
    "",
    "Cari akar masalahnya, perbaiki di workspace project ini, lalu jelaskan singkat " +
      "apa yang kamu ubah.",
  );
  return clip(lines.join("\n"), MAX_PROMPT_CHARS);
}
