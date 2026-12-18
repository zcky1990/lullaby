import type { GithubConfig } from "../config/schema.ts";
import type { CodeHostIntegration } from "./code-host.ts";
import { request, type TestResult, truncate } from "./http.ts";

/**
 * Integrasi GitHub (PROD-4 · LOCAL-82B8E0).
 *
 * Semua fungsi mengembalikan **hasil terstruktur** (`GithubResult<T>`) dan
 * tidak pernah melempar error mentah: kegagalan jaringan, token kosong, dan
 * status HTTP non-2xx dipetakan jadi `{ ok: false, status?, error, detail? }`.
 * `error` selalu bisa ditampilkan langsung ke UI.
 */

const API_VERSION = "2022-11-28";
const USER_AGENT = "rnd-workflow";

export interface GithubFailure {
  ok: false;
  status?: number;
  error: string;
  detail?: string;
}

export interface GithubSuccess<T> {
  ok: true;
  status: number;
  data: T;
}

export type GithubResult<T> = GithubSuccess<T> | GithubFailure;

export interface GithubPullRequest {
  number: number;
  /** `html_url` — URL yang dibuka di browser (dipakai sebagai `pr_url`). */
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

export type GithubChecksState = "success" | "failure" | "pending" | "none";

export interface GithubChecks {
  state: GithubChecksState;
  total: number;
  passed: number;
  failed: number;
  pending: number;
}

export interface GithubPullRequestDetail extends GithubPullRequest {
  mergeable: boolean | null;
  mergeableState: string;
  checks: GithubChecks;
}

export interface CreatePullRequestInput {
  title: string;
  body?: string;
  head: string;
  base: string;
  draft?: boolean;
}

export interface ListPullRequestsOptions {
  head?: string;
  state?: "open" | "closed" | "all";
  limit?: number;
}

interface RawPullRequest {
  number?: number;
  html_url?: string;
  title?: string;
  state?: string;
  draft?: boolean;
  merged?: boolean;
  merged_at?: string | null;
  created_at?: string;
  updated_at?: string;
  mergeable?: boolean | null;
  mergeable_state?: string;
  head?: { ref?: string; sha?: string };
  base?: { ref?: string };
}

interface RawCheckRuns {
  check_runs?: Array<{ status?: string; conclusion?: string | null }>;
}

function statusMessage(status: number): string {
  if (status === 401) return "Ditolak (401): token GitHub tidak valid.";
  if (status === 403) return "Ditolak (403): rate limit atau scope kurang.";
  if (status === 404) return "Tidak ditemukan (404): periksa org/repo.";
  if (status === 422) return "Tidak dapat diproses (422).";
  return `GitHub merespons HTTP ${status}.`;
}

/** Pesan `message`/`errors` dari body error GitHub (mis. 422 "Validation Failed"). */
function githubBodyMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as {
      message?: string;
      errors?: Array<{ message?: string; code?: string; field?: string }>;
    };
    const parts = (parsed.errors ?? [])
      .map((item) => item.message ?? item.code ?? item.field ?? "")
      .filter(Boolean);
    const head = typeof parsed.message === "string" ? parsed.message : "";
    const joined = parts.join("; ");
    if (head && joined) return `${head} (${joined})`;
    return head || joined;
  } catch {
    return "";
  }
}

function failureMessage(status: number, text: string): string {
  const message = githubBodyMessage(text);
  const base = statusMessage(status);
  return message ? `${base} ${truncate(message, 200)}` : base;
}

function apiBase(cfg: GithubConfig): string {
  return (cfg.baseUrl || "https://api.github.com").replace(/\/+$/, "");
}

function tokenOf(cfg: GithubConfig): string {
  return cfg.token?.trim() ?? "";
}

/** `{ owner, repo }` → path `/repos/<owner>/<repo>` atau kegagalan yang jelas. */
function repoPath(cfg: GithubConfig): { ok: true; path: string } | GithubFailure {
  const org = cfg.org?.trim();
  const repo = cfg.repo?.trim();
  if (!org || !repo) {
    return {
      ok: false,
      error: "Org/repo GitHub belum diisi di integrasi project.",
    };
  }
  return {
    ok: true,
    path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}`,
  };
}

/** Satu round-trip ke GitHub REST API dengan header + pemetaan error standar. */
async function call<T>(
  cfg: GithubConfig,
  path: string,
  init: { method: "GET" | "POST" | "PUT"; body?: unknown } = { method: "GET" },
): Promise<GithubResult<T>> {
  const token = tokenOf(cfg);
  if (!token) {
    return { ok: false, error: "Token GitHub belum diisi (butuh scope `repo`)." };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": USER_AGENT,
  };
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
        error: "Respons GitHub bukan JSON yang valid.",
        detail: truncate(res.text),
      };
    }
  } catch (error) {
    return { ok: false, error: `Gagal menghubungi GitHub: ${(error as Error).message}` };
  }
}

function toPullRequest(raw: RawPullRequest): GithubPullRequest {
  return {
    number: typeof raw.number === "number" ? raw.number : 0,
    url: raw.html_url ?? "",
    title: raw.title ?? "",
    state: raw.state ?? "",
    draft: raw.draft === true,
    merged: raw.merged === true || Boolean(raw.merged_at),
    head: raw.head?.ref ?? "",
    base: raw.base?.ref ?? "",
    createdAt: raw.created_at ?? "",
    updatedAt: raw.updated_at ?? "",
  };
}

function emptyChecks(): GithubChecks {
  return { state: "none", total: 0, passed: 0, failed: 0, pending: 0 };
}

const PASSING = new Set(["success", "neutral", "skipped"]);

/** Agregasi `check-runs` jadi satu ringkasan (`success`/`failure`/`pending`/`none`). */
function aggregateChecks(
  runs: Array<{ status?: string; conclusion?: string | null }>,
): GithubChecks {
  const checks: GithubChecks = { ...emptyChecks(), total: runs.length };
  for (const run of runs) {
    if (run.status !== "completed") {
      checks.pending += 1;
      continue;
    }
    if (PASSING.has((run.conclusion ?? "").toLowerCase())) checks.passed += 1;
    else checks.failed += 1;
  }
  if (checks.total === 0) checks.state = "none";
  else if (checks.failed > 0) checks.state = "failure";
  else if (checks.pending > 0) checks.state = "pending";
  else checks.state = "success";
  return checks;
}

/** Agregasi `check-runs` commit head PR; gagal = `state: "none"` (tidak fatal). */
async function checksFor(
  cfg: GithubConfig,
  repo: string,
  sha: string | undefined,
): Promise<GithubChecks> {
  if (!sha) return emptyChecks();
  const res = await call<RawCheckRuns>(
    cfg,
    `${repo}/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`,
    { method: "GET" },
  );
  if (!res.ok) return emptyChecks();
  return aggregateChecks(res.data?.check_runs ?? []);
}

/**
 * Buat pull request: `POST /repos/:org/:repo/pulls`.
 * `body` hanya dikirim bila tidak kosong.
 */
export async function createPullRequest(
  cfg: GithubConfig,
  input: CreatePullRequestInput,
): Promise<GithubResult<GithubPullRequest>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;

  const title = input.title?.trim() ?? "";
  const head = input.head?.trim() ?? "";
  const base = input.base?.trim() ?? "";
  if (!title) return { ok: false, error: "Judul PR wajib diisi." };
  if (!head) return { ok: false, error: "Branch head wajib diisi." };
  if (!base) return { ok: false, error: "Branch base wajib diisi." };
  if (head === base) {
    return { ok: false, error: `Branch head dan base sama (${head}).` };
  }

  const body: Record<string, unknown> = { title, head, base };
  const description = input.body?.trim();
  if (description) body.body = description;
  if (input.draft) body.draft = true;

  const res = await call<RawPullRequest>(cfg, `${repo.path}/pulls`, { method: "POST", body });
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: toPullRequest(res.data ?? {}) };
}

/**
 * Detail satu PR: `GET /repos/:org/:repo/pulls/:number` + agregasi
 * `check-runs` commit head-nya (status gabungan ada di `checks.state`).
 */
export async function getPullRequest(
  cfg: GithubConfig,
  number: number,
  options: { checks?: boolean } = {},
): Promise<GithubResult<GithubPullRequestDetail>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;

  const prNumber = Math.trunc(Number(number));
  if (!Number.isFinite(prNumber) || prNumber <= 0) {
    return { ok: false, error: "Nomor PR tidak valid." };
  }

  const res = await call<RawPullRequest>(cfg, `${repo.path}/pulls/${prNumber}`, { method: "GET" });
  if (!res.ok) return res;

  const raw = res.data ?? {};
  const checks = options.checks === false
    ? emptyChecks()
    : await checksFor(cfg, repo.path, raw.head?.sha);

  return {
    ok: true,
    status: res.status,
    data: {
      ...toPullRequest(raw),
      mergeable: typeof raw.mergeable === "boolean" ? raw.mergeable : null,
      mergeableState: raw.mergeable_state ?? "unknown",
      checks,
    },
  };
}

/** `GET /repos/:org/:repo/pulls` → daftar mentah (butuh `head.sha` untuk checks). */
async function listRawPullRequests(
  cfg: GithubConfig,
  options: ListPullRequestsOptions,
): Promise<GithubResult<RawPullRequest[]>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;

  const params = new URLSearchParams();
  params.set("state", options.state ?? "open");
  const limit = Math.min(Math.max(Math.trunc(Number(options.limit ?? 10)) || 10, 1), 100);
  params.set("per_page", String(limit));
  const head = options.head?.trim();
  if (head) params.set("head", cfg.org ? `${cfg.org}:${head}` : head);

  const res = await call<RawPullRequest[]>(cfg, `${repo.path}/pulls?${params}`, { method: "GET" });
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: Array.isArray(res.data) ? res.data : [] };
}

/**
 * Daftar PR: `GET /repos/:org/:repo/pulls`. Bila `head` diisi, filter
 * dipersempit ke `org:branch` (format yang diminta GitHub).
 */
export async function listPullRequests(
  cfg: GithubConfig,
  options: ListPullRequestsOptions = {},
): Promise<GithubResult<GithubPullRequest[]>> {
  const res = await listRawPullRequests(cfg, options);
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: res.data.map(toPullRequest) };
}

export interface GithubPullRequestRow extends GithubPullRequest {
  mergeable: boolean | null;
  mergeableState: string;
  checks: GithubChecks;
}

/**
 * PR Inbox (NEXT-7): daftar PR + status CI + `mergeable` per PR.
 *
 * `check-runs` diambil per commit head (`head.sha`); kegagalan checks tidak
 * membatalkan daftar (`state: "none"`).
 */
export async function listPullRequestsWithChecks(
  cfg: GithubConfig,
  options: ListPullRequestsOptions & { checks?: boolean } = {},
): Promise<GithubResult<GithubPullRequestRow[]>> {
  const res = await listRawPullRequests(cfg, options);
  if (!res.ok) return res;

  const repo = repoPath(cfg);
  const wantChecks = options.checks !== false;
  const rows: GithubPullRequestRow[] = [];
  for (const raw of res.data) {
    const checks = wantChecks && repo.ok
      ? await checksFor(cfg, repo.path, raw.head?.sha)
      : emptyChecks();
    rows.push({
      ...toPullRequest(raw),
      mergeable: typeof raw.mergeable === "boolean" ? raw.mergeable : null,
      mergeableState: raw.mergeable_state ?? "unknown",
      checks,
    });
  }
  return { ok: true, status: res.status, data: rows };
}

export type GithubMergeMethod = "merge" | "squash" | "rebase";

export interface MergePullRequestInput {
  method?: GithubMergeMethod;
  commitTitle?: string;
  commitMessage?: string;
  /** Head SHA yang diharapkan (409 bila branch sudah bergerak). */
  sha?: string;
}

export interface MergePullRequestResult {
  merged: boolean;
  message: string;
  sha: string;
}

const MERGE_METHODS: ReadonlySet<string> = new Set(["merge", "squash", "rebase"]);

/**
 * Merge PR: `PUT /repos/:org/:repo/pulls/:number/merge`.
 *
 * GitHub membalas 405 bila PR belum bisa di-merge (conflict / review belum
 * lengkap) dan 409 bila `sha` head tidak cocok — keduanya dikembalikan sebagai
 * `{ ok: false, status, error }` dengan pesan dari body GitHub.
 */
export async function mergePullRequest(
  cfg: GithubConfig,
  number: number,
  input: MergePullRequestInput = {},
): Promise<GithubResult<MergePullRequestResult>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;

  const prNumber = Math.trunc(Number(number));
  if (!Number.isFinite(prNumber) || prNumber <= 0) {
    return { ok: false, error: "Nomor PR tidak valid." };
  }

  const method = (input.method ?? "merge").trim().toLowerCase();
  if (!MERGE_METHODS.has(method)) {
    return { ok: false, error: `Metode merge tidak dikenal: ${method}.` };
  }

  const body: Record<string, unknown> = { merge_method: method };
  const title = input.commitTitle?.trim();
  if (title) body.commit_title = title.slice(0, 200);
  const message = input.commitMessage?.trim();
  if (message) body.commit_message = message.slice(0, 10_000);
  const sha = input.sha?.trim();
  if (sha) body.sha = sha;

  const res = await call<{ merged?: boolean; message?: string; sha?: string }>(
    cfg,
    `${repo.path}/pulls/${prNumber}/merge`,
    { method: "PUT", body },
  );
  if (!res.ok) return res;
  return {
    ok: true,
    status: res.status,
    data: {
      merged: res.data?.merged === true,
      message: res.data?.message ?? "",
      sha: res.data?.sha ?? "",
    },
  };
}

export interface GithubPullRequestComment {
  id: number;
  /** `review` = komentar inline pada diff, `issue` = komentar percakapan PR. */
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

interface RawComment {
  id?: number;
  body?: string;
  path?: string;
  line?: number | null;
  original_line?: number | null;
  diff_hunk?: string;
  created_at?: string;
  html_url?: string;
  in_reply_to_id?: number | null;
  user?: { login?: string };
}

function toComment(raw: RawComment, kind: "review" | "issue"): GithubPullRequestComment {
  return {
    id: typeof raw.id === "number" ? raw.id : 0,
    kind,
    author: raw.user?.login ?? "",
    body: raw.body ?? "",
    path: raw.path ?? "",
    line: typeof raw.line === "number"
      ? raw.line
      : typeof raw.original_line === "number"
      ? raw.original_line
      : null,
    diffHunk: raw.diff_hunk ?? "",
    createdAt: raw.created_at ?? "",
    url: raw.html_url ?? "",
    inReplyTo: typeof raw.in_reply_to_id === "number" ? raw.in_reply_to_id : null,
  };
}

/**
 * Komentar PR (NEXT-7): komentar review inline
 * (`GET /pulls/:n/comments`) + komentar percakapan (`GET /issues/:n/comments`),
 * diurutkan dari yang terlama supaya thread terbaca atas→bawah.
 */
export async function listPullRequestComments(
  cfg: GithubConfig,
  number: number,
): Promise<GithubResult<GithubPullRequestComment[]>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;

  const prNumber = Math.trunc(Number(number));
  if (!Number.isFinite(prNumber) || prNumber <= 0) {
    return { ok: false, error: "Nomor PR tidak valid." };
  }

  const [review, issue] = await Promise.all([
    call<RawComment[]>(cfg, `${repo.path}/pulls/${prNumber}/comments?per_page=100`),
    call<RawComment[]>(cfg, `${repo.path}/issues/${prNumber}/comments?per_page=100`),
  ]);
  if (!review.ok && !issue.ok) return review;

  const comments: GithubPullRequestComment[] = [];
  if (review.ok && Array.isArray(review.data)) {
    for (const item of review.data) comments.push(toComment(item, "review"));
  }
  if (issue.ok && Array.isArray(issue.data)) {
    for (const item of issue.data) comments.push(toComment(item, "issue"));
  }
  comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  return { ok: true, status: 200, data: comments };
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
  /** Log teks dari `output.text` (dipotong ±4000 karakter). */
  text: string;
  annotations: GithubCheckAnnotation[];
}

interface RawCheckRunDetail {
  id?: number;
  name?: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
  details_url?: string;
  output?: { title?: string | null; summary?: string | null; text?: string | null };
}

interface RawAnnotation {
  path?: string;
  message?: string;
  title?: string;
  annotation_level?: string;
  start_line?: number;
  message_text?: string;
}

const MAX_CHECK_TEXT = 4_000;
const MAX_ANNOTATIONS = 20;

export interface GithubPullRequestChecksReport {
  checks: GithubChecks;
  mergeable: boolean | null;
  mergeableState: string;
  /** Check-run `completed` yang tidak lulus (log + annotation ikut diambil). */
  failed: GithubCheckRunDetail[];
}

/**
 * Ringkasan check-run PR + detail check yang gagal (NEXT-7).
 *
 * Satu panggilan PR detail + satu panggilan `check-runs`; hanya check-run
 * `completed` yang tidak lulus yang diambil log/annotation-nya.
 */
export async function getPullRequestChecksReport(
  cfg: GithubConfig,
  number: number,
): Promise<GithubResult<GithubPullRequestChecksReport>> {
  const repo = repoPath(cfg);
  if (!repo.ok) return repo;

  const prNumber = Math.trunc(Number(number));
  if (!Number.isFinite(prNumber) || prNumber <= 0) {
    return { ok: false, error: "Nomor PR tidak valid." };
  }

  const pr = await call<RawPullRequest>(cfg, `${repo.path}/pulls/${prNumber}`, { method: "GET" });
  if (!pr.ok) return pr;

  const raw = pr.data ?? {};
  const report: GithubPullRequestChecksReport = {
    checks: emptyChecks(),
    mergeable: typeof raw.mergeable === "boolean" ? raw.mergeable : null,
    mergeableState: raw.mergeable_state ?? "unknown",
    failed: [],
  };
  const sha = raw.head?.sha;
  if (!sha) return { ok: true, status: pr.status, data: report };

  const runs = await call<{ check_runs?: RawCheckRunDetail[] }>(
    cfg,
    `${repo.path}/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`,
    { method: "GET" },
  );
  if (!runs.ok) return runs;

  const list = runs.data?.check_runs ?? [];
  report.checks = aggregateChecks(list);
  for (const run of list) {
    const conclusion = (run.conclusion ?? "").toLowerCase();
    if (run.status !== "completed" || PASSING.has(conclusion)) continue;
    report.failed.push(await describeFailedRun(cfg, repo.path, run));
  }
  return { ok: true, status: pr.status, data: report };
}

/** Check-run yang gagal beserta ringkasan log + annotation-nya (NEXT-7). */
export async function listFailedCheckRuns(
  cfg: GithubConfig,
  number: number,
): Promise<GithubResult<GithubCheckRunDetail[]>> {
  const report = await getPullRequestChecksReport(cfg, number);
  if (!report.ok) return report;
  return { ok: true, status: report.status, data: report.data.failed };
}

/** Satu check-run gagal → detail + log + annotation (maks 20). */
async function describeFailedRun(
  cfg: GithubConfig,
  repo: string,
  run: RawCheckRunDetail,
): Promise<GithubCheckRunDetail> {
  const detail: GithubCheckRunDetail = {
    id: typeof run.id === "number" ? run.id : 0,
    name: run.name ?? "",
    status: run.status ?? "",
    conclusion: (run.conclusion ?? "").toLowerCase(),
    url: run.html_url ?? "",
    detailsUrl: run.details_url ?? "",
    title: run.output?.title ?? "",
    summary: run.output?.summary ?? "",
    text: truncate(run.output?.text ?? "", MAX_CHECK_TEXT),
    annotations: [],
  };
  if (!detail.id) return detail;

  const path = `${repo}/check-runs/${detail.id}/annotations?per_page=${MAX_ANNOTATIONS}`;
  const annotations = await call<RawAnnotation[]>(cfg, path);
  if (!annotations.ok || !Array.isArray(annotations.data)) return detail;
  detail.annotations = annotations.data.slice(0, MAX_ANNOTATIONS).map((item) => ({
    path: item.path ?? "",
    message: item.message ?? "",
    title: item.title ?? "",
    level: item.annotation_level ?? "",
    line: typeof item.start_line === "number" ? item.start_line : 0,
  }));
  return detail;
}

export async function testGithub(cfg: GithubConfig): Promise<TestResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);

  if (!cfg.token) {
    return { ok: false, message: "Token GitHub belum diisi.", latencyMs: elapsed() };
  }

  const base = apiBase(cfg);
  const path = cfg.org && cfg.repo ? `/repos/${cfg.org}/${cfg.repo}` : "/user";

  try {
    const res = await request(`${base}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": API_VERSION,
        "User-Agent": USER_AGENT,
      },
    });
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: cfg.org && cfg.repo
          ? `Repo ${cfg.org}/${cfg.repo} dapat diakses.`
          : "Koneksi GitHub berhasil.",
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
      message: `Gagal menghubungi GitHub: ${(error as Error).message}`,
      latencyMs: elapsed(),
    };
  }
}

/**
 * NEXT-8: GitHub sebagai `CodeHostIntegration`.
 *
 * Adapter tipis di atas fungsi-fungsi di atas — tidak ada perilaku yang
 * berubah, jadi route PR Inbox dan automation GitHub tetap sama persis.
 */
export function createGithubCodeHost(cfg: GithubConfig): CodeHostIntegration {
  const configError = (): string | null => {
    if (!cfg.token?.trim()) return "Token GitHub belum diisi (butuh scope `repo`).";
    if (!cfg.org?.trim() || !cfg.repo?.trim()) {
      return "Org/repo GitHub belum diisi di integrasi project.";
    }
    return null;
  };

  return {
    provider: "github",
    label: "GitHub",
    requestKind: "PR",
    isReady: () => configError() === null,
    configError,
    defaultBranch: () => cfg.defaultBranch || "main",
    createPullRequest: (input) => createPullRequest(cfg, input),
    getPullRequest: (number, options) => getPullRequest(cfg, number, options),
    listPullRequests: (options) => listPullRequests(cfg, options ?? {}),
    listPullRequestsWithChecks: (options) =>
      listPullRequestsWithChecks(cfg, options ?? {}),
    mergePullRequest: (number, input) => mergePullRequest(cfg, number, input ?? {}),
    listPullRequestComments: (number) => listPullRequestComments(cfg, number),
    getPullRequestChecksReport: (number) => getPullRequestChecksReport(cfg, number),
    testConnection: () => testGithub(cfg),
  };
}
