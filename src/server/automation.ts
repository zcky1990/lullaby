/**
 * PROD-5 — automation penuh (LOCAL-721787).
 *
 * Melanjutkan `auto_build_on_in_progress` (`docs/automation.md`):
 *
 * ```
 * To Do → In Progress   → (auto build)              — auto_build_on_in_progress
 * In Progress → Test    → (build + review accepted) — auto_transition_after_build
 * branch → PR + pr_url  → (review accepted)         — auto_open_pr_after_review
 * ```
 *
 * Semua keputusan murni ada di `src/tickets/status.ts`
 * (`decideAutoTransition`, `hasTestStep`, `reviewOutcomeOf`, `ticketKeyForRun`);
 * modul ini hanya membaca setting, menyentuh DB/integrasi, lalu mencatat
 * `record("ticket.transitioned", …)` supaya muncul di timeline (PROD-1).
 *
 * Guard: run dibatalkan / masih ada `pendingChanges` / review ditolak / status
 * tiket sudah bukan In Progress → tidak ada transisi (idempotent).
 */
import { ClickUpConfig, GithubConfig, JiraConfig, LinearConfig } from "../config/schema.ts";
import { log } from "../core/logger.ts";
import {
  getAppSetting,
  getIntegration,
  getProject,
  listLocalTickets,
  type LocalTicketRow,
  setAppSetting,
  updateLocalTicket,
} from "../db/db.ts";
import { transitionTicket as transitionClickUpTicket } from "../integrations/clickup.ts";
import { checkGitRepository, getStatus } from "../integrations/git.ts";
import { createPullRequest } from "../integrations/github.ts";
import { transitionTicket as transitionJiraTicket } from "../integrations/jira.ts";
import { transitionTicket as transitionLinearTicket } from "../integrations/linear.ts";
import {
  decideAutoTransition,
  hasTestStep,
  reviewOutcomeOf,
  ticketKeyForRun,
  ticketKeyOf,
} from "../tickets/status.ts";
import type { Run } from "./chat/types.ts";
import { record } from "./http.ts";

export const AUTO_BUILD_ON_IN_PROGRESS_KEY = "auto_build_on_in_progress";
/** NEXT-6: auto-build To Do → In Progress dijalankan di worktree terisolasi. */
export const AUTO_BUILD_ISOLATED_WORKTREE_KEY = "auto_build_isolated_worktree";
export const AUTO_TRANSITION_AFTER_BUILD_KEY = "auto_transition_after_build";
export const AUTO_OPEN_PR_AFTER_REVIEW_KEY = "auto_open_pr_after_review";

export interface AutomationSettings {
  autoBuildOnInProgress: boolean;
  /** NEXT-6: auto-build memakai git worktree terisolasi (Build paralel). */
  autoBuildIsolatedWorktree: boolean;
  /** In Progress → Test/Done setelah Build sukses + Review diterima. */
  autoTransitionAfterBuild: boolean;
  /** Buka PR (PROD-4) setelah Review diterima, lalu tulis `pr_url` ke deskripsi. */
  autoOpenPrAfterReview: boolean;
}

export async function readAutomationSettings(): Promise<AutomationSettings> {
  const [build, isolated, transition, pr] = await Promise.all([
    getAppSetting(AUTO_BUILD_ON_IN_PROGRESS_KEY),
    getAppSetting(AUTO_BUILD_ISOLATED_WORKTREE_KEY),
    getAppSetting(AUTO_TRANSITION_AFTER_BUILD_KEY),
    getAppSetting(AUTO_OPEN_PR_AFTER_REVIEW_KEY),
  ]);
  return {
    autoBuildOnInProgress: build === "true",
    autoBuildIsolatedWorktree: isolated === "true",
    autoTransitionAfterBuild: transition === "true",
    autoOpenPrAfterReview: pr === "true",
  };
}

export async function writeAutomationSettings(
  settings: AutomationSettings,
): Promise<AutomationSettings> {
  await Promise.all([
    setAppSetting(
      AUTO_BUILD_ON_IN_PROGRESS_KEY,
      settings.autoBuildOnInProgress ? "true" : "false",
    ),
    setAppSetting(
      AUTO_BUILD_ISOLATED_WORKTREE_KEY,
      settings.autoBuildIsolatedWorktree ? "true" : "false",
    ),
    setAppSetting(
      AUTO_TRANSITION_AFTER_BUILD_KEY,
      settings.autoTransitionAfterBuild ? "true" : "false",
    ),
    setAppSetting(
      AUTO_OPEN_PR_AFTER_REVIEW_KEY,
      settings.autoOpenPrAfterReview ? "true" : "false",
    ),
  ]);
  return settings;
}

function parseLabels(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** Cari tiket lokal project berdasarkan key tampilan (`LOCAL-xxxxxx`) atau `jira_key`. */
async function findTicket(projectId: string, key: string): Promise<LocalTicketRow | null> {
  const wanted = key.trim().toUpperCase();
  if (!wanted) return null;
  const rows = await listLocalTickets(projectId);
  return rows.find((row) =>
    ticketKeyOf(row).toUpperCase() === wanted ||
    (row.jira_key ?? "").toUpperCase() === wanted
  ) ?? null;
}

/** JSON config integrasi → config tervalidasi (null bila rusak/tidak lengkap). */
function parseIntegrationConfig<T>(
  raw: string,
  schema: { safeParse: (value: unknown) => { success: boolean; data?: unknown } },
): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(raw) as unknown);
    return parsed.success ? (parsed.data as T) : null;
  } catch {
    return null;
  }
}

/**
 * Transisi tiket remote (Jira/ClickUp/Linear). Best-effort: kegagalan remote tidak
 * membatalkan automation lokal (hanya dicatat di log).
 */
async function transitionRemoteTicket(
  projectId: string,
  key: string,
  provider: string | null,
  to: string,
): Promise<boolean> {
  try {
    if (provider === "clickup") {
      const row = await getIntegration(projectId, "clickup");
      const cfg = row ? parseIntegrationConfig<ClickUpConfig>(row.config, ClickUpConfig) : null;
      if (!cfg) return false;
      await transitionClickUpTicket(cfg, key, to);
      return true;
    }
    if (provider === "linear") {
      const row = await getIntegration(projectId, "linear");
      const cfg = row ? parseIntegrationConfig<LinearConfig>(row.config, LinearConfig) : null;
      if (!cfg) return false;
      await transitionLinearTicket(cfg, key, to);
      return true;
    }
    if (provider && provider !== "jira") return false;
    const row = await getIntegration(projectId, "jira");
    const cfg = row ? parseIntegrationConfig<JiraConfig>(row.config, JiraConfig) : null;
    if (!cfg) return false;
    await transitionJiraTicket(cfg, key, to);
    return true;
  } catch (error) {
    log.debug("automation: remote transition skipped", { key, error: String(error) });
    return false;
  }
}

export interface TicketTransitionRequest {
  projectId: string;
  /** Tiket lokal (kalau ada) — sumber status sekarang + target `updateLocalTicket`. */
  ticket: LocalTicketRow | null;
  key: string;
  from: string;
  to: string;
  /** Siapa yang memicu (mis. `auto_build`). */
  trigger: string;
}

/**
 * Pindahkan tiket ke kolom kanonik (`Test` / `Done`) lalu catat
 * `ticket.transitioned` (PROD-1 → muncul di timeline / Activity feed).
 */
export async function applyTicketTransition(
  request: TicketTransitionRequest,
): Promise<{ remote: boolean } | null> {
  let remote = false;
  if (request.ticket) {
    await updateLocalTicket(request.ticket.id, { status: request.to });
    if (request.ticket.jira_key) {
      remote = await transitionRemoteTicket(
        request.projectId,
        request.ticket.jira_key,
        request.ticket.sync_provider,
        request.to,
      );
    }
  } else {
    remote = await transitionRemoteTicket(request.projectId, request.key, null, request.to);
    if (!remote) return null;
  }

  await record("ticket.transitioned", {
    projectId: request.projectId,
    key: request.key,
    ticketId: request.ticket?.id ?? null,
    from: request.from,
    to: request.to,
    trigger: request.trigger,
    remote,
  });
  return { remote };
}

/** Judul + body PR dari tiket (deterministik, tanpa LLM). */
function pullRequestDraft(key: string, ticket: LocalTicketRow | null) {
  const title = `${key}: ${ticket?.title ?? key}`.slice(0, 200);
  const description = ticket?.description?.trim() ?? "";
  const body = [description, `Tiket: ${key}`].filter(Boolean).join("\n\n");
  return { title, body: body.slice(0, 20_000) };
}

/**
 * Buat PR untuk branch aktif workspace (PROD-4). Mengembalikan URL PR atau
 * `null` bila integrasi GitHub / workspace / branch belum siap.
 */
async function openPullRequest(
  projectId: string,
  key: string,
  ticket: LocalTicketRow | null,
  headOverride?: string,
): Promise<string | null> {
  const project = await getProject(projectId);
  const workspace = project?.workspace_path?.trim();
  if (!project || !workspace) return null;

  const row = await getIntegration(projectId, "github");
  const cfg = row ? parseIntegrationConfig<GithubConfig>(row.config, GithubConfig) : null;
  if (!cfg) return null;

  // `project.github_repo` ("org/repo") mengisi org/repo yang kosong di integrasi.
  const [org, repo] = (project.github_repo ?? "").trim().replace(/\.git$/, "").split("/");
  if (!cfg.org && org) cfg.org = org;
  if (!cfg.repo && repo) cfg.repo = repo;
  if (!cfg.token?.trim() || !cfg.org || !cfg.repo) return null;

  const check = await checkGitRepository(workspace);
  if (!check.ok) return null;
  let head = headOverride?.trim() ?? "";
  if (!head) {
    try {
      head = (await getStatus(check.cwd)).branch ?? "";
    } catch {
      head = "";
    }
  }
  const base = cfg.defaultBranch || "main";
  if (!head || head === base) return null;

  const draft = pullRequestDraft(key, ticket);
  const created = await createPullRequest(cfg, { ...draft, head, base });
  if (!created.ok) {
    log.debug("automation: create PR failed", { key, error: created.error });
    return null;
  }
  await record("github.pull_request_created", {
    projectId,
    number: created.data.number,
    url: created.data.url,
    head,
    base,
    trigger: "auto_open_pr_after_review",
  });
  return created.data.url;
}

/** Tulis `PR: <url>` ke deskripsi tiket lokal (idempoten). */
async function attachPullRequestUrl(ticket: LocalTicketRow, url: string): Promise<boolean> {
  const description = ticket.description ?? "";
  if (description.includes(url)) return false;
  const line = `PR: ${url}`;
  const next = description.trim() ? `${description.trim()}\n\n${line}` : line;
  await updateLocalTicket(ticket.id, { description: next });
  return true;
}

export interface AutomationRunResult {
  transitioned?: { from: string; to: string; remote: boolean };
  prUrl?: string;
  skipped?: string;
}

export interface AutomationRunContext {
  projectId: string;
  ticketKey: string;
  mode: "plan" | "build";
  cancelled: boolean;
  pendingChanges: number;
  /** true = pengguna menolak minimal satu hunk di tab Review. */
  rejected: boolean;
  /** NEXT-6: branch worktree terisolasi → dipakai sebagai `head` saat membuka PR. */
  worktreeBranch?: string;
}

/**
 * Automation setelah Build + Review selesai.
 *
 * Dipanggil dari dua hook: `finishRun` (`chat/agent.ts`) saat run selesai tanpa
 * review tertunda, dan `settle` (`chat/review.ts`) saat antrean Review habis
 * untuk run yang sudah selesai.
 */
export async function runAutomationAfterReview(
  ctx: AutomationRunContext,
): Promise<AutomationRunResult> {
  const key = ctx.ticketKey.trim();
  if (!key) return { skipped: "no_ticket" };

  const settings = await readAutomationSettings();
  if (!settings.autoTransitionAfterBuild && !settings.autoOpenPrAfterReview) {
    return { skipped: "setting_off" };
  }

  const outcome = reviewOutcomeOf({
    cancelled: ctx.cancelled,
    pendingChanges: ctx.pendingChanges,
    rejected: ctx.rejected,
  });
  if (outcome === "pending") return { skipped: "review_pending" };

  const ticket = await findTicket(ctx.projectId, key);
  const result: AutomationRunResult = {};

  const decision = decideAutoTransition({
    enabled: settings.autoTransitionAfterBuild,
    mode: ctx.mode,
    outcome,
    currentStatus: ticket?.status ?? null,
    pendingChanges: ctx.pendingChanges,
    hasTestStep: hasTestStep({
      labels: ticket ? parseLabels(ticket.labels) : [],
      description: ticket?.description ?? "",
    }),
  });

  if (decision.action === "transition") {
    const applied = await applyTicketTransition({
      projectId: ctx.projectId,
      ticket,
      key,
      from: decision.from,
      to: decision.to,
      trigger: "auto_build",
    });
    if (applied) {
      result.transitioned = { from: decision.from, to: decision.to, remote: applied.remote };
    }
  } else if (!settings.autoOpenPrAfterReview) {
    result.skipped = decision.reason;
  }

  // PR hanya setelah Build sukses + Review diterima (bukan plan / dibatalkan).
  if (
    settings.autoOpenPrAfterReview && ctx.mode === "build" && outcome === "accepted" && ticket
  ) {
    try {
      const url = await openPullRequest(ctx.projectId, key, ticket, ctx.worktreeBranch);
      if (url) {
        await attachPullRequestUrl(ticket, url);
        result.prUrl = url;
      }
    } catch (error) {
      log.debug("automation: PR step skipped", { key, error: String(error) });
    }
  }

  return result;
}

/** Prompt user pertama sebuah run (auto-build mengirim prompt tiket di sini). */
function firstUserPrompt(run: Run): string | undefined {
  for (const turn of run.turns) {
    if (turn.role === "user") return turn.content;
  }
  return undefined;
}

/**
 * Hook dari `chat/agent.ts` + `chat/review.ts`.
 *
 * Idempotent per run (`run.automationDone`), tidak pernah melempar error, dan
 * tidak melakukan apa pun untuk chat manual (tanpa key tiket di prompt).
 */
export async function notifyAutomationAfterRun(run: Run): Promise<void> {
  const key = ticketKeyForRun({
    ticketKey: run.ticketKey,
    prompt: firstUserPrompt(run),
  });
  if (!key) return;
  if (run.automationDone) return;

  const pendingChanges = run.pendingChanges.size;
  // Review belum selesai: tunggu `settle` di chat/review.ts memanggil lagi.
  if (!run.cancelled && pendingChanges > 0) return;

  run.automationDone = true;
  try {
    const result = await runAutomationAfterReview({
      projectId: run.projectId,
      ticketKey: key,
      mode: run.mode,
      cancelled: run.cancelled === true,
      pendingChanges,
      rejected: run.reviewRejected === true,
      ...(run.worktreeBranch ? { worktreeBranch: run.worktreeBranch } : {}),
    });
    if (result.transitioned || result.prUrl) {
      log.debug("automation applied after review", {
        key,
        to: result.transitioned?.to,
        prUrl: result.prUrl,
      });
    }
  } catch (error) {
    log.debug("automation after review failed", { key, error: String(error) });
  }
}
