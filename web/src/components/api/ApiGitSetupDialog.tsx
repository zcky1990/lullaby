/**
 * Wizard Setup Git (LOCAL-B8800A, langkah 1–4).
 *
 * Alur:
 * 1. Prasyarat — checklist hijau/merah; tombol Lanjut disabled sampai hijau.
 *    Kotak "Migrasi ke lokal" hanya muncul bila worktree memang sudah ada.
 * 2. Branch & lokasi — branch `api/<slug>`, base ref HEAD, path worktree
 *    (default `{appDataDir}/worktrees/<project>/<collection>`); "Lanjut"
 *    me-refresh preflight dengan branch/path yang diketik.
 * 3. Pratinjau — daftar file + checkbox commit (+ error prasyarat terbaru).
 * 4. Terapkan — hasil (branch, worktree, commit hash); dialog **tidak** menutup
 *    sendiri supaya hasil setup terbaca, ditutup lewat tombol Tutup.
 *
 * Dialog ini juga dipakai untuk migrasi `local → git` (storage lokal) dan
 * `git → local` (dengan peringatan worktree dihapus).
 *
 * Catatan layout: isi dialog dibatasi `max-h` + `overflow-y-auto`, dan semua
 * teks panjang (path worktree, error git, branch) memakai `break-words` /
 * `break-all` supaya tidak menembus tepi dialog.
 */
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, XCircle } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  apiClientApi,
  type ApiPreflight,
  type ApiSetupResult,
  type ApiStorage,
} from "@/lib/api-collections";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  projectId: string;
  collectionId: string;
  onClose: () => void;
  onDone: () => void;
}

const SCAFFOLD_FILES = [
  "api-collection.json",
  "environments/dev.json",
  "environments/dev.local.json (gitignored)",
  "users/get-user.json",
  ".gitignore",
];

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      {ok
        ? <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
        : <XCircle className="size-3.5 shrink-0 text-destructive" />}
      <span className={cn("min-w-0 truncate", !ok && "text-destructive")} title={label}>
        {label}
      </span>
    </div>
  );
}

export function ApiGitSetupDialog({ projectId, collectionId, onClose, onDone }: Props) {
  const { t } = useI18n();
  const [step, setStep] = useState(1);
  const [storage, setStorage] = useState<ApiStorage>("local");
  const [hasWorktree, setHasWorktree] = useState(true);
  const [preflight, setPreflight] = useState<ApiPreflight | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [branch, setBranch] = useState("");
  const [baseRef, setBaseRef] = useState("HEAD");
  const [worktreePath, setWorktreePath] = useState("");
  const [adoptExisting, setAdoptExisting] = useState(false);
  const [initRepo, setInitRepo] = useState(false);
  const [initialCommit, setInitialCommit] = useState(true);
  const [allowLocalhost, setAllowLocalhost] = useState(false);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<ApiSetupResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClientApi.getCollection(projectId, collectionId);
      setStorage(data.collection.storage);
      setHasWorktree(!!data.collection.worktreePath);
      setAllowLocalhost(data.collection.allowLocalhost);
      const report = await apiClientApi.preflight(projectId, collectionId, {
        branch: branch || undefined,
        worktreePath: worktreePath || undefined,
      });
      setPreflight(report.preflight);
      if (!branch) setBranch(report.preflight.branch);
      if (!worktreePath) setWorktreePath(report.preflight.worktreePath);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId, collectionId, branch, worktreePath]);

  useEffect(() => {
    void load();
    // Sengaja hanya saat dialog dibuka; perubahan branch/path memakai tombol Lanjut.
    // deno-lint-ignore-next-line
  }, [collectionId]);

  /** Langkah 2 → 3: validasi ulang dengan branch/worktree yang diketik. */
  const goPreview = async () => {
    setLoading(true);
    setError(null);
    try {
      const report = await apiClientApi.preflight(projectId, collectionId, {
        branch: branch || undefined,
        worktreePath: worktreePath || undefined,
      });
      setPreflight(report.preflight);
      if (!branch) setBranch(report.preflight.branch);
      if (!worktreePath) setWorktreePath(report.preflight.worktreePath);
      setStep(3);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      const setup = await apiClientApi.setupGit(projectId, collectionId, {
        branch: branch || undefined,
        baseRef,
        worktreePath: worktreePath || undefined,
        adoptExisting,
        initRepo,
        initialCommit,
        allowLocalhost,
      });
      setResult(setup);
      setStorage("git");
      setHasWorktree(true);
      setStep(4);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setApplying(false);
    }
  };

  const migrateToLocal = async () => {
    setApplying(true);
    setError(null);
    try {
      await apiClientApi.migrate(projectId, collectionId, "local");
      onDone();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setApplying(false);
    }
  };

  const prerequisitesOk = !!preflight && preflight.workspace !== null &&
    (preflight.isRepo || initRepo) && (preflight.adoptable || preflight.worktreeExists === false) &&
    !preflight.branchTakenBy;

  const blockedByBranch = !!preflight?.branchTakenBy && !adoptExisting;

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("api.setup.title")}</DialogTitle>
          <DialogDescription className="break-words">
            {`${t("api.setup.step1")} · ${t("api.setup.step2")} · ${t("api.setup.step3")} · ${
              t("api.setup.step4")
            } → ${step}/4`}
          </DialogDescription>
        </DialogHeader>

        {loading
          ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          )
          : (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
              {error
                ? (
                  <p className="rounded bg-destructive/10 px-2 py-1.5 text-xs break-words text-destructive">
                    {error}
                  </p>
                )
                : null}

              {step === 1
                ? (
                  <div className="flex min-w-0 flex-col gap-2">
                    <Check
                      ok={!!preflight?.workspace}
                      label={`${t("api.setup.workspace")}: ${preflight?.workspace ?? "—"}`}
                    />
                    <Check ok={!!preflight?.isRepo || initRepo} label={t("api.setup.repo")} />
                    <Check
                      ok={!!preflight &&
                        (preflight.worktreeExists === false || preflight.adoptable)}
                      label={t("api.setup.worktree")}
                    />
                    <Check
                      ok={!preflight?.branchTakenBy}
                      label={preflight?.branchTakenBy
                        ? `Branch dipakai di ${preflight.branchTakenBy}`
                        : `Branch ${preflight?.branch ?? ""}`}
                    />
                    {preflight && !preflight.isRepo
                      ? (
                        <label className="flex items-center gap-2 text-xs">
                          <Switch checked={initRepo} onCheckedChange={setInitRepo} />
                          {t("api.setup.initRepo")}
                        </label>
                      )
                      : null}
                    {preflight?.branchTakenBy && preflight.suggestedBranch
                      ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="max-w-full self-start text-xs"
                          onClick={() => setBranch(preflight.suggestedBranch ?? branch)}
                        >
                          <span className="truncate">
                            {`Pakai ${preflight.suggestedBranch}`}
                          </span>
                        </Button>
                      )
                      : null}
                    <div className="flex min-w-0 flex-wrap gap-1">
                      {preflight?.errors.map((message) => (
                        <Badge
                          key={message}
                          variant="outline"
                          className="max-w-full text-left text-[10px] break-words whitespace-normal"
                        >
                          {message}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )
                : null}

              {step === 2
                ? (
                  <div className="grid min-w-0 gap-2">
                    <div className="grid gap-1">
                      <Label className="text-xs">{t("api.setup.branch")}</Label>
                      <Input
                        value={branch}
                        onChange={(event) => setBranch(event.target.value)}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <div className="grid gap-1">
                      <Label className="text-xs">{t("api.setup.baseRef")}</Label>
                      <Input
                        value={baseRef}
                        onChange={(event) => setBaseRef(event.target.value)}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <div className="grid gap-1">
                      <Label className="text-xs">{t("api.setup.worktreePath")}</Label>
                      <Input
                        value={worktreePath}
                        onChange={(event) => setWorktreePath(event.target.value)}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs">
                      <Switch checked={adoptExisting} onCheckedChange={setAdoptExisting} />
                      {t("api.setup.adopt")}
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <Switch checked={allowLocalhost} onCheckedChange={setAllowLocalhost} />
                      {t("api.setup.allowLocalhost")}
                    </label>
                    {allowLocalhost
                      ? (
                        <p className="rounded bg-amber-500/10 px-2 py-1 text-[11px] break-words text-amber-600 dark:text-amber-400">
                          {t("api.setup.allowLocalhostWarning")}
                        </p>
                      )
                      : null}
                  </div>
                )
                : null}

              {step === 3
                ? (
                  <div className="flex min-w-0 flex-col gap-2">
                    <p className="text-xs font-medium">{t("api.setup.files")}</p>
                    <ul className="min-w-0 overflow-x-auto rounded border border-border/60 p-2 font-mono text-[11px] text-muted-foreground">
                      {SCAFFOLD_FILES.map((file) => (
                        <li key={file} className="break-all">{file}</li>
                      ))}
                    </ul>
                    <label className="flex items-center gap-2 text-xs">
                      <Switch checked={initialCommit} onCheckedChange={setInitialCommit} />
                      {t("api.setup.initialCommit")}
                    </label>
                    <p className="text-[11px] break-words text-muted-foreground">
                      Commit dan Push adalah aksi terpisah.
                    </p>
                    {preflight && preflight.errors.length > 0
                      ? (
                        <div className="flex items-start gap-1.5 rounded bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                          <CircleAlert className="mt-0.5 size-3 shrink-0" />
                          <div className="min-w-0 flex-1 break-words">
                            {preflight.errors.map((message) => (
                              <p key={message}>{message}</p>
                            ))}
                          </div>
                        </div>
                      )
                      : null}
                  </div>
                )
                : null}

              {step === 4 && result
                ? (
                  <div className="flex min-w-0 flex-col gap-1 text-xs">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
                      {t("api.setup.done")}
                    </div>
                    <p className="font-mono text-[11px] break-all">branch: {result.branch}</p>
                    <p className="font-mono text-[11px] break-all">
                      worktree: {result.worktreePath}
                    </p>
                    <p className="font-mono text-[11px] break-all">commit: {result.commit ?? "—"}</p>
                    <div className="mt-1 flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        onClick={() => navigator.clipboard?.writeText(result.worktreePath)}
                      >
                        {t("api.setup.copyPath")}
                      </Button>
                    </div>
                  </div>
                )
                : null}

              {storage === "git" && hasWorktree && step === 1
                ? (
                  <div className="mt-1 rounded border border-amber-500/40 p-2">
                    <p className="text-[11px] break-words text-amber-600 dark:text-amber-400">
                      {t("api.setup.migrateWarning")}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-1 h-7 text-[11px]"
                      disabled={applying}
                      onClick={() => void migrateToLocal()}
                    >
                      {t("api.setup.migrateToLocal")}
                    </Button>
                  </div>
                )
                : null}
            </div>
          )}

        <DialogFooter>
          {step > 1 && step < 4
            ? (
              <Button variant="ghost" size="sm" onClick={() => setStep((value) => value - 1)}>
                {t("api.setup.back")}
              </Button>
            )
            : null}
          <Button variant="ghost" size="sm" onClick={step === 4 ? onDone : onClose}>
            {step === 4 ? t("api.common.close") : t("api.setup.cancel")}
          </Button>
          {step === 1
            ? (
              <Button size="sm" disabled={!prerequisitesOk} onClick={() => setStep(2)}>
                {t("api.setup.next")}
              </Button>
            )
            : null}
          {step === 2
            ? (
              <Button
                size="sm"
                disabled={!branch.trim() || !worktreePath.trim() || loading}
                onClick={() => void goPreview()}
              >
                {t("api.setup.next")}
              </Button>
            )
            : null}
          {step === 3
            ? (
              <Button
                size="sm"
                disabled={applying || blockedByBranch}
                title={blockedByBranch ? t("api.panel.setupFirst") : undefined}
                onClick={() => void apply()}
              >
                {applying ? t("api.common.loading") : t("api.setup.apply")}
              </Button>
            )
            : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
