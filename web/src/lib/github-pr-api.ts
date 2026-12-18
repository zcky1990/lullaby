/**
 * Klien API alur PR GitHub (PROD-4 · LOCAL-82B8E0).
 *
 * Server: `src/server/routes/github-pr.ts`
 * ```
 * POST /api/projects/:id/github/pull-request          → buat PR
 * GET  /api/projects/:id/github/pull-request?number=12 → status + mergeable + checks
 * ```
 * PR Inbox (NEXT-7) menambah: `GET /github/pulls`, `POST /github/pulls/:n/merge`,
 * `POST /github/pulls/:n/checkout`, `GET /github/pulls/:n/comments`,
 * `GET /github/pulls/:n/checks`.
 * Token GitHub diambil server dari integrasi project, jadi modul ini tidak
 * pernah memegang secret.
 */

export interface GithubPullRequestInfo {
  number: number;
  url: string;
  title: string;
  state: string;
  draft: boolean;
  merged: boolean;
  head: string;
  base: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface GithubChecksSummary {
  state: "success" | "failure" | "pending" | "none";
  total: number;
  passed: number;
  failed: number;
  pending: number;
}

export interface GithubPullRequestDetail extends GithubPullRequestInfo {
  mergeable: boolean | null;
  mergeableState: string;
  checks: GithubChecksSummary;
}

export interface CreatePullRequestPayload {
  title?: string;
  body?: string;
  head?: string;
  base?: string;
  draft?: boolean;
  /** Satu kali `chat/completions` untuk judul/body dari `git diff`. */
  generate?: boolean;
  providerId?: string;
  /** Tiket lokal yang deskripsinya diberi tautan PR (opsional). */
  ticketId?: string;
}

export interface CreatePullRequestResult {
  ok: true;
  pullRequest: GithubPullRequestInfo;
  pr_url: string;
  generated: boolean;
  ticket?: { id: string; key: string; updated: boolean };
}

function errorMessage(data: unknown, status: number): string {
  const payload = data as { error?: string; detail?: unknown } | null;
  const message = payload?.error ?? `HTTP ${status}`;
  const detail = typeof payload?.detail === "string" ? payload.detail : "";
  return detail && !message.includes(detail) ? `${message} — ${detail}` : message;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(errorMessage(data, res.status));
  return data as T;
}

export function createGithubPullRequest(
  projectId: string,
  payload: CreatePullRequestPayload,
): Promise<CreatePullRequestResult> {
  return requestJson<CreatePullRequestResult>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pull-request`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function fetchGithubPullRequest(
  projectId: string,
  number: number,
): Promise<{ ok: true; pullRequest: GithubPullRequestDetail }> {
  return requestJson<{ ok: true; pullRequest: GithubPullRequestDetail }>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pull-request?number=${number}`,
  );
}

export function listGithubPullRequests(
  projectId: string,
  head?: string,
): Promise<{ ok: true; pullRequests: GithubPullRequestInfo[] }> {
  const query = head ? `?head=${encodeURIComponent(head)}` : "";
  return requestJson<{ ok: true; pullRequests: GithubPullRequestInfo[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pull-request${query}`,
  );
}

/* -------------------------------------------------------------------------- *
 * NEXT-7 (`LOCAL-95E5B8`) — PR Inbox: daftar PR + CI, merge, checkout,
 * komentar review, dan log check-run yang gagal.
 * -------------------------------------------------------------------------- */

export type GithubMergeMethod = "merge" | "squash" | "rebase";

export interface GithubPullRequestRow extends GithubPullRequestInfo {
  mergeable: boolean | null;
  mergeableState: string;
  checks: GithubChecksSummary;
}

export interface GithubReviewComment {
  id: number;
  kind: "review" | "issue";
  author: string;
  body: string;
  path: string;
  line: number | null;
  diffHunk: string;
  createdAt: string;
  url: string;
  inReplyTo: number | null;
}

export interface GithubCheckAnnotation {
  path: string;
  message: string;
  title: string;
  level: string;
  line: number;
}

export interface GithubCheckRunDetail {
  id: number;
  name: string;
  status: string;
  conclusion: string;
  url: string;
  detailsUrl: string;
  title: string;
  summary: string;
  text: string;
  annotations: GithubCheckAnnotation[];
}

export function listGithubPullRequestInbox(
  projectId: string,
  options: { state?: "open" | "closed" | "all"; limit?: number; checks?: boolean } = {},
): Promise<{ ok: true; pullRequests: GithubPullRequestRow[] }> {
  const params = new URLSearchParams();
  if (options.state) params.set("state", options.state);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.checks === false) params.set("checks", "0");
  const query = params.toString() ? `?${params}` : "";
  return requestJson<{ ok: true; pullRequests: GithubPullRequestRow[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pulls${query}`,
  );
}

export function mergeGithubPullRequest(
  projectId: string,
  number: number,
  payload: { method?: GithubMergeMethod; commitTitle?: string; commitMessage?: string } = {},
): Promise<{ ok: true; merge: { merged: boolean; message: string; sha: string } }> {
  return requestJson<{ ok: true; merge: { merged: boolean; message: string; sha: string } }>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pulls/${number}/merge`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function checkoutGithubPullRequest(
  projectId: string,
  number: number,
): Promise<{ ok: true; branch: string; output: string }> {
  return requestJson<{ ok: true; branch: string; output: string }>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pulls/${number}/checkout`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    },
  );
}

export function fetchGithubPullRequestComments(
  projectId: string,
  number: number,
): Promise<{ ok: true; comments: GithubReviewComment[] }> {
  return requestJson<{ ok: true; comments: GithubReviewComment[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pulls/${number}/comments`,
  );
}

/**
 * `GET /github/pulls/:n/checks` — ringkasan check + `mergeable` **detail** PR.
 *
 * Daftar PR (`GET /github/pulls`) sering mengembalikan `mergeable: null`
 * (GitHub menghitungnya asinkron), jadi `mergeable`/`mergeableState` di sini
 * yang dipakai untuk mengaktifkan tombol Merge setelah PR dipilih.
 */
export interface GithubPullRequestChecksReport {
  ok: true;
  checks: GithubChecksSummary;
  mergeable: boolean | null;
  mergeableState: string;
  failed: GithubCheckRunDetail[];
}

export function fetchGithubFailedChecks(
  projectId: string,
  number: number,
): Promise<GithubPullRequestChecksReport> {
  return requestJson<GithubPullRequestChecksReport>(
    `/api/projects/${encodeURIComponent(projectId)}/github/pulls/${number}/checks`,
  );
}
