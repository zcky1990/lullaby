import type { GitlabConfig } from "../config/schema.ts";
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
 * NEXT-8 (`LOCAL-5E7F94`) — integrasi GitLab (gitlab.com + self-hosted).
 *
 * Endpoint yang dipakai (REST API v4):
 * ```
 * POST /projects/:id/merge_requests                     → buat MR
 * GET  /projects/:id/merge_requests/:iid                → detail MR
 * GET  /projects/:id/merge_requests                     → daftar MR
 * PUT  /projects/:id/merge_requests/:iid/merge          → merge MR
 * GET  /projects/:id/merge_requests/:iid/notes          → komentar
 * GET  /projects/:id/merge_requests/:iid/pipelines      → status pipeline (CI)
 * GET  /projects/:id/pipelines/:pipeline_id/jobs        → detail job gagal
 * ```
 *
 * `:id` menerima id numerik atau path `group/project` (di-`encodeURIComponent`).
 * Token (scope `api`) dikirim sebagai `PRIVATE-TOKEN` sekaligus
 * `Authorization: Bearer` supaya PAT maupun OAuth token sama-sama jalan.
 */

const USER_AGENT = "rnd-workflow";
const MERGE_METHODS: ReadonlySet<string> = new Set(["merge", "squash", "rebase"]);

interface RawMergeRequest {
  iid?: number;
  web_url?: string;
  title?: string;
  state?: string;
  draft?: boolean;
  source_branch?: string;
  target_branch?: string;
  created_at?: string;
  updated_at?: string;
  merged_at?: string | null;
  has_conflicts?: boolean;
  merge_status?: string;
  detailed_merge_status?: string;
  merge_commit_sha?: string | null;
  message?: string;
  sha?: string | null;
}

interface RawPipeline {
  id?: number;
  status?: string;
  web_url?: string;
  sha?: string;
  ref?: string;
  created_at?: string;
  updated_at?: string;
}

interface RawJob {
  id?: number;
  name?: string;
  stage?: string;
  status?: string;
  web_url?: string;
  failure_reason?: string | null;
}

interface RawNote {
  id?: number;
  body?: string;
  system?: boolean;
  created_at?: string;
  author?: { username?: string; name?: string };
}

function statusMessage(status: number): string {
  if (status === 401) return "Ditolak (401): token GitLab tidak valid.";
  if (status === 403) return "Ditolak (403): token kurang scope `api` atau akses project.";
  if (status === 404) return "Tidak ditemukan (404): periksa project id/path.";
  if (status === 409) return "Konflik (409): merge request tidak bisa di-merge.";
  if (status === 422) return "Tidak dapat diproses (422).";
  return `GitLab merespons HTTP ${status}.`;
}

/** Pesan error dari body GitLab (`message` string/objek, atau `error`). */
function gitlabBodyMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as {
      message?: unknown;
      error?: unknown;
      error_description?: unknown;
    };
    const raw = parsed.message ?? parsed.error ?? parsed.error_description;
    if (typeof raw === "string") return raw;
    if (raw && typeof raw === "object") {
      const parts = Object.entries(raw as Record<string, unknown>).map(([key, value]) => {
        const detail = Array.isArray(value) ? value.join(", ") : String(value ?? "");
        return detail ? `${key}: ${detail}` : key;
      });
      return parts.filter(Boolean).join("; ");
    }
    return "";
  } catch {
    return "";
  }
}

function failureMessage(status: number, text: string): string {
  const message = gitlabBodyMessage(text);
  const base = statusMessage(status);
  return message ? `${base} ${truncate(message, 200)}` : base;
}

function apiBase(cfg: GitlabConfig): string {
  return `${(cfg.baseUrl || "https://gitlab.com").replace(/\/+$/, "")}/api/v4`;
}

function projectRef(cfg: GitlabConfig): { ok: true; ref: string } | CodeHostFailure {
  const raw = cfg.projectId?.trim() ?? "";
  if (!raw) {
    return { ok: false, error: "Project ID/path GitLab belum diisi di integrasi project." };
  }
  return { ok: true, ref: encodeURIComponent(raw) };
}

function authHeaders(cfg: GitlabConfig): Record<string, string> {
  const token = cfg.token?.trim() ?? "";
  return {
    "PRIVATE-TOKEN": token,
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };
}

async function call<T>(
  cfg: GitlabConfig,
  path: string,
  init: { method: "GET" | "POST" | "PUT"; body?: unknown } = { method: "GET" },
): Promise<CodeHostResult<T>> {
  const token = cfg.token?.trim() ?? "";
  if (!token) {
    return { ok: false, error: "Token GitLab belum diisi (butuh scope `api`)." };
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
        error: "Respons GitLab bukan JSON yang valid.",
        detail: truncate(res.text),
      };
    }
  } catch (error) {
    return { ok: false, error: `Gagal menghubungi GitLab: ${(error as Error).message}` };
  }
}

function isDraft(raw: RawMergeRequest): boolean {
  if (raw.draft === true) return true;
  const title = raw.title ?? "";
  return /^(draft:|wip:)/i.test(title);
}

/** `merge_status`/`detailed_merge_status` GitLab → `mergeable` ala GitHub. */
function mergeability(raw: RawMergeRequest): { mergeable: boolean | null; state: string } {
  const detailed = (raw.detailed_merge_status ?? "").toLowerCase();
  const legacy = (raw.merge_status ?? "").toLowerCase();

  if (raw.has_conflicts === true) return { mergeable: false, state: "dirty" };
  if (detailed === "mergeable" || legacy === "can_be_merged") {
    return { mergeable: true, state: "clean" };
  }
  if (detailed) return { mergeable: null, state: detailed };
  if (legacy) return { mergeable: null, state: legacy };
  return { mergeable: null, state: "unknown" };
}

function toMergeRequest(raw: RawMergeRequest): CodeHostPullRequest {
  const state = (raw.state ?? "").toLowerCase();
  return {
    number: typeof raw.iid === "number" ? raw.iid : 0,
    url: raw.web_url ?? "",
    title: raw.title ?? "",
    state,
    draft: isDraft(raw),
    merged: state === "merged" || Boolean(raw.merged_at),
    head: raw.source_branch ?? "",
    base: raw.target_branch ?? "",
    createdAt: raw.created_at ?? "",
    updatedAt: raw.updated_at ?? "",
  };
}

function pipelineChecks(pipelines: RawPipeline[]): CodeHostChecks {
  const latest = pipelines[0];
  if (!latest) return emptyChecks();
  const status = (latest.status ?? "").toLowerCase();
  if (status === "success" || status === "skipped") {
    return checksFromCounts({ passed: 1, failed: 0, pending: 0 });
  }
  if (status === "failed" || status === "canceled") {
    return checksFromCounts({ passed: 0, failed: 1, pending: 0 });
  }
  return checksFromCounts({ passed: 0, failed: 0, pending: 1 });
}

async function pipelinesFor(
  cfg: GitlabConfig,
  ref: string,
  iid: number,
): Promise<{ ok: true; pipelines: RawPipeline[] } | CodeHostFailure> {
  const res = await call<RawPipeline[]>(
    cfg,
    `/projects/${ref}/merge_requests/${iid}/pipelines?per_page=1`,
    { method: "GET" },
  );
  if (!res.ok) return res;
  return { ok: true, pipelines: Array.isArray(res.data) ? res.data : [] };
}

async function checksFor(
  cfg: GitlabConfig,
  ref: string,
  iid: number,
): Promise<CodeHostChecks> {
  const pipelines = await pipelinesFor(cfg, ref, iid);
  if (!pipelines.ok) return emptyChecks();
  return pipelineChecks(pipelines.pipelines);
}

async function failedJobs(
  cfg: GitlabConfig,
  ref: string,
  pipeline: RawPipeline,
): Promise<CodeHostCheckRunDetail[]> {
  const pipelineId = typeof pipeline.id === "number" ? pipeline.id : 0;
  if (!pipelineId) return [];
  const res = await call<RawJob[]>(
    cfg,
    `/projects/${ref}/pipelines/${pipelineId}/jobs?scope[]=failed&per_page=100`,
    { method: "GET" },
  );
  if (!res.ok || !Array.isArray(res.data)) return [];
  return res.data.map((job) => ({
    id: typeof job.id === "number" ? job.id : 0,
    name: job.stage ? `${job.stage} / ${job.name ?? ""}` : job.name ?? "",
    status: job.status ?? "failed",
    conclusion: "failure",
    url: job.web_url ?? "",
    detailsUrl: pipeline.web_url ?? "",
    title: job.failure_reason ?? "",
    summary: job.failure_reason ?? "",
    text: "",
    annotations: [],
  }));
}

interface BuiltBody {
  ok: true;
  body: Record<string, unknown>;
}

function buildBody(input: CodeHostCreatePullRequestInput): BuiltBody | CodeHostFailure {
  const title = input.title?.trim() ?? "";
  const head = input.head?.trim() ?? "";
  const base = input.base?.trim() ?? "";
  if (!title) return { ok: false, error: "Judul MR wajib diisi." };
  if (!head) return { ok: false, error: "Branch head wajib diisi." };
  if (!base) return { ok: false, error: "Branch base wajib diisi." };
  if (head === base) {
    return { ok: false, error: `Branch head dan base sama (${head}).` };
  }

  // GitLab menandai draft lewat prefix judul (`Draft: `), bukan field terpisah.
  const body: Record<string, unknown> = {
    source_branch: head,
    target_branch: base,
    title: input.draft ? `Draft: ${title.replace(/^(draft|wip):\s*/i, "")}` : title,
    remove_source_branch: true,
  };
  const description = input.body?.trim();
  if (description) body.description = description;
  return { ok: true, body };
}

export async function createMergeRequest(
  cfg: GitlabConfig,
  input: CodeHostCreatePullRequestInput,
): Promise<CodeHostResult<CodeHostPullRequest>> {
  const project = projectRef(cfg);
  if (!project.ok) return project;
  const built = buildBody(input);
  if (!built.ok) return built;

  const res = await call<RawMergeRequest>(cfg, `/projects/${project.ref}/merge_requests`, {
    method: "POST",
    body: built.body,
  });
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: toMergeRequest(res.data ?? {}) };
}

export async function getMergeRequest(
  cfg: GitlabConfig,
  iid: number,
  options: { checks?: boolean } = {},
): Promise<CodeHostResult<CodeHostPullRequestDetail>> {
  const project = projectRef(cfg);
  if (!project.ok) return project;
  const number = normalizeRequestNumber(iid);
  if (number === null) return { ok: false, error: "Nomor MR tidak valid." };

  const res = await call<RawMergeRequest>(
    cfg,
    `/projects/${project.ref}/merge_requests/${number}`,
    { method: "GET" },
  );
  if (!res.ok) return res;

  const raw = res.data ?? {};
  const merge = mergeability(raw);
  const checks = options.checks === false
    ? emptyChecks()
    : await checksFor(cfg, project.ref, number);

  return {
    ok: true,
    status: res.status,
    data: {
      ...toMergeRequest(raw),
      mergeable: merge.mergeable,
      mergeableState: merge.state,
      checks,
    },
  };
}

const STATE_TO_GITLAB: Record<string, string> = {
  open: "opened",
  closed: "closed",
  all: "all",
};

async function listRawMergeRequests(
  cfg: GitlabConfig,
  options: CodeHostListOptions,
): Promise<CodeHostResult<RawMergeRequest[]>> {
  const project = projectRef(cfg);
  if (!project.ok) return project;

  const params = new URLSearchParams();
  params.set("state", STATE_TO_GITLAB[options.state ?? "open"] ?? "opened");
  params.set("per_page", String(normalizeLimit(options.limit)));
  params.set("order_by", "updated_at");
  const head = options.head?.trim();
  if (head) params.set("source_branch", head);

  const res = await call<RawMergeRequest[]>(
    cfg,
    `/projects/${project.ref}/merge_requests?${params}`,
    { method: "GET" },
  );
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: Array.isArray(res.data) ? res.data : [] };
}

export async function listMergeRequests(
  cfg: GitlabConfig,
  options: CodeHostListOptions = {},
): Promise<CodeHostResult<CodeHostPullRequest[]>> {
  const res = await listRawMergeRequests(cfg, options);
  if (!res.ok) return res;
  return { ok: true, status: res.status, data: res.data.map(toMergeRequest) };
}

export async function listMergeRequestsWithChecks(
  cfg: GitlabConfig,
  options: CodeHostListOptions & { checks?: boolean } = {},
): Promise<CodeHostResult<CodeHostPullRequestDetail[]>> {
  const res = await listRawMergeRequests(cfg, options);
  if (!res.ok) return res;

  const project = projectRef(cfg);
  const wantChecks = options.checks !== false;
  const rows: CodeHostPullRequestDetail[] = [];
  for (const raw of res.data) {
    const merge = mergeability(raw);
    const iid = typeof raw.iid === "number" ? raw.iid : 0;
    const checks = wantChecks && project.ok && iid
      ? await checksFor(cfg, project.ref, iid)
      : emptyChecks();
    rows.push({
      ...toMergeRequest(raw),
      mergeable: merge.mergeable,
      mergeableState: merge.state,
      checks,
    });
  }
  return { ok: true, status: res.status, data: rows };
}

export async function mergeMergeRequest(
  cfg: GitlabConfig,
  iid: number,
  input: CodeHostMergeInput = {},
): Promise<CodeHostResult<CodeHostMergeResult>> {
  const project = projectRef(cfg);
  if (!project.ok) return project;
  const number = normalizeRequestNumber(iid);
  if (number === null) return { ok: false, error: "Nomor MR tidak valid." };

  const method = (input.method ?? "merge").trim().toLowerCase() as CodeHostMergeMethod;
  if (!MERGE_METHODS.has(method)) {
    return { ok: false, error: `Metode merge tidak dikenal: ${method}.` };
  }

  // GitLab hanya punya squash; `rebase` diperlakukan sebagai merge biasa
  // (auto-rebase mengikuti setelan project).
  const body: Record<string, unknown> = {
    squash: method === "squash",
    should_remove_source_branch: true,
  };
  const title = input.commitTitle?.trim();
  if (title) body.merge_commit_message = title.slice(0, 200);
  const commitMessage = input.commitMessage?.trim();
  if (commitMessage) body.squash_commit_message = commitMessage.slice(0, 10_000);
  const sha = input.sha?.trim();
  if (sha) body.sha = sha;

  const res = await call<RawMergeRequest>(
    cfg,
    `/projects/${project.ref}/merge_requests/${number}/merge`,
    { method: "PUT", body },
  );
  if (!res.ok) return res;

  const data = res.data ?? {};
  const state = (data.state ?? "").toLowerCase();
  const merged = state === "merged" || Boolean(data.merged_at);
  let resultMessage = typeof data.message === "string" ? data.message : "";
  if (!resultMessage) {
    if (merged) resultMessage = "Merge request di-merge.";
    else if (state) resultMessage = `State MR: ${state}.`;
  }
  return {
    ok: true,
    status: res.status,
    data: { merged, message: resultMessage, sha: data.merge_commit_sha ?? data.sha ?? "" },
  };
}

export async function listMergeRequestNotes(
  cfg: GitlabConfig,
  iid: number,
): Promise<CodeHostResult<CodeHostPullRequestComment[]>> {
  const project = projectRef(cfg);
  if (!project.ok) return project;
  const number = normalizeRequestNumber(iid);
  if (number === null) return { ok: false, error: "Nomor MR tidak valid." };

  const res = await call<RawNote[]>(
    cfg,
    `/projects/${project.ref}/merge_requests/${number}/notes?per_page=100&sort=asc&order_by=created_at`,
    { method: "GET" },
  );
  if (!res.ok) return res;
  const notes = Array.isArray(res.data) ? res.data : [];
  const comments: CodeHostPullRequestComment[] = [];
  for (const note of notes) {
    if (note.system === true) continue;
    comments.push({
      id: typeof note.id === "number" ? note.id : 0,
      kind: "issue",
      author: note.author?.username ?? note.author?.name ?? "",
      body: note.body ?? "",
      path: "",
      line: null,
      diffHunk: "",
      createdAt: note.created_at ?? "",
      url: "",
      inReplyTo: null,
    });
  }
  return { ok: true, status: res.status, data: comments };
}

export async function getMergeRequestChecksReport(
  cfg: GitlabConfig,
  iid: number,
): Promise<CodeHostResult<CodeHostChecksReport>> {
  const project = projectRef(cfg);
  if (!project.ok) return project;
  const number = normalizeRequestNumber(iid);
  if (number === null) return { ok: false, error: "Nomor MR tidak valid." };

  const res = await call<RawMergeRequest>(
    cfg,
    `/projects/${project.ref}/merge_requests/${number}`,
    { method: "GET" },
  );
  if (!res.ok) return res;

  const raw = res.data ?? {};
  const merge = mergeability(raw);
  const pipelines = await pipelinesFor(cfg, project.ref, number);
  if (!pipelines.ok) {
    return {
      ok: true,
      status: res.status,
      data: emptyChecksReport(merge.mergeable, merge.state),
    };
  }

  const report: CodeHostChecksReport = {
    checks: pipelineChecks(pipelines.pipelines),
    mergeable: merge.mergeable,
    mergeableState: merge.state,
    failed: [],
  };
  const latest = pipelines.pipelines[0];
  if (latest && report.checks.state === "failure") {
    report.failed = await failedJobs(cfg, project.ref, latest);
  }
  return { ok: true, status: res.status, data: report };
}

export async function testGitlab(cfg: GitlabConfig): Promise<TestResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);

  if (!cfg.token?.trim()) {
    return { ok: false, message: "Token GitLab belum diisi.", latencyMs: elapsed() };
  }

  const project = projectRef(cfg);
  const path = project.ok ? `/projects/${project.ref}` : "/user";
  try {
    const res = await request(`${apiBase(cfg)}${path}`, {
      method: "GET",
      headers: authHeaders(cfg),
    });
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: project.ok
          ? `Project GitLab ${cfg.projectId} dapat diakses.`
          : "Koneksi GitLab berhasil.",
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
      message: `Gagal menghubungi GitLab: ${(error as Error).message}`,
      latencyMs: elapsed(),
    };
  }
}

/** NEXT-8: GitLab sebagai `CodeHostIntegration`. */
export function createGitlabCodeHost(cfg: GitlabConfig): CodeHostIntegration {
  const configError = (): string | null => {
    if (!cfg.token?.trim()) return "Token GitLab belum diisi (butuh scope `api`).";
    if (!cfg.projectId?.trim()) {
      return "Project ID/path GitLab belum diisi di integrasi project.";
    }
    return null;
  };

  return {
    provider: "gitlab",
    label: "GitLab",
    requestKind: "MR",
    isReady: () => configError() === null,
    configError,
    defaultBranch: () => cfg.defaultBranch || "main",
    createPullRequest: (input) => createMergeRequest(cfg, input),
    getPullRequest: (number, options) => getMergeRequest(cfg, number, options),
    listPullRequests: (options) => listMergeRequests(cfg, options ?? {}),
    listPullRequestsWithChecks: (options) => listMergeRequestsWithChecks(cfg, options ?? {}),
    mergePullRequest: (number, input) => mergeMergeRequest(cfg, number, input ?? {}),
    listPullRequestComments: (number) => listMergeRequestNotes(cfg, number),
    getPullRequestChecksReport: (number) => getMergeRequestChecksReport(cfg, number),
    testConnection: () => testGitlab(cfg),
  };
}
