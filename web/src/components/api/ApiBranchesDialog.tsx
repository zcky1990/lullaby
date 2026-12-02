/**
 * Dialog pemilih branch Menu API (bagian dari LOCAL-A4010B lanjutan).
 *
 * Dipakai panel API setelah Setup Git: branch **mengikuti hasil clone** (atau
 * `api/<slug>` untuk worktree) dan bisa diganti kapan pun. Aturan:
 * - hanya untuk worktree/clone (repo milik collection). Scope `workspace`
 *   memakai repo project → server mengembalikan `canSwitch: false` + alasan,
 * - worktree harus bersih: perubahan belum di-commit memblokir checkout,
 * - branch remote yang belum ada lokal akan dibuat sebagai branch tracking.
 *
 * Dialog ini di-`lazy()` oleh panel supaya tidak masuk chunk utama. Layout
 * mengikuti dialog Menu API lain: `max-h` + area scroll, teks panjang (nama
 * branch, alasan blokir) memakai `break-all`/`break-words` supaya tidak
 * menembus tepi dialog.
 */
import { useCallback, useEffect, useState } from "react";
import { Check, CircleAlert, GitBranch, Loader2, Plus } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { apiClientApi, type ApiBranchList } from "@/lib/api-collections";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  projectId: string;
  collectionId: string;
  onClose: () => void;
  onSwitched: () => void;
}

export function ApiBranchesDialog({ projectId, collectionId, onClose, onSwitched }: Props) {
  const { t } = useI18n();
  const [branches, setBranches] = useState<ApiBranchList | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setBranches(await apiClientApi.listGitBranches(projectId, collectionId));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId, collectionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const switchTo = async (name: string, create = false) => {
    if (!name.trim() || busy) return;
    setBusy(name);
    setError(null);
    try {
      await apiClientApi.checkoutGitBranch(projectId, collectionId, name.trim(), create);
      onSwitched();
      onClose();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const switchable = branches?.canSwitch !== false;
  const localNames = new Set((branches?.local ?? []).map((branch) => branch.name));
  const remoteOnly = (branches?.remote ?? []).filter((branch) => !localNames.has(branch.shortName));

  const renderBranchRow = (options: {
    key: string;
    label: string;
    hint?: string;
    current?: boolean;
    onPick: () => void;
  }) => (
    <button
      key={options.key}
      type="button"
      disabled={!switchable || options.current || !!busy}
      onClick={options.onPick}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-accent/60",
        "disabled:cursor-not-allowed disabled:opacity-60",
        options.current && "bg-accent/40",
      )}
      title={options.label}
    >
      {options.current
        ? <Check className="size-3 shrink-0 text-emerald-500" />
        : <GitBranch className="size-3 shrink-0 text-muted-foreground" />}
      <span className="min-w-0 flex-1 truncate font-mono">{options.label}</span>
      {options.hint
        ? (
          <span className="shrink-0 text-[10px] break-words text-muted-foreground">
            {options.hint}
          </span>
        )
        : null}
      {busy === options.key ? <Loader2 className="size-3 shrink-0 animate-spin" /> : null}
    </button>
  );

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("api.branch.title")}</DialogTitle>
          <DialogDescription className="break-all">
            {branches ? t("api.branch.current", { branch: branches.current || "—" }) : "—"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
          {error
            ? (
              <p className="rounded bg-destructive/10 px-2 py-1.5 text-xs break-words text-destructive">
                {error}
              </p>
            )
            : null}

          {loading
            ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            )
            : branches
            ? (
              <>
                {branches.reason
                  ? (
                    <div className="flex items-start gap-1.5 rounded bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                      <CircleAlert className="mt-0.5 size-3 shrink-0" />
                      <span className="min-w-0 break-words">{branches.reason}</span>
                    </div>
                  )
                  : null}

                {branches.detached
                  ? (
                    <p className="text-[11px] break-words text-muted-foreground">
                      {t("api.branch.detached")}
                    </p>
                  )
                  : null}

                <div className="min-w-0">
                  <p className="px-1 pb-1 text-[10px] font-semibold tracking-wide uppercase text-muted-foreground">
                    {t("api.branch.local")}
                  </p>
                  <div className="flex min-w-0 flex-col">
                    {branches.local.length === 0
                      ? (
                        <p className="px-1 text-[11px] text-muted-foreground">
                          {t("api.branch.empty")}
                        </p>
                      )
                      : branches.local.map((branch) =>
                        renderBranchRow({
                          key: branch.name,
                          label: branch.name,
                          current: branch.current,
                          hint: branch.current ? t("api.branch.active") : undefined,
                          onPick: () => void switchTo(branch.name, false),
                        })
                      )}
                  </div>
                </div>

                {remoteOnly.length > 0
                  ? (
                    <div className="min-w-0">
                      <p className="px-1 pb-1 text-[10px] font-semibold tracking-wide uppercase text-muted-foreground">
                        {t("api.branch.remote")}
                      </p>
                      <div className="flex min-w-0 flex-col">
                        {remoteOnly.map((branch) =>
                          renderBranchRow({
                            key: branch.name,
                            label: branch.shortName,
                            hint: branch.remote,
                            onPick: () => void switchTo(branch.shortName, false),
                          })
                        )}
                      </div>
                    </div>
                  )
                  : null}

                <div className="min-w-0">
                  <p className="px-1 pb-1 text-[10px] font-semibold tracking-wide uppercase text-muted-foreground">
                    {t("api.branch.new")}
                  </p>
                  {creating
                    ? (
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Input
                          autoFocus
                          value={newName}
                          onChange={(event) => setNewName(event.target.value)}
                          placeholder="feature/nama-branch"
                          className="h-8 min-w-0 flex-1 font-mono text-xs"
                          spellCheck={false}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void switchTo(newName, true);
                            if (event.key === "Escape") setCreating(false);
                          }}
                        />
                        <Button
                          size="sm"
                          className="h-8 shrink-0 text-[11px]"
                          disabled={!newName.trim() || !switchable || !!busy}
                          onClick={() => void switchTo(newName, true)}
                        >
                          {t("api.branch.createSubmit")}
                        </Button>
                      </div>
                    )
                    : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 w-full justify-start gap-1 text-[11px]"
                        disabled={!switchable || !!busy}
                        onClick={() => setCreating(true)}
                      >
                        <Plus className="size-3" />
                        {t("api.branch.create")}
                      </Button>
                    )}
                </div>
              </>
            )
            : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t("api.common.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
