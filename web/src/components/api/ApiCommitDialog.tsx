/**
 * Dialog **commit** Menu API — mengisi area kerja shell (bukan modal kecil di
 * panel, dan **tidak** menutupi title bar / activity / aside / chat / status).
 *
 * Bentuk: `shell` pada `DialogContent` (`web/src/components/ui/dialog.tsx`) +
 * inset `--shell-inset-*` dari `web/src/lib/shell-insets.ts`. Overlay portal
 * tetap di atas `#root` (`isolation: isolate` di `layers.css`).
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
 * `web/src/lib/api-lazy.test.ts`, `web/src/lib/api-dialogs-ui.test.ts`,
 * `web/src/lib/api-commit-dialog-shadcn.test.ts`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleAlert, GitBranch, GitCommitHorizontal, RefreshCw, X } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { apiClientApi, type ApiGitStatus } from "@/lib/api-collections";
import { collectGitFiles, gitFileBadgeVariant } from "@/lib/api-git-files";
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
        shell
        showCloseButton={false}
        className="flex flex-col gap-0 overflow-hidden border-l border-border/50"
      >
        {/* Header: judul + collection + ringkasan branch/status */}
        <DialogHeader className="flex shrink-0 flex-row items-center gap-3 space-y-0 border-b border-border/60 px-4 py-2.5 text-left">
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
              {loading
                ? <Spinner className="size-3.5" />
                : <RefreshCw className="size-3.5" />}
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
        </DialogHeader>

        <Separator />

        {/* Body: kiri file berubah, kanan pesan commit */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3 md:flex-row">
          <Card className="min-h-0 min-w-0 flex-1 gap-0 overflow-hidden py-0">
            <CardHeader className="shrink-0 px-3 pt-2.5 pb-0">
              <CardTitle className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                {t("api.commit.files", { count: String(files.length) })}
              </CardTitle>
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-y-auto px-3 pb-2.5">
              {loading && !status
                ? (
                  <div className="flex flex-col gap-2 py-2">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-4 w-5/6" />
                    <Skeleton className="h-4 w-1/2" />
                  </div>
                )
                : files.length === 0
                ? (
                  <Empty className="gap-2 border-0 p-2">
                    <EmptyHeader className="gap-1">
                      <EmptyMedia variant="icon">
                        <Check />
                      </EmptyMedia>
                      <EmptyTitle className="text-xs">
                        {t("api.commit.cleanBadge")}
                      </EmptyTitle>
                      <EmptyDescription className="text-[11px]">
                        {t("api.commit.clean")}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )
                : (
                  <div className="flex min-w-0 flex-col">
                    {files.map((file) => (
                      <div
                        key={file.path}
                        className="flex min-w-0 items-center gap-2 rounded px-1.5 py-1 hover:bg-accent/40"
                      >
                        <Badge variant={gitFileBadgeVariant(file.code)} className="w-6 justify-center px-0 py-0 font-mono text-[10px]">
                          {file.code || "·"}
                        </Badge>
                        <span
                          className="min-w-0 flex-1 truncate font-mono text-[11px]"
                          title={file.path}
                        >
                          {file.path}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
            </CardContent>
          </Card>

          <Card className="min-h-0 min-w-0 flex-1 gap-0 overflow-hidden py-0">
            <CardContent className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-2.5">
              <Field className="min-h-0 flex-1">
                <FieldLabel
                  htmlFor="api-commit-message"
                  className="shrink-0 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase"
                >
                  {t("api.commit.message")}
                </FieldLabel>
                <Textarea
                  id="api-commit-message"
                  ref={messageRef}
                  value={message}
                  onChange={(event) => {
                    setMessage(event.target.value);
                    // Pesan baru = commit baru: buka lagi tombol Commit.
                    if (done) setDone(null);
                  }}
                  placeholder={t("api.commit.messagePlaceholder")}
                  className="min-h-24 flex-1 resize-none font-mono"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      void submit();
                    }
                  }}
                />
                <FieldDescription className="text-[10px] break-words">
                  {t("api.commit.hint")}
                </FieldDescription>
              </Field>

              {error
                ? (
                  <Alert variant="destructive" className="shrink-0">
                    <CircleAlert />
                    <AlertTitle>{t("api.common.error")}</AlertTitle>
                    <AlertDescription className="break-words">
                      {error}
                    </AlertDescription>
                  </Alert>
                )
                : null}

              {done
                ? (
                  <Alert variant="success" className="shrink-0">
                    <Check />
                    <AlertDescription className="break-words font-medium">
                      {t("api.commit.done", {
                        commit: done.commit.slice(0, 7),
                        branch: done.branch,
                      })}
                    </AlertDescription>
                  </Alert>
                )
                : null}
            </CardContent>
          </Card>
        </div>

        {/* Footer: aksi */}
        <DialogFooter className="flex shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-2 sm:justify-between">
          <p className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">
            {t("api.commit.keyboard")}
          </p>
          <div className={cn("flex shrink-0 items-center gap-2")}>
            <Button variant="ghost" size="sm" disabled={busy} onClick={requestClose}>
              {t("api.common.cancel")}
            </Button>
            <Button size="sm" disabled={!canCommit} onClick={() => void submit()}>
              {busy ? <Spinner className="mr-1 size-3" /> : null}
              {busy ? t("api.commit.submitting") : t("api.commit.submit")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
