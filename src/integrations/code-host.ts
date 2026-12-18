import type { CodeHostProvider } from "../config/schema.ts";
import type { TestResult } from "./http.ts";

/**
 * NEXT-8 (`LOCAL-5E7F94`) — abstraksi code hosting bersama.
 *
 * GitHub (`github.ts`), GitLab (`gitlab.ts`), dan Bitbucket (`bitbucket.ts`)
 * semuanya bicara lewat interface ini supaya route PR (`github-pr.ts`),
 * Automation (`auto_open_pr_after_review`), dan PR Inbox di UI tidak perlu tahu
 * provider mana yang aktif.
 *
 * Semua method mengembalikan **hasil terstruktur** (`CodeHostResult<T>`) dan
 * tidak pernah melempar error mentah — kegagalan jaringan, token kosong, dan
 * status HTTP non-2xx dipetakan jadi `{ ok: false, status?, error, detail? }`
 * yang bisa langsung ditampilkan di UI.
 */

export interface CodeHostFailure {
  ok: false;
  status?: number;
  error: string;
  detail?: string;
}

export interface CodeHostSuccess<T> {
  ok: true;
  status: number;
  data: T;
}

export type CodeHostResult<T> = CodeHostSuccess<T> | CodeHostFailure;

export interface CodeHostPullRequest {
  /** Nomor PR (GitHub/Bitbucket) atau `iid` MR (GitLab). */
  number: number;
  /** URL yang dibuka di browser (dipakai sebagai `pr_url`). */
  url: string;
  title: string;
  state: string;
  draft: boolean;
  merged: boolean;
  head: string;
  base: string;
  createdAt: string;
  updatedAt: string;
}

export type CodeHostChecksState = "success" | "failure" | "pending" | "none";

export interface CodeHostChecks {
  state: CodeHostChecksState;
  total: number;
  passed: number;
  failed: number;
  pending: number;
}

export interface CodeHostPullRequestDetail extends CodeHostPullRequest {
  mergeable: boolean | null;
  mergeableState: string;
  checks: CodeHostChecks;
}

export interface CodeHostCreatePullRequestInput {
  title: string;
  body?: string;
  head: string;
  base: string;
  draft?: boolean;
}

export interface CodeHostListOptions {
  head?: string;
  state?: "open" | "closed" | "all";
  limit?: number;
}

export type CodeHostMergeMethod = "merge" | "squash" | "rebase";

export interface CodeHostMergeInput {
  method?: CodeHostMergeMethod;
  commitTitle?: string;
  commitMessage?: string;
  /** Head SHA yang diharapkan (409 bila branch sudah bergerak). */
  sha?: string;
}

export interface CodeHostMergeResult {
  merged: boolean;
  message: string;
  sha: string;
}

export interface CodeHostPullRequestComment {
  id: number;
  /** `review` = komentar inline pada diff, `issue` = komentar percakapan. */
  kind: "review" | "issue";
  author: string;
  body: string;
  /** Path file (komentar review) — kosong untuk komentar percakapan. */
  path: string;
  line: number | null;
  /** Potongan diff di sekitar komentar (`diff_hunk`). */
  diffHunk: string;
  createdAt: string;
  url: string;
  inReplyTo: number | null;
}

export interface CodeHostCheckAnnotation {
  path: string;
  message: string;
  title: string;
  level: string;
  line: number;
}

export interface CodeHostCheckRunDetail {
  id: number;
  name: string;
  status: string;
  conclusion: string;
  url: string;
  detailsUrl: string;
  title: string;
  summary: string;
  /** Log teks (dipotong ±4000 karakter). */
  text: string;
  annotations: CodeHostCheckAnnotation[];
}

export interface CodeHostChecksReport {
  checks: CodeHostChecks;
  mergeable: boolean | null;
  mergeableState: string;
  /** Check/job yang gagal (detail + log ikut diambil). */
  failed: CodeHostCheckRunDetail[];
}

/** Interface yang diimplementasikan setiap provider code hosting. */
export interface CodeHostIntegration {
  provider: CodeHostProvider;
  /** Nama tampilan provider ("GitHub" / "GitLab" / "Bitbucket"). */
  label: string;
  /** Jenis permintaan: `PR` (GitHub/Bitbucket) atau `MR` (GitLab). */
  requestKind: "PR" | "MR";
  /** `true` bila token + repo/project sudah terisi. */
  isReady(): boolean;
  /** Pesan konfigurasi yang kurang (null = siap). */
  configError(): string | null;
  defaultBranch(): string;
  createPullRequest(
    input: CodeHostCreatePullRequestInput,
  ): Promise<CodeHostResult<CodeHostPullRequest>>;
  getPullRequest(
    number: number,
    options?: { checks?: boolean },
  ): Promise<CodeHostResult<CodeHostPullRequestDetail>>;
  listPullRequests(options?: CodeHostListOptions): Promise<CodeHostResult<CodeHostPullRequest[]>>;
  listPullRequestsWithChecks(
    options?: CodeHostListOptions & { checks?: boolean },
  ): Promise<CodeHostResult<CodeHostPullRequestDetail[]>>;
  mergePullRequest(
    number: number,
    input?: CodeHostMergeInput,
  ): Promise<CodeHostResult<CodeHostMergeResult>>;
  listPullRequestComments(number: number): Promise<CodeHostResult<CodeHostPullRequestComment[]>>;
  getPullRequestChecksReport(number: number): Promise<CodeHostResult<CodeHostChecksReport>>;
  testConnection(): Promise<TestResult>;
}

export function emptyChecks(): CodeHostChecks {
  return { state: "none", total: 0, passed: 0, failed: 0, pending: 0 };
}

export interface CodeHostCheckCounts {
  passed: number;
  failed: number;
  pending: number;
}

/** Ringkas hitungan check jadi satu state gabungan (`success`/`failure`/…). */
export function checksFromCounts(counts: CodeHostCheckCounts): CodeHostChecks {
  const total = counts.passed + counts.failed + counts.pending;
  const checks: CodeHostChecks = {
    state: "none",
    total,
    passed: counts.passed,
    failed: counts.failed,
    pending: counts.pending,
  };
  if (total === 0) checks.state = "none";
  else if (checks.failed > 0) checks.state = "failure";
  else if (checks.pending > 0) checks.state = "pending";
  else checks.state = "success";
  return checks;
}

export function emptyChecksReport(
  mergeable: boolean | null = null,
  mergeableState = "unknown",
): CodeHostChecksReport {
  return { checks: emptyChecks(), mergeable, mergeableState, failed: [] };
}

/** Nomor PR/MR valid (`> 0`, integer). */
export function normalizeRequestNumber(value: number): number | null {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number) || number <= 0) return null;
  return number;
}

/** Batasi `limit` daftar PR ke rentang wajar 1–100 (default 10). */
export function normalizeLimit(value: number | undefined): number {
  return Math.min(Math.max(Math.trunc(Number(value ?? 10)) || 10, 1), 100);
}
