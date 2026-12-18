import { z } from "zod";
import { CodeHostProvider } from "../../config/schema.ts";
import {
  getLlmProvider,
  getLocalTicket,
  getProject,
  listLlmProviders,
  type ProjectRow,
  updateLocalTicket,
} from "../../db/db.ts";
import type {
  CodeHostFailure,
  CodeHostIntegration,
  CodeHostMergeMethod,
} from "../../integrations/code-host.ts";
import {
  checkGitRepository,
  checkoutBranch,
  fetchRemote,
  getStatus,
} from "../../integrations/git.ts";
import {
  activeCodeHostProvider,
  listCodeHostProviders,
  resolveCodeHost,
  writeCodeHostProvider,
} from "../code-host.ts";
import { collectCodeReviewContext } from "../code-review.ts";
import { complete } from "../chat/llm.ts";
import type { ChatTurn } from "../chat/types.ts";
import { isAuthorized, json, maskConfigSecrets, readJson, record } from "../http.ts";

/**
 * PROD-4 (LOCAL-82B8E0) — alur pull request; NEXT-8 (`LOCAL-5E7F94`)
 * digeneralisasi ke `CodeHostIntegration` (GitHub / GitLab / Bitbucket).
 *
 * ```
 * POST /api/projects/:id/github/pull-request     (?provider=gitlab|bitbucket)
 *      body { title?, body?, head?, base?, draft?, generate?, providerId?, ticketId? }
 * GET  /api/projects/:id/github/pull-request?number=12      → detail + checks
 * GET  /api/projects/:id/github/pull-request?head=branch     → daftar PR (open)
 * GET  /api/projects/:id/code-host                           → provider aktif + status
 * POST /api/projects/:id/code-host  body { provider }        → pilih provider aktif
 * ```
 *
 * - Token diambil dari integrasi code hosting project (default: provider yang
 *   dipilih di Project Settings, fallback GitHub → GitLab → Bitbucket).
 * - Provider yang sama melayani semua operasi; `PR`/`MR` mengikuti provider.
 * - `head` default = branch aktif workspace, `base` default = `defaultBranch`
 *   integrasi (`main`).
 * - `generate: true` → judul/body dibuat LLM dari `git diff` (satu kali
 *   `chat/completions`; dilewati kalau tidak ada provider LLM).
 * - `ticketId` → URL PR ditulis ke deskripsi tiket lokal (`updateLocalTicket`).
 * - `?secrets=1` → ikut kirim konfigurasi integrasi yang sudah di-masking
 *   (`maskConfigSecrets`), berguna untuk memastikan org/repo/token terbaca.
 *
 * Dipasang di `main.ts` sebelum router inti, jadi `router.ts` tidak berubah.
 * Mengembalikan `null` bila path bukan milik modul ini.
 */
const PR_PATTERN = /^\/api\/projects\/([^/]+)\/(?:github|code-host)\/pull-request$/;
/** NEXT-8: pemilih provider code hosting (Project Settings → Code). */
const CODE_HOST_PATTERN = /^\/api\/projects\/([^/]+)\/code-host$/;
const CodeHostProviderInput = z.object({ provider: CodeHostProvider });

/**
 * NEXT-7 (`LOCAL-95E5B8`) — PR Inbox: daftar PR, merge, checkout, komentar
 * review, dan log check-run yang gagal.
 *
 * ```
 * GET  /api/projects/:id/github/pulls?state=open&limit=10&checks=1
 * POST /api/projects/:id/github/pulls/12/merge     body { method }
 * POST /api/projects/:id/github/pulls/12/checkout
 * GET  /api/projects/:id/github/pulls/12/comments
 * GET  /api/projects/:id/github/pulls/12/checks
 * ```
 */
const PR_INBOX_PATTERN =
  /^\/api\/projects\/([^/]+)\/(?:github|code-host)\/pulls(?:|\/(\d+)\/([a-z]+))$/;
const PR_INBOX_ACTIONS = new Set(["merge", "checkout", "comments", "checks"]);

const MAX_DIFF_CHARS = 12_000;
const MAX_BODY_CHARS = 20_000;

const MergePullRequestRouteInput = z.object({
  method: z.enum(["merge", "squash", "rebase"]).optional(),
  commitTitle: z.string().trim().max(200).optional(),
  commitMessage: z.string().max(10_000).optional(),
  sha: z.string().trim().max(80).optional(),
});

/** Branch PR di-checkout ke workspace project (fetch best-effort dulu). */
async function checkoutPullRequestBranch(
  project: ProjectRow,
  branch: string,
): Promise<{ ok: true; branch: string; output: string } | { ok: false; error: string }> {
  const workspace = project.workspace_path?.trim();
  if (!workspace) return { ok: false, error: "Workspace project belum diatur." };
  const check = await checkGitRepository(workspace);
  if (!check.ok) return { ok: false, error: check.error ?? "Workspace bukan git repository." };

  try {
    await fetchRemote(check.cwd).catch(() => "");
    await checkoutBranch(check.cwd, branch);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  return { ok: true, branch, output: `Checkout ${branch}.` };
}

const CreatePullRequestRouteInput = z.object({
  title: z.string().trim().max(200).optional(),
  body: z.string().max(MAX_BODY_CHARS).optional(),
  head: z.string().trim().max(200).optional(),
  base: z.string().trim().max(200).optional(),
  draft: z.boolean().optional(),
  generate: z.boolean().optional(),
  providerId: z.string().trim().max(80).optional(),
  ticketId: z.string().trim().max(120).optional(),
});

const PR_SYSTEM_PROMPT = [
  "Kamu menulis judul dan deskripsi pull request dari diff git.",
  'Jawab HANYA dengan JSON: {"title": "...", "body": "..."}.',
  "Judul maksimal 72 karakter, tanpa prefix `feat:`/`fix:` bila tidak perlu.",
  "Body berupa markdown ringkas: ringkasan perubahan, lalu poin-poin utama.",
].join(" ");

interface PrContext {
  project: ProjectRow;
  provider: CodeHostProvider;
  integration: CodeHostIntegration;
  /** Konfigurasi mentah (dengan secret) — hanya untuk `maskConfigSecrets`. */
  rawConfig: Record<string, unknown>;
}

async function resolveContext(
  projectId: string,
  providerOverride?: string | null,
): Promise<PrContext | Response> {
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  const resolved = await resolveCodeHost(projectId, {
    provider: providerOverride,
    githubRepo: project.github_repo,
  });
  if (!resolved.ok) return json({ error: resolved.error }, 400);

  return {
    project,
    provider: resolved.value.provider,
    integration: resolved.value.integration,
    rawConfig: resolved.value.rawConfig,
  };
}

function upstreamFailure(failure: CodeHostFailure): Response {
  return json(
    {
      error: failure.error,
      upstreamStatus: failure.status ?? null,
      detail: failure.detail ?? null,
    },
    502,
  );
}

/** Nama event timeline: `github.pull_request_created`, `gitlab.…`, dst. */
function hostEvent(provider: CodeHostProvider, action: string): string {
  return `${provider}.${action}`;
}

/** Branch aktif workspace project ("" bila bukan repo git / gagal). */
async function currentBranch(project: ProjectRow): Promise<string> {
  const workspace = project.workspace_path?.trim();
  if (!workspace) return "";
  const check = await checkGitRepository(workspace);
  if (!check.ok) return "";
  try {
    return (await getStatus(check.cwd)).branch ?? "";
  } catch {
    return "";
  }
}

/** Buang pagar kode ```json … ``` dari jawaban LLM. */
function stripFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z]*\n([\s\S]*?)\n?```$/.exec(trimmed);
  return (fenced ? fenced[1] : trimmed).trim();
}

/**
 * Judul + body PR dari jawaban LLM. Menerima JSON `{title, body}`; bila bukan
 * JSON, baris pertama jadi judul dan sisanya jadi body.
 */
export function parsePullRequestText(text: string): { title: string; body: string } | null {
  const clean = stripFences(text ?? "");
  if (!clean) return null;

  if (clean.startsWith("{")) {
    try {
      const parsed = JSON.parse(clean) as { title?: unknown; body?: unknown };
      const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
      const body = typeof parsed.body === "string" ? parsed.body.trim() : "";
      if (title) return { title: title.slice(0, 200), body: body.slice(0, MAX_BODY_CHARS) };
    } catch {
      // lanjut ke fallback baris
    }
  }

  const [first, ...rest] = clean.split(/\r?\n/);
  const title = first?.replace(/^#+\s*/, "").trim() ?? "";
  if (!title) return null;
  return {
    title: title.slice(0, 200),
    body: rest.join("\n").trim().slice(0, MAX_BODY_CHARS),
  };
}

/** Satu kali `chat/completions` dari `git diff` (butuh provider LLM). */
async function generatePullRequestText(
  project: ProjectRow,
  providerId?: string,
): Promise<{ title: string; body: string } | null> {
  const workspace = project.workspace_path?.trim();
  if (!workspace) return null;

  const provider = providerId ? await getLlmProvider(providerId) : null;
  const resolved = provider ?? (await listLlmProviders())[0] ?? null;
  if (!resolved) return null;

  try {
    const context = await collectCodeReviewContext(workspace);
    const turns: ChatTurn[] = [
      { role: "system", content: PR_SYSTEM_PROMPT },
      { role: "user", content: context.slice(0, MAX_DIFF_CHARS) },
    ];
    const result = await complete(resolved, turns, [], 0.3, 900);
    return parsePullRequestText(result.text);
  } catch {
    // Generasi opsional: gagal LLM tidak boleh membatalkan pembuatan PR.
    return null;
  }
}

/** Tulis URL PR ke deskripsi tiket lokal (idempoten). */
async function attachPullRequestToTicket(
  ticketId: string,
  projectId: string,
  url: string,
): Promise<{ id: string; key: string; updated: boolean } | null> {
  const ticket = await getLocalTicket(ticketId);
  if (!ticket || ticket.project_id !== projectId) return null;

  const key = ticket.jira_key ?? `LOCAL-${ticket.id.slice(0, 6).toUpperCase()}`;
  const description = ticket.description ?? "";
  if (description.includes(url)) return { id: ticket.id, key, updated: false };

  const line = `PR: ${url}`;
  const next = description.trim() ? `${description.trim()}\n\n${line}` : line;
  await updateLocalTicket(ticket.id, { description: next });
  return { id: ticket.id, key, updated: true };
}

/** Handler PR Inbox (NEXT-7); `null` bila path bukan milik modul ini. */
async function handlePrInbox(req: Request, url: URL): Promise<Response | null> {
  const match = PR_INBOX_PATTERN.exec(url.pathname);
  if (!match) return null;

  const method = req.method.toUpperCase();
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const projectId = decodeURIComponent(match[1]);
  const numberRaw = match[2];
  const action = match[3] ?? "";
  if (action && !PR_INBOX_ACTIONS.has(action)) return null;
  const providerOverride = url.searchParams.get("provider");

  if (!numberRaw) {
    if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const ctx = await resolveContext(projectId, providerOverride);
    if (ctx instanceof Response) return ctx;
    const state = url.searchParams.get("state");
    const limitRaw = Number(url.searchParams.get("limit") ?? 10);
    try {
      const list = await ctx.integration.listPullRequestsWithChecks({
        state: state === "closed" || state === "all" ? state : "open",
        limit: Number.isFinite(limitRaw) ? limitRaw : 10,
        checks: url.searchParams.get("checks") !== "0",
        head: url.searchParams.get("head") ?? undefined,
      });
      if (!list.ok) return upstreamFailure(list);
      return json({
        ok: true,
        provider: ctx.provider,
        pullRequests: list.data,
      });
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
  }

  const number = Number(numberRaw);
  if (!Number.isInteger(number) || number <= 0) {
    return json({ error: "Nomor PR tidak valid." }, 400);
  }

  if (action === "comments") {
    if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const ctx = await resolveContext(projectId, providerOverride);
    if (ctx instanceof Response) return ctx;
    try {
      const comments = await ctx.integration.listPullRequestComments(number);
      if (!comments.ok) return upstreamFailure(comments);
      return json({ ok: true, provider: ctx.provider, comments: comments.data });
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
  }

  if (action === "checks") {
    if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const ctx = await resolveContext(projectId, providerOverride);
    if (ctx instanceof Response) return ctx;
    try {
      const report = await ctx.integration.getPullRequestChecksReport(number);
      if (!report.ok) return upstreamFailure(report);
      return json({ ok: true, provider: ctx.provider, ...report.data });
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
  }

  if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const ctx = await resolveContext(projectId, providerOverride);
  if (ctx instanceof Response) return ctx;

  if (action === "merge") {
    const parsed = MergePullRequestRouteInput.safeParse(await readJson(req));
    if (!parsed.success) {
      return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
    }
    try {
      const merged = await ctx.integration.mergePullRequest(number, {
        method: parsed.data.method as CodeHostMergeMethod | undefined,
        commitTitle: parsed.data.commitTitle,
        commitMessage: parsed.data.commitMessage,
        sha: parsed.data.sha,
      });
      if (!merged.ok) return upstreamFailure(merged);
      await record("github.pr_merged", {
        projectId,
        provider: ctx.provider,
        number,
        method: parsed.data.method ?? "merge",
        merged: merged.data.merged,
      });
      return json({ ok: true, provider: ctx.provider, merge: merged.data });
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
  }

  // action === "checkout": butuh branch head PR dari detail provider.
  try {
    const detail = await ctx.integration.getPullRequest(number, { checks: false });
    if (!detail.ok) return upstreamFailure(detail);
    const branch = detail.data.head.trim();
    if (!branch) return json({ error: "Branch head PR tidak diketahui." }, 400);
    const result = await checkoutPullRequestBranch(ctx.project, branch);
    if (!result.ok) return json({ error: result.error }, 400);
    await record("github.pr_checked_out", {
      projectId,
      provider: ctx.provider,
      number,
      branch,
    });
    return json({ ok: true, branch: result.branch, output: result.output });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
}

/**
 * NEXT-8: `GET /api/projects/:id/code-host` → provider aktif + status ketiga
 * provider; `POST` body `{ provider }` → simpan pilihan provider project.
 */
async function handleCodeHostProvider(req: Request, url: URL): Promise<Response | null> {
  const match = CODE_HOST_PATTERN.exec(url.pathname);
  if (!match) return null;

  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const projectId = decodeURIComponent(match[1]);
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  if (method === "POST") {
    const parsed = CodeHostProviderInput.safeParse(await readJson(req));
    if (!parsed.success) {
      return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
    }
    await writeCodeHostProvider(projectId, parsed.data.provider);
  }

  const [providers, active] = await Promise.all([
    listCodeHostProviders(projectId, project.github_repo),
    activeCodeHostProvider(projectId),
  ]);
  return json({ ok: true, active, providers });
}

export async function handleGithubPrRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const provider = await handleCodeHostProvider(req, url);
  if (provider) return provider;
  const inbox = await handlePrInbox(req, url);
  if (inbox) return inbox;
  const match = PR_PATTERN.exec(url.pathname);
  if (!match) return null;

  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const projectId = decodeURIComponent(match[1]);
  const ctx = await resolveContext(projectId, url.searchParams.get("provider"));
  if (ctx instanceof Response) return ctx;

  const includeSecrets = url.searchParams.get("secrets") === "1";
  const extra = includeSecrets ? { integration: maskConfigSecrets(ctx.rawConfig) } : {};
  const providerInfo = { provider: ctx.provider, requestKind: ctx.integration.requestKind };

  try {
    if (method === "GET") {
      const numberRaw = url.searchParams.get("number")?.trim() ?? "";
      if (numberRaw) {
        const number = Number(numberRaw);
        if (!Number.isInteger(number) || number <= 0) {
          return json({ error: "number tidak valid." }, 400);
        }
        const detail = await ctx.integration.getPullRequest(number);
        if (!detail.ok) return upstreamFailure(detail);
        return json({ ok: true, pullRequest: detail.data, ...providerInfo, ...extra });
      }
      const list = await ctx.integration.listPullRequests({
        head: url.searchParams.get("head") ?? undefined,
      });
      if (!list.ok) return upstreamFailure(list);
      return json({ ok: true, pullRequests: list.data, ...providerInfo, ...extra });
    }

    const parsed = CreatePullRequestRouteInput.safeParse(await readJson(req));
    if (!parsed.success) {
      return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
    }
    const input = parsed.data;

    const head = input.head?.trim() || await currentBranch(ctx.project);
    const base = input.base?.trim() || ctx.integration.defaultBranch() || "main";
    if (!head) {
      return json({ error: "Branch head tidak diketahui — isi `head` manual." }, 400);
    }
    if (head === base) {
      return json({ error: `Branch head dan base sama (${head}).` }, 400);
    }

    let title = input.title?.trim() ?? "";
    let body = input.body?.trim() ?? "";
    let generated = false;
    if (input.generate && (!title || !body)) {
      const draft = await generatePullRequestText(ctx.project, input.providerId);
      if (draft) {
        if (!title) title = draft.title;
        if (!body) body = draft.body;
        generated = true;
      }
    }
    if (!title) title = `${ctx.integration.requestKind} ${head} → ${base}`;

    const created = await ctx.integration.createPullRequest({
      title,
      body,
      head,
      base,
      draft: input.draft,
    });
    if (!created.ok) return upstreamFailure(created);

    const pr = created.data;
    await record(hostEvent(ctx.provider, "pull_request_created"), {
      projectId,
      provider: ctx.provider,
      number: pr.number,
      url: pr.url,
      head,
      base,
      generated,
    });

    const ticket = input.ticketId
      ? await attachPullRequestToTicket(input.ticketId, projectId, pr.url)
      : null;

    return json({
      ok: true,
      pullRequest: pr,
      pr_url: pr.url,
      generated,
      ...providerInfo,
      ...(ticket ? { ticket } : {}),
      ...extra,
    });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
}
