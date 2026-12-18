import { useState } from "react";
import { ExternalLink, GitPullRequest } from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createGithubPullRequest,
  type CreatePullRequestResult,
} from "@/lib/github-pr-api";
import type { CodeHostProvider } from "@/lib/code-host";
import { useI18n } from "@/lib/i18n";

/**
 * Tombol **Buat PR** + dialognya (PROD-4 · LOCAL-82B8E0; NEXT-8 mengikuti
 * provider code hosting aktif project: GitHub / GitLab / Bitbucket).
 *
 * Dipakai dua tempat:
 * - toolbar tab Git (`components/git/GitTab.tsx`), `branch` = branch aktif;
 * - tab Review setelah semua perubahan chat Build diterima
 *   (`components/ReviewTab.tsx`).
 *
 * Token code hosting tetap di server (integrasi project), jadi dialog ini hanya
 * mengirim judul/body/head/base. `generate` meminta server membuat judul +
 * body dari `git diff` lewat satu kali `chat/completions`.
 */
export interface GitPrButtonProps {
  projectId: string | null;
  /** Branch head default (branch aktif workspace). */
  branch?: string;
  /** Branch base default; kosong = `defaultBranch` integrasi. */
  base?: string;
  disabled?: boolean;
  /** Tampilkan label teks (toolbar) atau hanya ikon. */
  compact?: boolean;
  /** NEXT-8: provider aktif — GitLab memakai istilah MR. */
  provider?: CodeHostProvider | null;
}

export function GitPrButton({
  projectId,
  branch,
  base,
  disabled,
  compact,
  provider,
}: GitPrButtonProps) {
  const { t } = useI18n();
  const isMergeRequest = provider === "gitlab";
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [head, setHead] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [generate, setGenerate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [result, setResult] = useState<CreatePullRequestResult | null>(null);

  const openDialog = () => {
    setTitle("");
    setBody("");
    setHead(branch ?? "");
    setBaseBranch(base ?? "");
    setGenerate(true);
    setError(undefined);
    setResult(null);
    setOpen(true);
  };

  const submit = async () => {
    if (!projectId || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const created = await createGithubPullRequest(projectId, {
        title: title.trim() || undefined,
        body: body.trim() || undefined,
        head: head.trim() || undefined,
        base: baseBranch.trim() || undefined,
        generate: generate || undefined,
      });
      setResult(created);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const label = isMergeRequest ? t("git.pr.buttonMr") : t("git.pr.button");
  const dialogTitle = isMergeRequest ? t("git.pr.dialogTitleMr") : t("git.pr.dialogTitle");
  const dialogDescription = provider === "gitlab"
    ? t("git.pr.dialogDescriptionGitlab")
    : provider === "bitbucket"
    ? t("git.pr.dialogDescriptionBitbucket")
    : t("git.pr.dialogDescription");

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 px-2"
        disabled={disabled || !projectId}
        onClick={openDialog}
        title={projectId ? label : t("git.pr.disabledHint")}
        data-icon="inline-start"
      >
        <GitPullRequest />
        {compact ? null : <span className="hidden sm:inline">{label}</span>}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>{dialogDescription}</DialogDescription>
          </DialogHeader>

          {result
            ? (
              <div className="grid gap-2 text-xs">
                <p className="font-medium">
                  {isMergeRequest
                    ? t("git.pr.createdMr", { number: result.pullRequest.number })
                    : t("git.pr.created", { number: result.pullRequest.number })}
                </p>
                <a
                  href={result.pr_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 break-all text-primary underline"
                >
                  <ExternalLink className="size-3" />
                  {result.pr_url}
                </a>
                {result.ticket
                  ? (
                    <p className="text-muted-foreground">
                      {t("git.pr.ticketUpdated", { key: result.ticket.key })}
                    </p>
                  )
                  : null}
              </div>
            )
            : (
              <div className="grid gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="git-pr-title">{t("git.pr.titleLabel")}</Label>
                  <Input
                    id="git-pr-title"
                    value={title}
                    autoFocus
                    placeholder={t("git.pr.titlePlaceholder")}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="git-pr-body">{t("git.pr.bodyLabel")}</Label>
                  <Textarea
                    id="git-pr-body"
                    value={body}
                    rows={5}
                    placeholder={t("git.pr.bodyPlaceholder")}
                    onChange={(event) => setBody(event.target.value)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="git-pr-head">{t("git.pr.headLabel")}</Label>
                    <Input
                      id="git-pr-head"
                      value={head}
                      placeholder="feature/my-change"
                      onChange={(event) => setHead(event.target.value)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="git-pr-base">{t("git.pr.baseLabel")}</Label>
                    <Input
                      id="git-pr-base"
                      value={baseBranch}
                      placeholder="main"
                      onChange={(event) => setBaseBranch(event.target.value)}
                    />
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Switch
                    id="git-pr-generate"
                    checked={generate}
                    onCheckedChange={setGenerate}
                    aria-label={t("git.pr.generateLabel")}
                  />
                  <div className="grid gap-0.5">
                    <Label htmlFor="git-pr-generate">{t("git.pr.generateLabel")}</Label>
                    <p className="text-[11px] text-muted-foreground">
                      {t("git.pr.generateHint")}
                    </p>
                  </div>
                </div>
                {error
                  ? <p className="text-xs text-destructive">{error}</p>
                  : null}
              </div>
            )}

          <DialogFooter>
            {result
              ? (
                <Button onClick={() => setOpen(false)}>
                  {t("git.pr.close")}
                </Button>
              )
              : (
                <>
                  <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
                    {t("git.pr.cancel")}
                  </Button>
                  <Button onClick={() => void submit()} disabled={busy || !projectId}>
                    {busy
                      ? (
                        <>
                          <Spinner />
                          {isMergeRequest ? t("git.pr.creatingMr") : t("git.pr.creating")}
                        </>
                      )
                      : isMergeRequest
                      ? t("git.pr.submitMr")
                      : t("git.pr.submit")}
                  </Button>
                </>
              )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
