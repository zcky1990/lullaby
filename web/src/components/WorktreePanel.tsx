import { useCallback, useEffect, useState } from "react";
import { GitMerge, RefreshCw, Trash2 } from "lucide-react";
import { GitPrButton } from "@/components/git/GitPrButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useCodeHost } from "@/hooks/useCodeHost";
import {
  type AgentWorktree,
  type AgentWorktreeDiff,
  type AgentWorktreeMergeMode,
  api,
} from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * NEXT-6 (LOCAL-99DF82) — panel **worktree agent** (Build paralel).
 *
 * Run Build dengan opsi "Run in isolated worktree" bekerja di branch + worktree
 * sementara (`{appDataDir}/agent-worktrees/...`). Panel ini menampilkan daftar
 * worktree aktif dan aksinya: lihat diff, merge/cherry-pick ke branch lokal,
 * buat PR (PROD-4, `head` = branch worktree), atau buang worktree-nya
 * (`git worktree remove` + prune + hapus branch).
 */
export function WorktreePanel({ projectId }: { projectId: string | null }) {
  const { t } = useI18n();
  // NEXT-8: provider code hosting aktif (label PR vs MR).
  const codeHost = useCodeHost(projectId);
  const [worktrees, setWorktrees] = useState<AgentWorktree[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [diff, setDiff] = useState<AgentWorktreeDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) {
      setWorktrees([]);
      return;
    }
    setLoading(true);
    setError(undefined);
    try {
      const result = await api.listWorktrees(projectId);
      setWorktrees(result.worktrees);
      setOpenPath((current) =>
        current && result.worktrees.some((item) => item.path === current) ? current : null
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setNotice(undefined);
    setDiff(null);
    void load();
  }, [load]);

  const toggleDiff = async (worktree: AgentWorktree) => {
    if (!projectId) return;
    if (openPath === worktree.path) {
      setOpenPath(null);
      setDiff(null);
      return;
    }
    setOpenPath(worktree.path);
    setDiff(null);
    setDiffLoading(true);
    setError(undefined);
    try {
      const result = await api.worktreeDiff(projectId, worktree.path);
      setDiff(result.worktree);
    } catch (e) {
      setError(`${t("worktree.error")}: ${(e as Error).message}`);
    } finally {
      setDiffLoading(false);
    }
  };

  const merge = async (worktree: AgentWorktree, mode: AgentWorktreeMergeMode) => {
    if (!projectId) return;
    setBusy(`${mode}:${worktree.path}`);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.mergeWorktree(projectId, { path: worktree.path, mode });
      setNotice(t("worktree.merged", { output: result.output }));
      await load();
    } catch (e) {
      setError(`${t("worktree.error")}: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const discard = async (worktree: AgentWorktree) => {
    if (!projectId) return;
    if (!confirm(t("worktree.discardConfirm", { branch: worktree.branch }))) return;
    setBusy(`discard:${worktree.path}`);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.discardWorktree(projectId, worktree.path);
      setNotice(t("worktree.discarded", { branch: result.branch ?? worktree.branch }));
      if (openPath === worktree.path) {
        setOpenPath(null);
        setDiff(null);
      }
      await load();
    } catch (e) {
      setError(`${t("worktree.error")}: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  if (!projectId) return null;

  return (
    <section className="flex flex-col gap-2 border-b px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-xs font-semibold">{t("worktree.title")}</h2>
          <p className="text-[11px] text-muted-foreground">{t("worktree.description")}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 shrink-0 gap-1 px-2 text-xs"
          onClick={() => void load()}
          disabled={loading}
          title={t("worktree.reloadTitle")}
        >
          {loading ? <Spinner /> : <RefreshCw className="size-3" />}
          {t("worktree.reload")}
        </Button>
      </div>

      {loading && worktrees.length === 0
        ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner />
            {t("worktree.loading")}
          </div>
        )
        : null}

      {!loading && worktrees.length === 0
        ? <p className="text-xs text-muted-foreground">{t("worktree.empty")}</p>
        : null}

      {notice ? <p className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p> : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      {worktrees.map((worktree) => {
        const open = openPath === worktree.path;
        const merging = busy === `merge:${worktree.path}`;
        const picking = busy === `cherry-pick:${worktree.path}`;
        const discarding = busy === `discard:${worktree.path}`;
        return (
          <div key={worktree.path} className="flex flex-col gap-2 rounded-md border p-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {worktree.branch || worktree.path}
              </span>
              <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                {t("worktree.meta", { commits: worktree.commits })}
              </Badge>
              {worktree.dirty
                ? (
                  <Badge variant="outline" className="h-4 px-1 text-[10px]">
                    {t("worktree.dirty")}
                  </Badge>
                )
                : null}
              {worktree.active
                ? (
                  <Badge variant="outline" className="h-4 px-1 text-[10px]">
                    {t("worktree.active")}
                  </Badge>
                )
                : null}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => void toggleDiff(worktree)}
                disabled={busy !== null}
              >
                {open ? t("worktree.hideDiff") : t("worktree.diff")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-xs"
                onClick={() => void merge(worktree, "merge")}
                disabled={busy !== null}
              >
                {merging ? <Spinner /> : <GitMerge className="size-3" />}
                {t("worktree.merge")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => void merge(worktree, "cherry-pick")}
                disabled={busy !== null}
              >
                {picking ? <Spinner /> : null}
                {t("worktree.cherryPick")}
              </Button>
              <GitPrButton
                projectId={projectId}
                branch={worktree.branch}
                base={worktree.baseBranch}
                disabled={busy !== null || !worktree.branch}
                compact
                provider={codeHost.provider}
              />
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-destructive"
                onClick={() => void discard(worktree)}
                disabled={busy !== null || worktree.active}
                title={worktree.active ? t("worktree.activeHint") : undefined}
              >
                {discarding ? <Spinner /> : <Trash2 className="size-3" />}
                {t("worktree.discard")}
              </Button>
            </div>

            {open
              ? (
                <div className="flex flex-col gap-1.5 rounded border bg-muted/30 p-2">
                  {diffLoading
                    ? (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Spinner />
                        {t("worktree.loading")}
                      </div>
                    )
                    : null}
                  {diff
                    ? (
                      <>
                        <p className="text-[11px] text-muted-foreground">
                          {t("worktree.files", { count: diff.files.length })}
                          {diff.stat ? ` · ${diff.stat.split("\n").pop() ?? ""}` : ""}
                        </p>
                        <pre
                          className={cn(
                            "scroll-y max-h-72 overflow-auto font-mono text-[11px] leading-4 whitespace-pre",
                          )}
                        >
                          {diff.diff || diff.stat}
                        </pre>
                      </>
                    )
                    : null}
                </div>
              )
              : null}
          </div>
        );
      })}
    </section>
  );
}
