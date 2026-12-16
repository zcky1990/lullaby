/**
 * Klien API alur PR GitHub (PROD-4 · LOCAL-82B8E0).
 *
 * Server: `src/server/routes/github-pr.ts`
 * ```
 * POST /api/projects/:id/github/pull-request   → buat PR
 * GET  /api/projects/:id/github/pull-request?number=12 → status + mergeable + checks
 * ```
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
