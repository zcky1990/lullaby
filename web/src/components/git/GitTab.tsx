// GitTab implementation — loaded lazily by @/components/GitTab (PERF-9).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  CloudDownload,
  FileCode2,
  GitBranchPlus,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  History,
  Minus,
  RefreshCw,
  Sparkles,
  Undo2,
} from "lucide-react";
import { GitDiffView, type GitHunkAction } from "@/components/git/GitDiffView";
// VSX-8: diff dua kolom (Monaco) dengan fallback ke GitDiffView.
import { GitDiffPane } from "@/components/git/GitDiffPane";
import { GitFileSection } from "@/components/git/GitFileSection";
// PROD-4: tombol "Buat PR" (dialog + panggilan integrasi GitHub project).
import { GitPrButton } from "@/components/git/GitPrButton";
// NEXT-7: PR Inbox — daftar PR, komentar review, merge, dan auto-fix CI.
import { GitPrInbox } from "@/components/git/GitPrInbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  api,
  type GitBranch,
  type GitCommit,
  type GitCommitDetail,
  type GitFile,
  type GitStatus,
} from "@/lib/api";
import { buildHunkPatch, parseUnifiedDiff } from "@/lib/git-hunks";
import { useCodeHost } from "@/hooks/useCodeHost";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface GitTabProps {
  projectId: string | null;
  status: GitStatus | null;
  branches: GitBranch[];
  commits: GitCommit[];
  loading: boolean;
  error?: string;
  onRefresh: () => void | Promise<void>;
  onStage: (paths: string[]) => Promise<void>;
  onUnstage: (paths: string[]) => Promise<void>;
  onCommit: (message: string) => Promise<void>;
}

type View = "changes" | "history" | "prs";

const SPLIT_KEY = "rnd.gitSplit:v1";
const MIN_LEFT = 240;
const MIN_RIGHT = 280;
const EMPTY_FILES: GitFile[] = [];

function readSplit(): number {
  try {
    const value = Number(localStorage.getItem(SPLIT_KEY));
    if (Number.isFinite(value) && value >= 0.25 && value <= 0.7) return value;
  } catch {
    // ignore
  }
  return 0.42;
}

export function GitTab({
  projectId,
  status,
  branches,
  commits,
  loading,
  error,
  onRefresh,
  onStage,
  onUnstage,
  onCommit,
}: GitTabProps) {
  const { t } = useI18n();
  // NEXT-8: provider code hosting aktif (GitHub/GitLab/Bitbucket) untuk label PR/MR.
  const codeHost = useCodeHost(projectId);
  const [view, setView] = useState<View>("changes");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<{ path: string; staged: boolean } | null>(null);
  const [diff, setDiff] = useState("");
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | undefined>();
  const [actionError, setActionError] = useState<string | undefined>();
  const [actionNotice, setActionNotice] = useState<string | undefined>();
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [split, setSplit] = useState(readSplit);
  const [resizing, setResizing] = useState(false);
  const [hunkBusy, setHunkBusy] = useState<number | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<string | null>(null);
  const [commitDetail, setCommitDetail] = useState<GitCommitDetail | null>(null);
  const [commitLoading, setCommitLoading] = useState(false);
  const [commitError, setCommitError] = useState<string | undefined>();
  const [branchOpen, setBranchOpen] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeBranch, setMergeBranch] = useState("");
  const [stashOpen, setStashOpen] = useState(false);
  const [stashMessage, setStashMessage] = useState("");
  const splitRef = useRef<HTMLDivElement>(null);
  const autoSelectKey = useRef<string>("");

  const mergeCandidates = useMemo(
    () => branches.filter((branch) => !branch.current),
    [branches],
  );

  const staged = status?.staged ?? EMPTY_FILES;
  const unstaged = status?.unstaged ?? EMPTY_FILES;
  const untracked = status?.untracked ?? EMPTY_FILES;

  const firstFile = useMemo(() => {
    if (staged[0]) return { file: staged[0], staged: true };
    if (unstaged[0]) return { file: unstaged[0], staged: false };
    if (untracked[0]) return { file: untracked[0], staged: false };
    return null;
  }, [staged, unstaged, untracked]);

  useEffect(() => {
    setDiff("");
    setDiffError(undefined);
    setSelected(null);
    setSelectedCommit(null);
    setCommitDetail(null);
    setCommitError(undefined);
    setMessage("");
    autoSelectKey.current = "";
  }, [projectId]);

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_KEY, String(split));
    } catch {
      // ignore
    }
  }, [split]);

  const loadDiff = async (path: string, isStaged: boolean) => {
    if (!projectId) return;
    setSelected({ path, staged: isStaged });
    setDiffLoading(true);
    setDiffError(undefined);
    try {
      const result = await api.gitDiff(projectId, path, isStaged);
      setDiff(result.diff || t("git.tab.noDiff"));
    } catch (e) {
      setDiffError((e as Error).message);
      setDiff("");
    } finally {
      setDiffLoading(false);
    }
  };

  /** Muat ulang diff file terpilih setelah aksi (stage hunk / discard). */
  const reloadDiff = async (target: { path: string; staged: boolean }) => {
    if (!projectId) return;
    try {
      const result = await api.gitDiff(projectId, target.path, target.staged);
      setDiff(result.diff || t("git.tab.noDiff"));
      setDiffError(undefined);
    } catch {
      setDiff("");
      setDiffError(undefined);
      setSelected(null);
    }
  };

  useEffect(() => {
    if (view !== "changes" || !projectId || !firstFile) return;
    const key = `${projectId}:${firstFile.file.path}:${firstFile.staged ? "s" : "w"}`;
    if (autoSelectKey.current === key) return;
    if (
      selected &&
      (staged.some((f) => f.path === selected.path) ||
        unstaged.some((f) => f.path === selected.path) ||
        untracked.some((f) => f.path === selected.path))
    ) {
      return;
    }
    autoSelectKey.current = key;
    void loadDiff(firstFile.file.path, firstFile.staged);
  }, [view, projectId, firstFile, status, selected, staged, unstaged, untracked]);

  useEffect(() => {
    if (view !== "history" || !projectId) return;
    if (commits.length === 0) {
      setSelectedCommit(null);
      setCommitDetail(null);
      return;
    }
    const hash = selectedCommit && commits.some((c) => c.hash === selectedCommit)
      ? selectedCommit
      : commits[0].hash;
    if (hash !== selectedCommit) setSelectedCommit(hash);
  }, [view, projectId, commits, selectedCommit]);

  useEffect(() => {
    if (view !== "history" || !projectId || !selectedCommit) return;
    let cancelled = false;
    setCommitLoading(true);
    setCommitError(undefined);
    api
      .gitShow(projectId, selectedCommit)
      .then((res) => {
        if (!cancelled) setCommitDetail(res.commit);
      })
      .catch((e) => {
        if (!cancelled) {
          setCommitError((e as Error).message);
          setCommitDetail(null);
        }
      })
      .finally(() => {
        if (!cancelled) setCommitLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, projectId, selectedCommit]);

  const stage = async (paths: string[], isStaged: boolean) => {
    setActionError(undefined);
    try {
      if (isStaged) await onUnstage(paths);
      else await onStage(paths);
    } catch (e) {
      setActionError((e as Error).message);
    }
  };

  /** Reset satu file: tracked → kembali ke HEAD, untracked → hapus dari disk. */
  const discardFile = async (file: GitFile) => {
    if (!projectId) return;
    const message = file.untracked
      ? t("git.tab.confirmDeleteFile", { path: file.path })
      : t("git.tab.confirmDiscardFile", { path: file.path });
    if (!confirm(message)) return;

    setActionBusy("discard");
    setActionError(undefined);
    setActionNotice(undefined);
    try {
      const result = await api.gitDiscard(projectId, [file.path]);
      setActionNotice(t("git.tab.discardDone", { count: result.count }));
      await onRefresh();
      if (file.untracked) {
        if (selected?.path === file.path) {
          setSelected(null);
          setDiff("");
          setDiffError(undefined);
        }
      } else {
        await reloadDiff({ path: file.path, staged: false });
      }
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setActionBusy(null);
    }
  };

  /** Apply patch hunk: `cached` = stage/unstage index, `reverse` = buang hunk. */
  const applyHunk = async (
    hunk: number,
    options: { cached: boolean; reverse: boolean; notice: string },
  ) => {
    if (!projectId || !selected) return;
    const patch = buildHunkPatch(parseUnifiedDiff(diff), [hunk]);
    if (!patch) return;

    const target = { path: selected.path, staged: selected.staged };
    setHunkBusy(hunk);
    setActionError(undefined);
    setActionNotice(undefined);
    try {
      await api.gitApplyPatch(projectId, {
        path: selected.path,
        patch,
        cached: options.cached,
        reverse: options.reverse,
      });
      setActionNotice(options.notice);
      await onRefresh();
      await reloadDiff(target);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setHunkBusy(null);
    }
  };

  const discardHunk = (hunk: number) => {
    if (!confirm(t("git.tab.confirmDiscardHunk"))) return;
    void applyHunk(hunk, {
      cached: false,
      reverse: true,
      notice: t("git.tab.hunkDiscarded"),
    });
  };

  const hunkActions: GitHunkAction[] = selected
    ? selected.staged
      ? [
        {
          label: t("git.tab.unstageHunk"),
          icon: <Minus />,
          run: (hunk) =>
            void applyHunk(hunk, {
              cached: true,
              reverse: true,
              notice: t("git.tab.hunkUnstaged"),
            }),
        },
      ]
      : [
        {
          label: t("git.tab.stageHunk"),
          icon: <Check />,
          run: (hunk) =>
            void applyHunk(hunk, {
              cached: true,
              reverse: false,
              notice: t("git.tab.hunkStaged"),
            }),
        },
        {
          label: t("git.tab.discardHunk"),
          icon: <Undo2 />,
          variant: "destructive",
          run: (hunk) => discardHunk(hunk),
        },
      ]
    : [];

  const commitNow = async () => {
    if (!message.trim()) return;
    setCommitting(true);
    setActionError(undefined);
    try {
      await onCommit(message.trim());
      setMessage("");
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setCommitting(false);
    }
  };

  const suggestMessage = async () => {
    if (!projectId || suggesting) return;
    setSuggesting(true);
    setActionError(undefined);
    setActionNotice(undefined);
    try {
      const result = await api.gitCommitMessage(projectId);
      if (result.message) {
        setMessage(result.message);
        setActionNotice(t("git.tab.suggestDone"));
      }
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setSuggesting(false);
    }
  };

  const runRemoteAction = async (
    label: string,
    fn: () => Promise<{ output?: string }>,
  ) => {
    if (!projectId || actionBusy) return;
    setActionBusy(label);
    setActionError(undefined);
    setActionNotice(undefined);
    try {
      const result = await fn();
      const note = result.output?.trim();
      setActionNotice(note ? note.slice(0, 240) : t("git.tab.actionDone", { label }));
      await onRefresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setActionBusy(null);
    }
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const host = splitRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    setResizing(true);
    const onMove = (moveEvent: PointerEvent) => {
      const next = (moveEvent.clientX - rect.left) / rect.width;
      const min = MIN_LEFT / rect.width;
      const max = 1 - MIN_RIGHT / rect.width;
      setSplit(Math.min(Math.max(next, min), max));
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const busy = Boolean(actionBusy) || loading || !projectId;

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 flex-wrap items-center gap-1 border-b bg-[var(--tabbar)] px-2">
        <ToolbarButton
          label="Fetch"
          icon={actionBusy === "Fetch" ? <Spinner /> : <CloudDownload />}
          disabled={busy}
          onClick={() =>
            void runRemoteAction("Fetch", () => api.gitFetch(projectId!))
          }
        />
        <ToolbarButton
          label="Pull"
          icon={actionBusy === "Pull" ? <Spinner /> : <ArrowDownToLine />}
          disabled={busy}
          onClick={() => void runRemoteAction("Pull", () => api.gitPull(projectId!))}
        />
        <ToolbarButton
          label="Push"
          icon={actionBusy === "Push" ? <Spinner /> : <ArrowUpFromLine />}
          disabled={busy}
          onClick={() => void runRemoteAction("Push", () => api.gitPush(projectId!))}
        />
        <GitPrButton
          projectId={projectId}
          branch={status?.branch}
          disabled={busy}
          provider={codeHost.provider}
        />
        <span className="mx-1 h-4 w-px bg-border" />
        <ToolbarButton
          label={t("git.tab.branch")}
          icon={<GitBranchPlus />}
          disabled={busy}
          onClick={() => {
            setBranchName("");
            setBranchOpen(true);
          }}
        />
        <ToolbarButton
          label={t("git.tab.merge")}
          icon={<GitMerge />}
          disabled={busy || mergeCandidates.length === 0}
          onClick={() => {
            setMergeBranch(mergeCandidates[0]?.name ?? "");
            setMergeOpen(true);
          }}
        />
        <ToolbarButton
          label={t("git.tab.stash")}
          icon={<Archive />}
          disabled={busy || !!status?.clean}
          onClick={() => {
            setStashMessage("");
            setStashOpen(true);
          }}
        />
        <div className="ml-auto flex items-center gap-2">
          {status ? (
            <span className="font-mono text-xs text-muted-foreground">{status.branch}</span>
          ) : null}
          {status && status.ahead > 0 ? (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              ↑{status.ahead}
            </Badge>
          ) : null}
          {status && status.behind > 0 ? (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              ↓{status.behind}
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="flex h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-2">
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant={view === "changes" ? "secondary" : "ghost"}
            className="h-7"
            onClick={() => setView("changes")}
            data-icon="inline-start"
          >
            <FileCode2 />
            {t("git.tab.fileStatus")}
          </Button>
          <Button
            size="sm"
            variant={view === "history" ? "secondary" : "ghost"}
            className="h-7"
            onClick={() => setView("history")}
            data-icon="inline-start"
          >
            <History />
            {t("git.tab.history")}
          </Button>
          <Button
            size="sm"
            variant={view === "prs" ? "secondary" : "ghost"}
            className="h-7"
            onClick={() => setView("prs")}
            data-icon="inline-start"
          >
            <GitPullRequest />
            {codeHost.provider === "gitlab"
              ? t("git.pr.inbox.tabMr")
              : t("git.pr.inbox.tab")}
          </Button>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-7"
          onClick={() => void onRefresh()}
          disabled={loading || Boolean(actionBusy)}
          data-icon="inline-start"
        >
          {loading ? <Spinner /> : <RefreshCw />}
          {t("git.tab.refresh")}
        </Button>
      </div>

      {error ? <p className="shrink-0 border-b px-3 py-1.5 text-xs text-destructive">{error}</p> : null}
      {actionError ? (
        <p className="shrink-0 border-b px-3 py-1.5 text-xs text-destructive">{actionError}</p>
      ) : null}
      {actionNotice ? (
        <p className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">{actionNotice}</p>
      ) : null}

      <Dialog open={branchOpen} onOpenChange={setBranchOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("git.tab.newBranchTitle")}</DialogTitle>
            <DialogDescription>
              {t("git.tab.newBranchDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="git-branch-name">{t("git.tab.branchNameLabel")}</Label>
            <Input
              id="git-branch-name"
              value={branchName}
              autoFocus
              placeholder="feature/my-change"
              onChange={(e) => setBranchName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && branchName.trim()) {
                  void runRemoteAction("Branch", async () => {
                    await api.gitCreateBranch(projectId!, { name: branchName.trim() });
                    setBranchOpen(false);
                    return {
                      output: t("git.tab.branchCreated", { name: branchName.trim() }),
                    };
                  });
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBranchOpen(false)}>
              {t("git.tab.cancel")}
            </Button>
            <Button
              disabled={!branchName.trim() || Boolean(actionBusy)}
              onClick={() =>
                void runRemoteAction("Branch", async () => {
                  await api.gitCreateBranch(projectId!, { name: branchName.trim() });
                  setBranchOpen(false);
                  return {
                    output: t("git.tab.branchCreated", { name: branchName.trim() }),
                  };
                })
              }
            >
              {t("git.tab.createAndCheckout")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("git.tab.mergeTitle")}</DialogTitle>
            <DialogDescription>
              {t("git.tab.mergePrefix")}
              <span className="font-mono">{status?.branch ?? "HEAD"}</span>
              {t("git.tab.mergeSuffix")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label>{t("git.tab.sourceBranch")}</Label>
            <Select value={mergeBranch} onValueChange={setMergeBranch}>
              <SelectTrigger aria-label={t("git.tab.mergeBranchAria")}>
                <SelectValue placeholder={t("git.tab.selectBranch")} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {mergeCandidates.map((branch) => (
                    <SelectItem key={branch.name} value={branch.name}>
                      {branch.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMergeOpen(false)}>
              {t("git.tab.cancel")}
            </Button>
            <Button
              disabled={!mergeBranch || Boolean(actionBusy)}
              onClick={() =>
                void runRemoteAction("Merge", async () => {
                  const result = await api.gitMerge(projectId!, mergeBranch);
                  setMergeOpen(false);
                  return result;
                })
              }
            >
              {t("git.tab.merge")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={stashOpen} onOpenChange={setStashOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("git.tab.stashTitle")}</DialogTitle>
            <DialogDescription>
              {t("git.tab.stashDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="git-stash-message">{t("git.tab.stashMessageLabel")}</Label>
            <Input
              id="git-stash-message"
              value={stashMessage}
              autoFocus
              placeholder="WIP…"
              onChange={(e) => setStashMessage(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStashOpen(false)}>
              {t("git.tab.cancel")}
            </Button>
            <Button
              disabled={Boolean(actionBusy)}
              onClick={() =>
                void runRemoteAction("Stash", async () => {
                  const result = await api.gitStashCreate(projectId!, {
                    message: stashMessage.trim() || undefined,
                  });
                  setStashOpen(false);
                  return result;
                })
              }
            >
              {t("git.tab.stash")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {view === "prs" ? (
        <GitPrInbox
          projectId={projectId}
          currentBranch={status?.branch}
          provider={codeHost.provider}
          onCheckedOut={onRefresh}
        />
      ) : (
      <div
        ref={splitRef}
        className={cn("flex min-h-0 flex-1", resizing && "select-none")}
      >
        <div
          className="flex min-h-0 min-w-0 flex-col border-r"
          style={{ width: `${split * 100}%` }}
        >
          {view === "changes" ? (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <GitFileSection
                  title={t("git.tab.stagedFiles")}
                  files={staged}
                  staged
                  selected={selected}
                  onSelect={(file, isStaged) => void loadDiff(file.path, isStaged)}
                  onAction={(paths) => void stage(paths, true)}
                  onDiscard={(file) => void discardFile(file)}
                  actionLabel={t("git.tab.unstage")}
                  onAll={() => void stage(staged.map((file) => file.path), true)}
                />
                <GitFileSection
                  title={t("git.tab.unstagedFiles")}
                  files={unstaged}
                  selected={selected}
                  onSelect={(file, isStaged) => void loadDiff(file.path, isStaged)}
                  onAction={(paths) => void stage(paths, false)}
                  onDiscard={(file) => void discardFile(file)}
                  actionLabel={t("git.tab.stage")}
                  onAll={() => void stage(unstaged.map((file) => file.path), false)}
                />
                <GitFileSection
                  title={t("git.tab.untrackedFiles")}
                  files={untracked}
                  selected={selected}
                  onSelect={(file, isStaged) => void loadDiff(file.path, isStaged)}
                  onAction={(paths) => void stage(paths, false)}
                  onDiscard={(file) => void discardFile(file)}
                  actionLabel={t("git.tab.stage")}
                  onAll={() => void stage(untracked.map((file) => file.path), false)}
                />
                {status?.clean ? (
                  <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                    {t("git.tab.cleanEmpty")}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-col gap-2 border-t bg-muted/20 p-3">
                <textarea
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  rows={3}
                  placeholder={t("git.tab.commitMessage")}
                  className="border-input focus-visible:border-ring focus-visible:ring-ring/50 w-full resize-none rounded-md border bg-background px-3 py-2 text-xs shadow-xs outline-none focus-visible:ring-[3px]"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    {t("git.tab.stagedCount", { count: staged.length })}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void suggestMessage()}
                      disabled={suggesting || committing || (status?.clean ?? true)}
                      title={t("git.tab.suggestHint")}
                      data-icon="inline-start"
                    >
                      {suggesting ? <Spinner /> : <Sparkles />}
                      {suggesting ? t("git.tab.suggesting") : t("git.tab.suggestCommit")}
                    </Button>
                    <Button
                      size="sm"
                      onClick={commitNow}
                      disabled={committing || !message.trim() || staged.length === 0}
                      data-icon="inline-start"
                    >
                      {committing ? <Spinner /> : <GitCommitHorizontal />}
                      {t("git.tab.commit")}
                    </Button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {commits.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t("git.tab.noCommits")}
                </p>
              ) : (
                commits.map((commit) => {
                  const active = commit.hash === selectedCommit;
                  return (
                    <button
                      key={commit.hash}
                      type="button"
                      onClick={() => setSelectedCommit(commit.hash)}
                      className={cn(
                        "flex w-full flex-col gap-0.5 border-b px-3 py-2 text-left transition-colors hover:bg-accent/70",
                        active && "bg-accent",
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {commit.short}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs">{commit.subject}</span>
                        {commit.refs ? (
                          <Badge variant="secondary" className="h-5 max-w-40 truncate text-[10px]">
                            {commit.refs}
                          </Badge>
                        ) : null}
                      </div>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {commit.author} · {commit.date}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        <div
          onPointerDown={startResize}
          role="separator"
          aria-orientation="vertical"
          aria-label={t("git.tab.resizeAria")}
          className="group relative flex w-1.5 shrink-0 cursor-col-resize items-stretch justify-center"
        >
          <span
            className={cn(
              "w-px bg-border transition-colors group-hover:bg-primary/60",
              resizing && "bg-primary",
            )}
          />
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {view === "changes" ? (
            <>
              <div className="flex h-8 shrink-0 items-center gap-2 border-b bg-muted/30 px-3">
                {selected ? (
                  <>
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">
                      {selected.path}
                    </span>
                    <Badge variant="outline" className="h-5 text-[10px]">
                      {selected.staged
                        ? t("git.tab.badgeStaged")
                        : t("git.tab.badgeWorkingTree")}
                    </Badge>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t("git.tab.selectFileHint")}
                  </span>
                )}
              </div>
              {/* VSX-8: pane diff punya scroll sendiri (Monaco + fallback teks). */}
              <div className="min-h-0 flex-1 overflow-hidden">
                {diffLoading ? (
                  <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                    <Spinner />
                    {t("git.tab.loadingDiff")}
                  </div>
                ) : diffError ? (
                  <p className="p-3 text-xs text-destructive">{diffError}</p>
                ) : selected ? (
                  <GitDiffPane
                    projectId={projectId}
                    selected={selected}
                    diff={diff}
                    actions={hunkActions}
                    busyHunk={hunkBusy}
                  />
                ) : (
                  <p className="p-6 text-center text-xs text-muted-foreground">
                    {t("git.tab.noFileSelected")}
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex shrink-0 flex-col gap-1 border-b bg-muted/30 px-3 py-2">
                {commitDetail ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {commitDetail.short}
                      </Badge>
                      <span className="min-w-0 flex-1 text-xs font-medium">
                        {commitDetail.subject}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {commitDetail.author} · {commitDetail.date}
                      {commitDetail.refs ? ` · ${commitDetail.refs}` : ""}
                    </span>
                    {commitDetail.body ? (
                      <pre className="mt-1 whitespace-pre-wrap font-sans text-xs text-muted-foreground">
                        {commitDetail.body}
                      </pre>
                    ) : null}
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {commitLoading ? t("git.tab.loadingCommit") : t("git.tab.selectCommit")}
                  </span>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                {commitLoading ? (
                  <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                    <Spinner />
                    {t("git.tab.loadingDiff")}
                  </div>
                ) : commitError ? (
                  <p className="p-3 text-xs text-destructive">{commitError}</p>
                ) : commitDetail?.diff ? (
                  <GitDiffView diff={commitDetail.diff} />
                ) : (
                  <p className="p-6 text-center text-xs text-muted-foreground">
                    {t("git.tab.noPatch")}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

function ToolbarButton({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 px-2"
      disabled={disabled}
      onClick={onClick}
      data-icon="inline-start"
      title={label}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
