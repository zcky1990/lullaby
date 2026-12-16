import type { GithubConfig } from "../config/schema.ts";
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
  init: { method: "GET" | "POST"; body?: unknown } = { method: "GET" },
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
  const runs = res.data?.check_runs ?? [];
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

/**
 * Daftar PR: `GET /repos/:org/:repo/pulls`. Bila `head` diisi, filter
 * dipersempit ke `org:branch` (format yang diminta GitHub).
 */
export async function listPullRequests(
  cfg: GithubConfig,
  options: ListPullRequestsOptions = {},
): Promise<GithubResult<GithubPullRequest[]>> {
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
  const list = Array.isArray(res.data) ? res.data : [];
  return { ok: true, status: res.status, data: list.map(toPullRequest) };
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
