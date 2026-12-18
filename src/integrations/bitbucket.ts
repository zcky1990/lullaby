import type { BitbucketConfig } from "../config/schema.ts";
import {
  checksFromCounts,
  type CodeHostCheckRunDetail,
  type CodeHostChecks,
  type CodeHostChecksReport,
  type CodeHostCreatePullRequestInput,
  type CodeHostFailure,
  type CodeHostIntegration,
  type CodeHostListOptions,
  type CodeHostMergeInput,
  type CodeHostMergeMethod,
  type CodeHostMergeResult,
  type CodeHostPullRequest,
  type CodeHostPullRequestComment,
  type CodeHostPullRequestDetail,
  type CodeHostResult,
  emptyChecks,
  emptyChecksReport,
  normalizeLimit,
  normalizeRequestNumber,
} from "./code-host.ts";
import { request, type TestResult, truncate } from "./http.ts";

/**
 * NEXT-8 (`LOCAL-5E7F94`) — integrasi Bitbucket Cloud (REST API 2.0).
 *
 * Endpoint yang dipakai:
 * ```
 * POST /repositories/:workspace/:repo/pullrequests            → buat PR
 * GET  /repositories/:workspace/:repo/pullrequests/:id        → detail PR
 * GET  /repositories/:workspace/:repo/pullrequests            → daftar PR
 * POST /repositories/:workspace/:repo/pullrequests/:id/merge  → merge PR
 * GET  /repositories/:workspace/:repo/pullrequests/:id/comments
 * GET  /repositories/:workspace/:repo/commit/:sha/statuses    → status check (CI)
 * ```
 *
 * Auth: access token (`Bearer`) atau app password (`username` + `token` →
 * Basic). Bitbucket tidak punya flag `mergeable` seperti GitHub, jadi PR
 * berstatus `OPEN` dianggap bisa di-merge (`mergeable: true`) dan konflik baru
 * ketahuan saat merge (409/400 dari API).
 */

const USER_AGENT = "rnd-workflow";
const MERGE_METHODS: ReadonlySet<string> = new Set(["merge", "squash", "rebase"]);
const MERGE_STRATEGY: Record<CodeHostMergeMethod, string> = {
  merge: "merge_commit",
  squash: "squash",
  rebase: "fast_forward",
};

interface RawPullRequest {
  id?: number;
  title?: string;
  description?: string;
  state?: string;
  draft?: boolean;
  created_on?: string;
  updated_on?: string;
  merge_commit?: { hash?: string } | null;
  source?: { branch?: { name?: string }; commit?: { hash?: string } };
  destination?: { branch?: { name?: string } };
  links?: { html?: { href?: string } };
}

interface RawList<T> {
  values?: T[];
  next?: string;
}

interface RawStatus {
  key?: string;
  name?: string;
  state?: string;
  url?: string;
  description?: string;
}

interface RawComment {
  id?: number;
  created_on?: string;
  content?: { raw?: string };
  user?: { display_name?: string; nickname?: string };
  inline?: { path?: string; to?: number | null };
  links?: { html?: { href?: string } };
}

function statusMessage(status: number): string {
  if (status === 401) return "Ditolak (401): token Bitbucket tidak valid.";
  if (status === 403) return "Ditolak (403): akses repository kurang.";
  if (status === 404) return "Tidak ditemukan (404): periksa workspace/repo.";
  if (status === 409) return "Konflik (409): pull request tidak bisa di-merge.";
  if (status === 400) return "Permintaan ditolak (400).";
  return `Bitbucket merespons HTTP ${status}.`;
}

function bitbucketBodyMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error && typeof parsed.error === "object" && parsed.error.message) {
      return parsed.error.message;
    }
    return typeof parsed.message === "string" ? parsed.message : "";
  } catch {
    return "";
  }
}

function failureMessage(status: number, text: string): string {
  const message = bitbucketBodyMessage(text);
  const base = statusMessage(status);
  return message ? `${base} ${truncate(message, 200)}` : base;
}

function apiBase(cfg: BitbucketConfig): string {
  return (cfg.baseUrl || "https://api.bitbucket.org/2.0").replace(/\/+$/, "");
}

function repoPath(cfg: BitbucketConfig): { ok: true; path: string } | CodeHostFailure {
  const workspace = cfg.workspace?.trim();
  const repo = cfg.repo?.trim();
  if (!workspace || !repo) {
    return { ok: false, error: "Workspace/repo Bitbucket belum diisi di integrasi project." };
  }
  return {
    ok: true,
    path: `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}`,
  };
}

function authHeaders(cfg: BitbucketConfig): Record<string, string> {
  const token = cfg.token?.trim() ?? "";
  const username = cfg.username?.trim() ?? "";
  const authorization = username ? `Basic ${btoa(`${username}:${token}`)}` : `Bearer ${token}`;
  return {
    Authorization: authorization,
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };
}

async function call<T>(
  cfg: BitbucketConfig,
  path: string,
  init: { method: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown } = { method: "GET" },
): Promise<CodeHostResult<T>> {
  if (!cfg.token?.trim()) {
    return {
      ok: false,
      error: "Token Bitbucket belum diisi (access token atau app password).",
    };
  }

  const headers = authHeaders(cfg);
  const payload = init.body === undefined ? undefined : JSON.stringify(init.body);
  if (payload !== undefined) headers["content-type"] = "application/json";

  try {
    const res = await request(`${apiBase(cfg)}${path}`, {
      method: init.method,
      headers,
      ...(payload === undefined ? {} : { body: payload }),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: failureMessage(res.status, res.text),
        detail: truncate(res.text),
      };
    }
    if (!res.text.trim()) return { ok: true, status: res.status, data: undefined as T };
    try {
      return { ok: true, status: res.status, data: JSON.parse(res.text) as T };
    } catch {
      return {
        ok: false,
        status: res.status,
        error: "Respons Bitbucket bukan JSON yang valid.",
        detail: truncate(res.text),
      };
    }
  } catch (error) {
    return { ok: false, error: `Gagal menghubungi Bitbucket: ${(error as Error).message}` };
  }
}

const STATE_MAP: Record<string, string> = {
  OPEN: "open",
  MERGED: "merged",
  DECLINED: "closed",
  SUPERSEDED: "closed",
};

function toPullRequest(raw: RawPullRequest): CodeHostPullRequest {
  const rawState = (raw.state ?? "").toUpperCase();
  return {
    number: typeof raw.id === "number" ? raw.id : 0,
    url: raw.links?.html?.href ?? "",
    title: raw.title ?? "",
    state: STATE_MAP[rawState] ?? rawState.toLowerCase(),
    draft: raw.draft === true,
    merged: rawState === "MERGED" || Boolean(raw.merge_commit?.hash),
    head: raw.source?.branch?.name ?? "",
    base: raw.destination?.branch?.name ?? "",
    createdAt: raw.created_on ?? "",
    updatedAt: raw.updated_on ?? "",
  };
}

const PASSING = new Set(["SUCCESSFUL"]);
const PENDING = new Set(["INPROGRESS"]);

function statusChecks(statuses: RawStatus[]): CodeHostChecks {
  let passed = 0;
  let failed = 0;
  let pending = 0;
  for (const status of statuses) {
    const state = (status.state ?? "").toUpperCase();
    if (PASSING.has(state)) passed += 1;
    else if (PENDING.has(state)) pending += 1;
    else failed += 1;
  }
  return checksFromCounts({ passed, failed, pending });
}

async function statusesFor(
  cfg: BitbucketConfig,
  path: string,
  sha: string | undefined,
): Promise<RawStatus[]> {
  if (!sha) return [];
  const res = await call<RawList<RawStatus>>(
    cfg,
    `${path}/commit/${encodeURIComponent(sha)}/statuses?pagelen=100`,
    { method: "GET" },
  );
  if (!res.ok) return [];
  return res.data?.values ?? [];
}

async function checksFor(
  cfg: BitbucketConfig,
  path: string,
  sha: string | undefined,
): Promise<CodeHostChecks> {
  return statusChecks(await statusesFor(cfg, path, sha));
}

/** Bitbucket tidak punya `mergeable`; PR `OPEN` = mergeable (`clean`). */
function mergeability(raw: RawPullRequest): { mergeable: boolean | null; state: string } {
  const state = (raw.state ?? "").toUpperCase();
  if (state === "OPEN") return { mergeable: true, state: "clean" };
  if (state === "MERGED") return { mergeable: false, state: "merged" };
  if (state === "DECLINED" || state === "SUPERSEDED") {
    return { mergeable: false, state: "closed" };
  }
  return { mergeable: null, state: "unknown" };
}

interface BuiltBody {
  ok: true;
  body: Record<string, unknown>;
}

function buildBody(input: CodeHostCreatePullRequestInput): BuiltBody | CodeHostFailure {
  const title = input.title?.trim() ?? "";
  const head = input.head?.trim() ?? "";
  const base = input.base?.trim() ?? "";
  if (!title) return { ok: false, error: "Judul PR wajib diisi." };
  if (!head) return { ok: false, error: "Branch head wajib diisi." };
  if (!base) return { ok: false, error: "Branch base wajib diisi." };
  if (head === base) {
    return { ok: false, error: `Branch head dan base sama (${head}).` };
  }

  const body: Record<string, unknown> = {
    title,
    source: { branch: { name: head } },
    destination: { branch: { name: base } },
  };
  const description = input.body?.trim();
  if (description) body.description = description;
  if (input.draft) body.draft = true;
  return { ok: true, body };
}

export async function createBitbucketPullRequest(
  cfg: BitbucketConfig,
  input: CodeHostCreatePullRequestInput,
): Promise<CodeHostResult<CodeHostPullRequest>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;
  const built = buildBody(input);
  if (!built.ok) return built;

  const res = await call<RawPullRequest>(cfg, `${repo.path}/pullrequests`, {
    method: "POST",
    body: built.body,
  });
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: toPullRequest(res.data ?? {}) };
}

export async function getBitbucketPullRequest(
  cfg: BitbucketConfig,
  id: number,
  options: { checks?: boolean } = {},
): Promise<CodeHostResult<CodeHostPullRequestDetail>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;
  const number = normalizeRequestNumber(id);
  if (number === null) return { ok: false, error: "Nomor PR tidak valid." };

  const res = await call<RawPullRequest>(cfg, `${repo.path}/pullrequests/${number}`);
  if (!res.ok) return res;

  const raw = res.data ?? {};
  const merge = mergeability(raw);
  const checks = options.checks === false
    ? emptyChecks()
    : await checksFor(cfg, repo.path, raw.source?.commit?.hash);

  return {
    ok: true,
    status: res.status,
    data: {
      ...toPullRequest(raw),
      mergeable: merge.mergeable,
      mergeableState: merge.state,
      checks,
    },
  };
}

const STATE_FILTER: Record<string, string> = {
  open: "OPEN",
  closed: "DECLINED",
  all: "",
};

async function listRawPullRequests(
  cfg: BitbucketConfig,
  options: CodeHostListOptions,
): Promise<CodeHostResult<RawPullRequest[]>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;

  const params = new URLSearchParams();
  params.set("pagelen", String(normalizeLimit(options.limit)));
  const state = STATE_FILTER[options.state ?? "open"] ?? "OPEN";
  if (state) params.set("state", state);
  const head = options.head?.trim();
  if (head) params.set("q", `source.branch.name="${head.replace(/"/g, "")}"`);

  const res = await call<RawList<RawPullRequest>>(
    cfg,
    `${repo.path}/pullrequests?${params}`,
    { method: "GET" },
  );
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: res.data?.values ?? [] };
}

export async function listBitbucketPullRequests(
  cfg: BitbucketConfig,
  options: CodeHostListOptions = {},
): Promise<CodeHostResult<CodeHostPullRequest[]>> {
  const res = await listRawPullRequests(cfg, options);
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: res.data.map(toPullRequest) };
}

export async function listBitbucketPullRequestsWithChecks(
  cfg: BitbucketConfig,
  options: CodeHostListOptions & { checks?: boolean } = {},
): Promise<CodeHostResult<CodeHostPullRequestDetail[]>> {
  const res = await listRawPullRequests(cfg, options);
  if (!res.ok) return res;

  const repo = repoPath(cfg);
  const wantChecks = options.checks !== false;
  const rows: CodeHostPullRequestDetail[] = [];
  for (const raw of res.data) {
    const merge = mergeability(raw);
    const checks = wantChecks && repo.ok
      ? await checksFor(cfg, repo.path, raw.source?.commit?.hash)
      : emptyChecks();
    rows.push({
      ...toPullRequest(raw),
      mergeable: merge.mergeable,
      mergeableState: merge.state,
      checks,
    });
  }
  return { ok: true, status: res.status, data: rows };
}

export async function mergeBitbucketPullRequest(
  cfg: BitbucketConfig,
  id: number,
  input: CodeHostMergeInput = {},
): Promise<CodeHostResult<CodeHostMergeResult>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;
  const number = normalizeRequestNumber(id);
  if (number === null) return { ok: false, error: "Nomor PR tidak valid." };

  const method = (input.method ?? "merge").trim().toLowerCase() as CodeHostMergeMethod;
  if (!MERGE_METHODS.has(method)) {
    return { ok: false, error: `Metode merge tidak dikenal: ${method}.` };
  }

  const body: Record<string, unknown> = { merge_strategy: MERGE_STRATEGY[method] };
  const commitTitle = input.commitTitle?.trim();
  const commitMessage = input.commitMessage?.trim();
  if (commitTitle && commitMessage) {
    body.message = `${commitTitle}\n\n${commitMessage}`.slice(0, 10_000);
  } else if (commitTitle || commitMessage) {
    body.message = (commitTitle || commitMessage || "").slice(0, 10_000);
  }

  const res = await call<RawPullRequest>(
    cfg,
    `${repo.path}/pullrequests/${number}/merge`,
    { method: "POST", body },
  );
  if (!res.ok) return res;

  const data = res.data ?? {};
  const state = (data.state ?? "").toUpperCase();
  const merged = state === "MERGED" || Boolean(data.merge_commit?.hash);
  let resultMessage = "Pull request di-merge.";
  if (!merged) resultMessage = state ? `State PR: ${state}.` : "";
  return {
    ok: true,
    status: res.status,
    data: { merged, message: resultMessage, sha: data.merge_commit?.hash ?? "" },
  };
}

export async function listBitbucketPullRequestComments(
  cfg: BitbucketConfig,
  id: number,
): Promise<CodeHostResult<CodeHostPullRequestComment[]>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;
  const number = normalizeRequestNumber(id);
  if (number === null) return { ok: false, error: "Nomor PR tidak valid." };

  const res = await call<RawList<RawComment>>(
    cfg,
    `${repo.path}/pullrequests/${number}/comments?pagelen=100`,
    { method: "GET" },
  );
  if (!res.ok) return res;

  const comments: CodeHostPullRequestComment[] = [];
  for (const comment of res.data?.values ?? []) {
    const inline = comment.inline;
    const line = inline && typeof inline.to === "number" ? inline.to : null;
    comments.push({
      id: typeof comment.id === "number" ? comment.id : 0,
      kind: inline?.path ? "review" : "issue",
      author: comment.user?.display_name ?? comment.user?.nickname ?? "",
      body: comment.content?.raw ?? "",
      path: inline?.path ?? "",
      line,
      diffHunk: "",
      createdAt: comment.created_on ?? "",
      url: comment.links?.html?.href ?? "",
      inReplyTo: null,
    });
  }
  comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  return { ok: true, status: res.status, data: comments };
}

export async function getBitbucketChecksReport(
  cfg: BitbucketConfig,
  id: number,
): Promise<CodeHostResult<CodeHostChecksReport>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;
  const number = normalizeRequestNumber(id);
  if (number === null) return { ok: false, error: "Nomor PR tidak valid." };

  const res = await call<RawPullRequest>(cfg, `${repo.path}/pullrequests/${number}`);
  if (!res.ok) return res;

  const raw = res.data ?? {};
  const merge = mergeability(raw);
  const sha = raw.source?.commit?.hash;
  const statuses = await statusesFor(cfg, repo.path, sha);
  if (statuses.length === 0) {
    return {
      ok: true,
      status: res.status,
      data: emptyChecksReport(merge.mergeable, merge.state),
    };
  }

  const report: CodeHostChecksReport = {
    checks: statusChecks(statuses),
    mergeable: merge.mergeable,
    mergeableState: merge.state,
    failed: [],
  };
  for (const status of statuses) {
    const state = (status.state ?? "").toUpperCase();
    if (PASSING.has(state) || PENDING.has(state)) continue;
    const failed: CodeHostCheckRunDetail = {
      id: number,
      name: status.name || status.key || "",
      status: state.toLowerCase(),
      conclusion: "failure",
      url: status.url ?? "",
      detailsUrl: status.url ?? "",
      title: status.description ?? "",
      summary: status.description ?? "",
      text: "",
      annotations: [],
    };
    report.failed.push(failed);
  }
  return { ok: true, status: res.status, data: report };
}

export async function testBitbucket(cfg: BitbucketConfig): Promise<TestResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);

  if (!cfg.token?.trim()) {
    return { ok: false, message: "Token Bitbucket belum diisi.", latencyMs: elapsed() };
  }

  const repo = repoPath(cfg);
  const path = repo.ok ? repo.path : "/user";
  try {
    const res = await request(`${apiBase(cfg)}${path}`, {
      method: "GET",
      headers: authHeaders(cfg),
    });
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: repo.ok
          ? `Repo ${cfg.workspace}/${cfg.repo} dapat diakses.`
          : "Koneksi Bitbucket berhasil.",
        latencyMs: elapsed(),
      };
    }
    return {
      ok: false,
      status: res.status,
      message: statusMessage(res.status),
      detail: truncate(res.text),
      latencyMs: elapsed(),
    };
  } catch (error) {
    return {
      ok: false,
      message: `Gagal menghubungi Bitbucket: ${(error as Error).message}`,
      latencyMs: elapsed(),
    };
  }
}

/** NEXT-8: Bitbucket sebagai `CodeHostIntegration`. */
export function createBitbucketCodeHost(cfg: BitbucketConfig): CodeHostIntegration {
  const configError = (): string | null => {
    if (!cfg.token?.trim()) {
      return "Token Bitbucket belum diisi (access token atau app password).";
    }
    if (!cfg.workspace?.trim() || !cfg.repo?.trim()) {
      return "Workspace/repo Bitbucket belum diisi di integrasi project.";
    }
    return null;
  };

  return {
    provider: "bitbucket",
    label: "Bitbucket",
    requestKind: "PR",
    isReady: () => configError() === null,
    configError,
    defaultBranch: () => cfg.defaultBranch || "main",
    createPullRequest: (input) => createBitbucketPullRequest(cfg, input),
    getPullRequest: (number, options) => getBitbucketPullRequest(cfg, number, options),
    listPullRequests: (options) => listBitbucketPullRequests(cfg, options ?? {}),
    listPullRequestsWithChecks: (options) =>
      listBitbucketPullRequestsWithChecks(cfg, options ?? {}),
    mergePullRequest: (number, input) => mergeBitbucketPullRequest(cfg, number, input ?? {}),
    listPullRequestComments: (number) => listBitbucketPullRequestComments(cfg, number),
    getPullRequestChecksReport: (number) => getBitbucketChecksReport(cfg, number),
    testConnection: () => testBitbucket(cfg),
  };
}
