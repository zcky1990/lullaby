/**
 * Dialog **commit** Menu API — full screen (bukan modal kecil di panel).
 *
 * Kenapa full screen: commit butuh konteks (file apa saja yang berubah, branch,
 * ahead/behind) plus pesan yang sering panjang. Dulu dialog ini adalah `div`
 * `fixed inset-0` yang dirender **di dalam** panel kiri, sehingga ikut terkurung
 * container panel (rail/sidebar memakai transform/zoom) dan terlihat "cuma di
 * sidebar".
 *
 * Dialog ini memakai `DialogContent` (Radix) yang me-render lewat **portal** ke
 * `document.body` → bebas stacking/containing block panel — lalu mengisi seluruh
 * viewport: `top-0 left-0 h-dvh max-w-none` tanpa `translate` default dialog.
 *
 * Perilaku:
 * - `git-status` dimuat saat dibuka (branch, ahead/behind, daftar file),
 * - Commit lewat `POST …/git-commit` (tanpa push: push tetap aksi terpisah),
 * - setelah commit sukses dialog **tetap terbuka**: status di-refresh (daftar
 *   file jadi kosong) dan hash commit ditampilkan; user menutup sendiri,
 * - `Cmd/Ctrl+Enter` commit, `Esc` tutup, klik overlay tutup (kecuali saat commit),
 * - dialog tidak bisa ditutup selama commit berjalan supaya pesan tidak hilang.
 *
 * Di-`lazy()` oleh panel supaya tidak masuk chunk utama (guard:
 * `web/src/lib/api-lazy.test.ts`, `web/src/lib/api-dialogs-ui.test.ts`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CircleAlert,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { apiClientApi, type ApiGitStatus } from "@/lib/api-collections";
import { collectGitFiles, gitFileTone } from "@/lib/api-git-files";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  projectId: string;
  collectionId: string;
  /** Nama collection untuk judul (panel sudah punya datanya). */
  collectionName: string;
  /** Pesan awal (`chore(api): update <collection>`), bisa langsung diganti. */
  initialMessage: string;
  onClose: () => void;
  /** Dipanggil setelah commit sukses — panel memuat ulang tree/badge-nya. */
  onCommitted: () => void;
}

export function ApiCommitDialog({
  projectId,
  collectionId,
  collectionName,
  initialMessage,
  onClose,
  onCommitted,
}: Props) {
  const { t } = useI18n();
  const [status, setStatus] = useState<ApiGitStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(initialMessage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ commit: string; branch: string } | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await apiClientApi.gitStatus(projectId, collectionId));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId, collectionId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Pesan awal langsung terpilih supaya bisa ditimpa tanpa Cmd+A.
  useEffect(() => {
    const element = messageRef.current;
    if (!element) return;
    element.focus();
    element.select();
  }, []);

  const files = useMemo(() => collectGitFiles(status?.files ?? []), [status]);
  const dirtyCount = status?.dirtyCount ?? files.length;
  const clean = status ? dirtyCount === 0 : false;
  const canCommit = !!message.trim() && !busy && !done;

  const submit = async () => {
    if (!canCommit) return;
    setBusy(true);
    setError(null);
    try {
      const data = await apiClientApi.gitCommit(projectId, collectionId, message.trim());
      setDone({ commit: data.result.commit, branch: data.result.branch });
      onCommitted();
      await load();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const requestClose = () => {
    if (busy) return;
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : requestClose())}>
      <DialogContent
        showCloseButton={false}
        className="top-0 left-0 flex h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 shadow-none sm:max-w-none"
      >
        {/* Header: judul + collection + ringkasan branch/status */}
        <div className="flex shrink-0 items-center gap-3 border-b border-border/60 px-4 py-2.5">
          <GitCommitHorizontal className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-sm font-semibold">
              {t("api.commit.title")}
            </DialogTitle>
            <DialogDescription className="truncate text-[11px]">
              {collectionName}
            </DialogDescription>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {status
              ? (
                <>
                  <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px]">
                    <GitBranch className="size-2.5" />
                    {status.branch || "—"}
                  </Badge>
                  <Badge
                    variant={clean ? "secondary" : "outline"}
                    className="px-1.5 py-0 text-[10px]"
                  >
                    {clean
                      ? t("api.commit.cleanBadge")
                      : t("api.commit.dirtyBadge", { count: String(dirtyCount) })}
                  </Badge>
                  {status.ahead > 0
                    ? (
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        {t("api.commit.ahead", { count: String(status.ahead) })}
                      </Badge>
                    )
                    : null}
                  {status.behind > 0
                    ? (
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        {t("api.commit.behind", { count: String(status.behind) })}
                      </Badge>
                    )
                    : null}
                </>
              )
              : null}
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground"
              title={t("api.commit.refresh")}
              disabled={loading || busy}
              onClick={() => void load()}
            >
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              title={t("api.common.close")}
              disabled={busy}
              onClick={requestClose}
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {/* Body: kiri file berubah, kanan pesan commit */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3 md:flex-row">
          <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 rounded-lg border border-border/60 p-3">
            <p className="shrink-0 text-[10px] font-semibold tracking-wide uppercase text-muted-foreground">
              {t("api.commit.files", { count: String(files.length) })}
            </p>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              {loading && !status
                ? (
                  <div className="flex flex-col gap-2">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-4 w-5/6" />
                    <Skeleton className="h-4 w-1/2" />
                  </div>
                )
                : files.length === 0
                ? (
                  <p className="text-[11px] break-words text-muted-foreground">
                    {t("api.commit.clean")}
                  </p>
                )
                : (
                  <div className="flex min-w-0 flex-col">
                    {files.map((file) => (
                      <div
                        key={file.path}
                        className="flex min-w-0 items-center gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-accent/40"
                      >
                        <span
                          className={cn(
                            "w-5 shrink-0 text-center font-mono text-[10px]",
                            gitFileTone(file.code),
                          )}
                          title={file.code || undefined}
                        >
                          {file.code || "·"}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono" title={file.path}>
                          {file.path}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          </section>

          <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 rounded-lg border border-border/60 p-3">
            <label
              htmlFor="api-commit-message"
              className="shrink-0 text-[10px] font-semibold tracking-wide uppercase text-muted-foreground"
            >
              {t("api.commit.message")}
            </label>
            <textarea
              id="api-commit-message"
              ref={messageRef}
              value={message}
              onChange={(event) => {
                setMessage(event.target.value);
                // Pesan baru = commit baru: buka lagi tombol Commit.
                if (done) setDone(null);
              }}
              placeholder={t("api.commit.messagePlaceholder")}
              spellCheck={false}
              className="min-h-24 w-full min-w-0 flex-1 resize-none rounded-md border border-border/60 bg-transparent p-2 font-mono text-xs outline-none focus:ring-1 focus:ring-ring"
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
            <p className="shrink-0 text-[10px] break-words text-muted-foreground">
              {t("api.commit.hint")}
            </p>
            {error
              ? (
                <div className="flex min-w-0 shrink-0 items-start gap-1.5 rounded bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
                  <CircleAlert className="mt-0.5 size-3 shrink-0" />
                  <span className="min-w-0 break-words">{error}</span>
                </div>
              )
              : null}
            {done
              ? (
                <p className="shrink-0 rounded bg-emerald-500/10 px-2 py-1.5 text-[11px] break-words text-emerald-600 dark:text-emerald-400">
                  {t("api.commit.done", { commit: done.commit.slice(0, 7), branch: done.branch })}
                </p>
              )
              : null}
          </section>
        </div>

        {/* Footer: aksi */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-2">
          <p className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">
            {t("api.commit.keyboard")}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" disabled={busy} onClick={requestClose}>
              {t("api.common.cancel")}
            </Button>
            <Button size="sm" disabled={!canCommit} onClick={() => void submit()}>
              {busy ? <Loader2 className="mr-1 size-3 animate-spin" /> : null}
              {busy ? t("api.commit.submitting") : t("api.commit.submit")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
