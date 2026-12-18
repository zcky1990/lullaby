import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleSlash,
  ExternalLink,
  GitMerge,
  MessageSquare,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { dispatchAutoBuild } from "@/lib/auto-build-events";
import { requestChatOpen } from "@/lib/chat-drag";
import { type CodeHostProvider, codeHostLabel } from "@/lib/code-host";
import {
  checkoutGithubPullRequest,
  fetchGithubFailedChecks,
  fetchGithubPullRequestComments,
  type GithubChecksSummary,
  type GithubCheckRunDetail,
  type GithubMergeMethod,
  type GithubPullRequestRow,
  type GithubReviewComment,
  listGithubPullRequestInbox,
  mergeGithubPullRequest,
} from "@/lib/github-pr-api";
import { useI18n } from "@/lib/i18n";
import {
  applyMergeDetail,
  buildFailedChecksPrompt,
  buildReviewCommentsPrompt,
  canMergePullRequest,
  ciBadgeKey,
  ciBadgeState,
  mergeableBadgeKey,
} from "@/lib/pr-inbox";
import { cn } from "@/lib/utils";

/**
 * Sub-tab **Pull Requests** di tab Git (NEXT-7 · LOCAL-95E5B8).
 *
 * Daftar PR terbuka + status CI + `mergeable`, tombol Merge / Squash / Rebase,
 * checkout branch PR, viewer komentar review (dengan potongan diff inline), dan
 * dua aksi AI yang memulai Build chat dengan konteks komentar / check-run gagal.
 *
 * Semua panggilan GitHub lewat server (`src/server/routes/github-pr.ts`); token
 * tetap di integrasi project, komponen ini tidak pernah memegang secret.
 */
export interface GitPrInboxProps {
  projectId: string | null;
  /** Branch aktif workspace (penanda PR milik branch ini). */
  currentBranch?: string;
  /** NEXT-8: provider aktif (label "Buka di GitHub/GitLab/Bitbucket"). */
  provider?: CodeHostProvider | null;
  /** Dipanggil setelah checkout branch PR supaya status git dimuat ulang. */
  onCheckedOut?: () => void | Promise<void>;
}

const MERGE_METHODS: GithubMergeMethod[] = ["merge", "squash", "rebase"];

export function GitPrInbox({ projectId, currentBranch, provider, onCheckedOut }: GitPrInboxProps) {
  const { t } = useI18n();
  const hostLabel = codeHostLabel(provider);
  const [pullRequests, setPullRequests] = useState<GithubPullRequestRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [selected, setSelected] = useState<number | null>(null);
  const [comments, setComments] = useState<GithubReviewComment[]>([]);
  const [failed, setFailed] = useState<GithubCheckRunDetail[]>([]);
  const [detailChecks, setDetailChecks] = useState<GithubChecksSummary | undefined>();
  /**
   * `mergeable` dari detail PR (`GET /pulls/:n/checks`). Daftar PR GitHub
   * sering mengirim `null`, jadi nilai ini yang dipakai untuk mengaktifkan
   * tombol Merge setelah PR dipilih.
   */
  const [detailMergeable, setDetailMergeable] = useState<
    { mergeable: boolean | null; mergeableState: string } | undefined
  >();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId) {
      setPullRequests([]);
      return;
    }
    setLoading(true);
    setError(undefined);
    try {
      const result = await listGithubPullRequestInbox(projectId, { limit: 15 });
      setPullRequests(result.pullRequests);
      setSelected((current) => {
        if (current && result.pullRequests.some((pr) => pr.number === current)) return current;
        return result.pullRequests[0]?.number ?? null;
      });
    } catch (e) {
      setError((e as Error).message);
      setPullRequests([]);
      setSelected(null);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setNotice(undefined);
    setError(undefined);
    setComments([]);
    setFailed([]);
    setDetailChecks(undefined);
    setDetailMergeable(undefined);
    setSelected(null);
    void load();
  }, [load]);

  const selectedPr = pullRequests.find((pr) => pr.number === selected) ?? null;

  useEffect(() => {
    if (!projectId || !selected) return;
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(undefined);
    setComments([]);
    setFailed([]);
    setDetailChecks(undefined);
    setDetailMergeable(undefined);
    Promise.all([
      fetchGithubPullRequestComments(projectId, selected),
      fetchGithubFailedChecks(projectId, selected),
    ])
      .then(([commentRes, checkRes]) => {
        if (cancelled) return;
        setComments(commentRes.comments);
        setFailed(checkRes.failed);
        setDetailChecks(checkRes.checks);
        setDetailMergeable({
          mergeable: checkRes.mergeable,
          mergeableState: checkRes.mergeableState,
        });
      })
      .catch((e) => {
        if (!cancelled) setDetailError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, selected]);

  /**
   * PR terpilih + `mergeable`/`checks` hasil detail. Daftar PR GitHub sering
   * mengirim `mergeable: null`, jadi nilai boolean dari detail yang dipakai
   * supaya tombol Merge tidak terkunci.
   */
  const effectivePr: GithubPullRequestRow | null = selectedPr
    ? applyMergeDetail(selectedPr, detailMergeable, detailChecks)
    : null;

  const merge = async (method: GithubMergeMethod) => {
    if (!projectId || !selectedPr || busy) return;
    setBusy(method);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await mergeGithubPullRequest(projectId, selectedPr.number, { method });
      setNotice(
        result.merge.merged
          ? t("git.pr.inbox.mergeDone", { number: selectedPr.number, method })
          : result.merge.message || t("git.pr.inbox.mergePending", { number: selectedPr.number }),
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const checkout = async () => {
    if (!projectId || !selectedPr || busy) return;
    setBusy("checkout");
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await checkoutGithubPullRequest(projectId, selectedPr.number);
      setNotice(t("git.pr.inbox.checkoutDone", { branch: result.branch }));
      await onCheckedOut?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleCommentsWithAi = () => {
    if (!projectId || !selectedPr) return;
    requestChatOpen();
    dispatchAutoBuild({
      projectId,
      key: `PR-${selectedPr.number}`,
      summary: selectedPr.title,
      prompt: buildReviewCommentsPrompt({
        number: selectedPr.number,
        title: selectedPr.title,
        head: selectedPr.head,
        comments,
      }),
    });
    setNotice(t("git.pr.inbox.ai.started"));
  };

  const fixCiWithAi = () => {
    if (!projectId || !selectedPr) return;
    requestChatOpen();
    dispatchAutoBuild({
      projectId,
      key: `PR-${selectedPr.number}`,
      summary: selectedPr.title,
      prompt: buildFailedChecksPrompt({
        number: selectedPr.number,
        title: selectedPr.title,
        head: selectedPr.head,
        failed,
      }),
    });
    setNotice(t("git.pr.inbox.ai.started"));
  };

  if (!projectId) {
    return (
      <p className="p-6 text-center text-xs text-muted-foreground">
        {t("git.pr.disabledHint")}
      </p>
    );
  }

  const checks = effectivePr?.checks;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="flex h-full min-h-0">
          <div className="flex min-h-0 w-[42%] min-w-56 flex-col border-r">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {loading && pullRequests.length === 0 ? (
                <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                  <Spinner />
                  {t("git.pr.inbox.loading")}
                </div>
              ) : pullRequests.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t("git.pr.inbox.empty")}
                </p>
              ) : (
                pullRequests.map((pr) => {
                  const active = pr.number === selected;
                  const state = ciBadgeState(pr.checks);
                  return (
                    <button
                      key={pr.number}
                      type="button"
                      onClick={() => setSelected(pr.number)}
                      className={cn(
                        "flex w-full flex-col gap-1 border-b px-3 py-2 text-left transition-colors hover:bg-accent/70",
                        active && "bg-accent",
                      )}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-muted-foreground">
                          #{pr.number}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs">{pr.title}</span>
                        <CiIcon state={state} />
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="truncate font-mono text-[10px] text-muted-foreground">
                          {pr.head} → {pr.base}
                        </span>
                        {pr.draft ? (
                          <Badge variant="outline" className="h-4 px-1 text-[9px]">
                            {t("git.pr.inbox.draft")}
                          </Badge>
                        ) : null}
                        {currentBranch && pr.head === currentBranch ? (
                          <Badge variant="secondary" className="h-4 px-1 text-[9px]">
                            {t("git.pr.inbox.current")}
                          </Badge>
                        ) : null}
                        <Badge variant="outline" className="h-4 px-1 text-[9px]">
                          {t(ciBadgeKey(pr.checks))}
                        </Badge>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
            <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/20 px-2 py-1.5">
              <span className="text-[11px] text-muted-foreground">
                {t("git.pr.inbox.count", { count: pullRequests.length })}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => void load()}
                disabled={loading || Boolean(busy)}
                data-icon="inline-start"
              >
                {loading ? <Spinner /> : <RefreshCw />}
                {t("git.tab.refresh")}
              </Button>
            </div>
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {selectedPr && effectivePr
              ? (
                <>
                  <div className="flex shrink-0 flex-col gap-1.5 border-b bg-muted/30 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        #{selectedPr.number}
                      </Badge>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">
                        {selectedPr.title}
                      </span>
                      {selectedPr.url
                        ? (
                          <a
                            href={selectedPr.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-primary underline"
                          >
                            <ExternalLink className="size-3" />
                            {t("git.pr.inbox.openOnHost", { host: hostLabel })}
                          </a>
                        )
                        : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="h-5 text-[10px]">
                        {t(mergeableBadgeKey(effectivePr))}
                      </Badge>
                      <Badge variant="outline" className="h-5 text-[10px]">
                        {t(ciBadgeKey(checks))}
                      </Badge>
                      {checks && checks.total > 0 ? (
                        <span className="text-[11px] text-muted-foreground">
                          {t("git.pr.inbox.ciSummary", {
                            passed: checks.passed,
                            failed: checks.failed,
                            pending: checks.pending,
                          })}
                        </span>
                      ) : null}
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {selectedPr.head} → {selectedPr.base}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {MERGE_METHODS.map((method) => (
                        <Button
                          key={method}
                          size="sm"
                          variant={method === "merge" ? "default" : "outline"}
                          className="h-7 text-xs"
                          disabled={!canMergePullRequest(effectivePr) || Boolean(busy)}
                          onClick={() => void merge(method)}
                          data-icon="inline-start"
                          title={t(`git.pr.inbox.mergeHint.${method}`)}
                        >
                          {busy === method ? <Spinner /> : <GitMerge />}
                          {t(`git.pr.inbox.mergeMethod.${method}`)}
                        </Button>
                      ))}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={Boolean(busy) || !selectedPr.head}
                        onClick={() => void checkout()}
                        data-icon="inline-start"
                        title={t("git.pr.inbox.checkoutHint")}
                      >
                        {busy === "checkout" ? <Spinner /> : <CircleDot />}
                        {t("git.pr.inbox.checkout")}
                      </Button>
                    </div>
                  </div>

                  {error
                    ? <p className="shrink-0 border-b px-3 py-1.5 text-xs text-destructive">{error}</p>
                    : null}
                  {notice
                    ? (
                      <p className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">
                        {notice}
                      </p>
                    )
                    : null}

                  <div className="min-h-0 flex-1 overflow-y-auto p-3">
                    {detailLoading
                      ? (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Spinner />
                          {t("git.pr.inbox.loadingDetail")}
                        </div>
                      )
                      : detailError
                      ? <p className="text-xs text-destructive">{detailError}</p>
                      : (
                        <div className="flex flex-col gap-4">
                          <section className="flex flex-col gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                                {t("git.pr.inbox.commentsTitle", { count: comments.length })}
                              </h3>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-7 text-xs"
                                disabled={comments.length === 0 || Boolean(busy)}
                                onClick={handleCommentsWithAi}
                                data-icon="inline-start"
                              >
                                <Bot />
                                {t("git.pr.inbox.ai.comments")}
                              </Button>
                            </div>
                            {comments.length === 0
                              ? (
                                <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                                  {t("git.pr.inbox.noComments")}
                                </p>
                              )
                              : (
                                <div className="flex flex-col gap-2">
                                  {comments.map((comment) => (
                                    <CommentCard key={`${comment.kind}-${comment.id}`} comment={comment} />
                                  ))}
                                </div>
                              )}
                          </section>

                          <section className="flex flex-col gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                                {t("git.pr.inbox.checksTitle", { count: failed.length })}
                              </h3>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-7 text-xs"
                                disabled={failed.length === 0 || Boolean(busy)}
                                onClick={fixCiWithAi}
                                data-icon="inline-start"
                              >
                                <Wrench />
                                {t("git.pr.inbox.ai.ci")}
                              </Button>
                            </div>
                            {failed.length === 0
                              ? (
                                <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                                  {t("git.pr.inbox.noFailedChecks")}
                                </p>
                              )
                              : (
                                <div className="flex flex-col gap-2">
                                  {failed.map((run) => (
                                    <div key={run.id || run.name} className="rounded-md border">
                                      <div className="flex items-center gap-2 border-b bg-muted/40 px-2 py-1.5">
                                        <CircleAlert className="size-3.5 shrink-0 text-destructive" />
                                        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                                          {run.name}
                                        </span>
                                        <Badge variant="destructive" className="h-5 text-[10px]">
                                          {run.conclusion || run.status || "failed"}
                                        </Badge>
                                      </div>
                                      <div className="flex flex-col gap-1 px-2 py-1.5 text-[11px]">
                                        {run.title ? (
                                          <p className="font-medium">{run.title}</p>
                                        ) : null}
                                        {run.summary ? (
                                          <p className="whitespace-pre-wrap text-muted-foreground">
                                            {run.summary}
                                          </p>
                                        ) : null}
                                        {run.text ? (
                                          <pre className="max-h-52 overflow-auto rounded bg-background p-2 font-mono text-[10px] leading-4 whitespace-pre-wrap">
                                            {run.text}
                                          </pre>
                                        ) : null}
                                        {(run.annotations ?? []).length > 0
                                          ? (
                                            <ul className="flex flex-col gap-0.5 text-muted-foreground">
                                              {run.annotations.map((note, index) => (
                                                <li key={index} className="truncate font-mono text-[10px]">
                                                  {note.path}
                                                  {note.line ? `:${note.line}` : ""} — {note.message || note.title}
                                                </li>
                                              ))}
                                            </ul>
                                          )
                                          : null}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                          </section>
                        </div>
                      )}
                  </div>
                </>
              )
              : (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  {t("git.pr.inbox.selectHint")}
                </p>
              )}
          </div>
        </div>
      </div>

      {error && !selectedPr
        ? <p className="shrink-0 border-t px-3 py-1.5 text-xs text-destructive">{error}</p>
        : null}
    </div>
  );
}

function CiIcon({ state }: { state: ReturnType<typeof ciBadgeState> }) {
  if (state === "passed") {
    return <CircleCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  if (state === "failed") {
    return <CircleAlert className="size-3.5 shrink-0 text-destructive" />;
  }
  if (state === "pending") {
    return <CircleDot className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />;
  }
  return <CircleSlash className="size-3.5 shrink-0 text-muted-foreground" />;
}

function CommentCard({ comment }: { comment: GithubReviewComment }) {
  const { t } = useI18n();
  const kindKey = `git.pr.inbox.kind.${comment.kind}`;
  const location = comment.path
    ? `${comment.path}${comment.line === null ? "" : `:${comment.line}`}`
    : t(kindKey);
  return (
    <div className="rounded-md border">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-2 py-1.5">
        <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{location}</span>
        <span className="shrink-0 text-[10px] text-muted-foreground">
          {comment.author ? `@${comment.author}` : ""}
        </span>
      </div>
      <div className="px-2 py-1.5 text-[11px] whitespace-pre-wrap">{comment.body}</div>
      {comment.diffHunk
        ? (
          <pre className="max-h-48 overflow-auto border-t bg-background p-2 font-mono text-[10px] leading-4">
            {comment.diffHunk.split("\n").map((line, index) => (
              <span
                key={index}
                className={cn(
                  "block",
                  line.startsWith("+") && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                  line.startsWith("-") && "bg-red-500/10 text-red-700 dark:text-red-400",
                  line.startsWith("@") && "text-muted-foreground",
                )}
              >
                {line || " "}
              </span>
            ))}
          </pre>
        )
        : null}
    </div>
  );
}
