/**
 * Wizard Setup Git (LOCAL-B8800A, langkah 1–4).
 *
 * Alur:
 * 1. **Sumber + prasyarat** — dropdown "buka dari folder lokal/worktree yang
 *    ada" vs "clone dari git remote". Sumber `existing` lanjut ke pilihan scope
 *    (`pakai git project` / `worktree terpisah`); sumber `clone` menampilkan
 *    pilihan protokol **SSH/HTTPS** + URL (branch **mengikuti hasil clone**,
 *    bisa diganti setelah setup lewat tombol branch di panel API). Checklist
 *    hijau/merah menyesuaikan sumber, dan tombol Lanjut disabled sampai hijau.
 *    Kotak "Migrasi ke lokal" hanya muncul bila folder/worktree memang ada.
 * 2. **Lokasi** — scope `worktree`: branch `api/<slug>`, base ref, path worktree;
 *    scope `workspace`: folder di dalam repo project (`api-collections/<slug>`);
 *    sumber `clone`: folder tujuan clone (harus kosong). Path/folder bisa diketik
 *    **atau** dipilih lewat dialog folder native (binding `chooseDirectory`; di
 *    browser biasa tombolnya disabled dan path tetap bisa ditempel manual).
 *    Setiap pemilihan langsung me-refresh preflight (silent, tanpa skeleton)
 *    supaya error "di dalam workspace" / "folder tidak kosong" muncul saat itu
 *    juga, plus tawaran `<folder>/<slug>` sebagai alternatif satu klik.
 * 3. **Pratinjau** — daftar file + opsi commit awal (**hanya** scope `worktree`
 *    sumber `existing`; scope `workspace` commit-nya milik panel Git project,
 *    clone mengikuti isi repo remote).
 * 4. **Terapkan** — hasil (sumber, scope, branch/folder, path, commit); dialog
 *    **tidak** menutup sendiri supaya hasil setup terbaca, ditutup lewat tombol
 *    Tutup.
 *
 * Collection `local` dikonversi lewat endpoint **migrate** (setup + salin semua
 * request/environment), bukan `setup-git` saja — kalau tidak, request lama
 * tertinggal di SQLite saat storage berubah jadi `git`.
 *
 * Catatan layout: isi dialog dibatasi `max-h` + `overflow-y-auto`, dan semua
 * teks panjang (path worktree, error git, branch, URL clone) memakai
 * `break-words` / `break-all` supaya tidak menembus tepi dialog.
 */
import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  CloudDownload,
  FolderGit2,
  FolderOpen,
  GitBranch,
  XCircle,
} from "lucide-react";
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
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  apiClientApi,
  type ApiCloneProtocol,
  type ApiGitScope,
  type ApiGitSource,
  type ApiPreflight,
  type ApiSetupGitInput,
  type ApiSetupResult,
  type ApiStorage,
} from "@/lib/api-collections";
import {
  cloneUrlError,
  cloneUrlPlaceholder,
  type CloneUrlError,
  initialCloneProtocol,
  initialGitScope,
  initialGitSource,
  normalizePickedPath,
  toWorkspaceRelativePath,
  worktreePathFromPick,
} from "@/lib/api-collection-flow";
import { canPickDirectory, chooseDirectory } from "@/lib/bindings";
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

const CLONE_ERROR_KEY: Record<CloneUrlError, string> = {
  empty: "api.setup.cloneUrlRequired",
  credentials: "api.setup.cloneUrlCredentials",
  protocol: "api.setup.cloneUrlProtocol",
  invalid: "api.setup.cloneUrlInvalid",
};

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
  const [slug, setSlug] = useState("");
  const [gitScope, setGitScope] = useState<ApiGitScope>("worktree");
  const [gitSource, setGitSource] = useState<ApiGitSource>("existing");
  const [cloneProtocol, setCloneProtocol] = useState<ApiCloneProtocol>("https");
  const [cloneUrl, setCloneUrl] = useState("");
  const [preflight, setPreflight] = useState<ApiPreflight | null>(null);
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [branch, setBranch] = useState("");
  const [baseRef, setBaseRef] = useState("HEAD");
  const [worktreePath, setWorktreePath] = useState("");
  const [folder, setFolder] = useState("");
  const [adoptExisting, setAdoptExisting] = useState(false);
  const [initRepo, setInitRepo] = useState(false);
  const [initialCommit, setInitialCommit] = useState(true);
  const [allowLocalhost, setAllowLocalhost] = useState(false);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<ApiSetupResult | null>(null);

  const shared = gitScope === "workspace" && gitSource === "existing";
  const clone = gitSource === "clone";
  const pickable = canPickDirectory();
  const cloneInputError = clone ? cloneUrlError(cloneProtocol, cloneUrl) : null;

  /**
   * Preflight untuk sumber/scope/lokasi tertentu. Nilai diteruskan eksplisit
   * supaya mengganti sumber/scope langsung memvalidasi prasyarat yang baru
   * (bukan menampilkan hasil lama).
   */
  const runPreflight = useCallback(async (options: {
    gitScope?: ApiGitScope;
    gitSource?: ApiGitSource;
    cloneProtocol?: ApiCloneProtocol;
    cloneUrl?: string;
    branch?: string;
    worktreePath?: string;
    folder?: string;
    silent?: boolean;
  } = {}) => {
    if (!options.silent) setLoading(true);
    setError(null);
    try {
      const scope = options.gitScope ?? gitScope;
      const source = options.gitSource ?? gitSource;
      const protocol = options.cloneProtocol ?? cloneProtocol;
      const report = await apiClientApi.preflight(projectId, collectionId, {
        gitSource: source,
        gitScope: scope,
        cloneProtocol: protocol,
        cloneUrl: source === "clone" ? (options.cloneUrl ?? cloneUrl) || undefined : undefined,
        branch: source === "existing" && scope === "worktree"
          ? (options.branch ?? branch) || undefined
          : undefined,
        worktreePath: source === "existing" && scope === "workspace"
          ? undefined
          : (options.worktreePath ?? worktreePath) || undefined,
        folder: source === "existing" && scope === "workspace"
          ? (options.folder ?? folder) || undefined
          : undefined,
      });
      const next = report.preflight;
      setPreflight(next);
      if (next.gitScope === "workspace" && next.gitSource === "existing") {
        setFolder(next.folder);
      } else {
        if (next.gitSource === "existing") setBranch((current) => current || next.branch);
        setWorktreePath((current) => current || next.worktreePath);
      }
      return next;
    } catch (error) {
      setError((error as Error).message);
      return null;
    } finally {
      if (!options.silent) setLoading(false);
    }
  }, [
    projectId,
    collectionId,
    gitScope,
    gitSource,
    cloneProtocol,
    cloneUrl,
    branch,
    worktreePath,
    folder,
  ]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClientApi.getCollection(projectId, collectionId);
      setStorage(data.collection.storage);
      setHasWorktree(!!data.collection.worktreePath);
      setAllowLocalhost(data.collection.allowLocalhost);
      setSlug(data.collection.slug);
      const scope = initialGitScope(data.collection.gitScope);
      const source = initialGitSource(data.collection.gitSource);
      setGitScope(scope);
      setGitSource(source);
      setCloneProtocol(initialCloneProtocol(data.collection.remoteUrl));
      if (source === "clone") setCloneUrl(data.collection.remoteUrl ?? "");
      if (data.collection.branch) setBranch(data.collection.branch);
      await runPreflight({ gitScope: scope, gitSource: source, silent: true });
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId, collectionId, runPreflight]);

  useEffect(() => {
    void load();
    // Sengaja hanya saat dialog dibuka; perubahan sumber/scope memakai handler.
    // deno-lint-ignore-next-line
  }, [collectionId]);

  /** Ganti scope → preflight ulang supaya checklist mengikuti scope baru. */
  const changeScope = (next: ApiGitScope) => {
    if (next === gitScope) return;
    setGitScope(next);
    setResult(null);
    void runPreflight({ gitScope: next });
  };

  /** Ganti sumber (existing/clone) → reset hasil + validasi ulang. */
  const changeSource = (next: ApiGitSource) => {
    if (next === gitSource) return;
    setGitSource(next);
    setResult(null);
    // Clone selalu repo terpisah: scope project tidak relevan.
    const scope = next === "clone" ? "worktree" : gitScope;
    if (next === "clone") setGitScope("worktree");
    void runPreflight({
      gitSource: next,
      gitScope: scope,
      cloneUrl: next === "clone" ? cloneUrl : undefined,
    });
  };

  /** Ganti protokol clone → URL dinormalisasi ulang oleh server. */
  const changeCloneProtocol = (next: ApiCloneProtocol) => {
    if (next === cloneProtocol) return;
    setCloneProtocol(next);
    setResult(null);
    void runPreflight({ cloneProtocol: next, silent: true });
  };

  /** URL clone berubah → validasi ringan di klien + preflight silent. */
  const changeCloneUrl = (value: string) => {
    setCloneUrl(value);
    setResult(null);
    void runPreflight({ cloneUrl: value, silent: true });
  };

  /** Langkah 2 → 3: validasi ulang dengan nilai yang diketik. */
  const goPreview = async () => {
    const next = await runPreflight();
    if (next) setStep(3);
  };

  /**
   * Pilih folder kerja (worktree / folder repo project / tujuan clone) lewat
   * dialog native. Nilai yang dipilih dipakai apa adanya lalu langsung
   * divalidasi preflight.
   */
  const pickWorktreePath = async () => {
    if (picking || !pickable) return;
    setPicking(true);
    try {
      const chosen = await chooseDirectory(
        t(clone ? "api.setup.pickCloneTitle" : "api.setup.pickWorktreeTitle"),
        worktreePath || preflight?.worktreePath,
      );
      if (!chosen) return;
      const next = normalizePickedPath(chosen);
      if (!next) return;
      setWorktreePath(next);
      setResult(null);
      await runPreflight({ worktreePath: next, silent: true });
    } finally {
      setPicking(false);
    }
  };

  /** Folder induk yang tidak kosong → tawarkan `<folder yang dipilih>/<slug>`. */
  const useSuggestedWorktreePath = async () => {
    const next = worktreePathFromPick(worktreePath, slug);
    if (!next || next === worktreePath) return;
    setWorktreePath(next);
    await runPreflight({ worktreePath: next, silent: true });
  };

  /**
   * Pilih folder collection di dalam repo project (scope `workspace`). Path
   * absolut dari dialog native diubah jadi relatif terhadap workspace; folder di
   * luar workspace ditolak di sini supaya user tidak menunggu round-trip.
   */
  const pickSharedFolder = async () => {
    if (picking || !pickable) return;
    setPicking(true);
    try {
      const chosen = await chooseDirectory(
        t("api.setup.pickFolderTitle"),
        preflight?.workspace ?? preflight?.worktreePath,
      );
      if (!chosen) return;
      const picked = toWorkspaceRelativePath(preflight?.workspace ?? null, chosen);
      if (picked.outside || !picked.folder) {
        setError(t("api.setup.folderOutsideWorkspace"));
        return;
      }
      setFolder(picked.folder);
      setResult(null);
      await runPreflight({ folder: picked.folder, silent: true });
    } finally {
      setPicking(false);
    }
  };

  const setupInput = (): ApiSetupGitInput => ({
    gitSource,
    gitScope: clone ? "worktree" : gitScope,
    cloneProtocol: clone ? cloneProtocol : undefined,
    cloneUrl: clone ? cloneUrl.trim() || undefined : undefined,
    branch: shared || clone ? undefined : branch || undefined,
    baseRef: shared || clone ? "HEAD" : baseRef,
    worktreePath: clone
      ? worktreePath || undefined
      : shared
      ? undefined
      : worktreePath || undefined,
    folder: shared ? folder || undefined : undefined,
    adoptExisting: clone ? false : adoptExisting,
    initRepo: clone ? false : initRepo,
    // Scope `workspace`: commit milik project. Sumber `clone`: commit milik repo
    // remote, jadi jangan commit otomatis saat migrasi.
    initialCommit: shared || clone ? false : initialCommit,
    allowLocalhost,
  });

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      if (storage === "local") {
        // Konversi lokal → git: **migrate** ikut menyalin request + environment.
        const migrated = await apiClientApi.migrate(projectId, collectionId, "git", setupInput());
        const info = await apiClientApi.getCollection(projectId, collectionId);
        setResult({
          collection: migrated.collection,
          worktreePath: info.collection.worktreePath ?? "",
          branch: info.collection.branch ?? "",
          baseRef: info.collection.baseRef ?? "HEAD",
          commit: migrated.commit ?? info.collection.lastCommit,
          adopted: false,
          files: [],
          gitScope: info.collection.gitScope,
          gitSource: info.collection.gitSource,
          folder: info.collection.gitScope === "workspace" ? info.collection.worktreePath : null,
        });
      } else {
        setResult(await apiClientApi.setupGit(projectId, collectionId, setupInput()));
      }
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

  /** Preflight yang benar-benar menggambarkan nilai input saat ini (bukan hasil lama). */
  const preflightFresh = !!preflight &&
    (preflight.gitSource ?? "existing") === gitSource &&
    (shared
      ? normalizePickedPath(preflight.folder) === normalizePickedPath(folder)
      : normalizePickedPath(preflight.worktreePath) === normalizePickedPath(worktreePath));

  /**
   * Prasyarat umum. Sumber `clone` tidak membutuhkan repo project — cukup URL
   * valid + folder tujuan kosong (server sudah merangkumnya di `preflight.ok`).
   */
  const prerequisitesOk = !!preflight && (clone
    ? preflightFresh && preflight.ok && !cloneInputError
    : preflight.workspace !== null &&
      (preflight.isRepo || initRepo) &&
      (preflight.worktreeExists === false || preflight.adoptable) &&
      (shared || !preflight.branchTakenBy));

  const blockedByBranch = !shared && !clone && !!preflight?.branchTakenBy && !adoptExisting;

  /** Folder sudah ada tapi bukan collection → `git worktree add`/clone menolak. */
  const worktreeTargetBlocked = preflightFresh && !!preflight?.worktreeExists &&
    !preflight?.adoptable;

  const suggestedWorktreePath = worktreePath ? worktreePathFromPick(worktreePath, slug) : "";
  const browseTitle = pickable ? t("api.setup.browse") : t("api.setup.browseUnsupported");

  const renderLocationInput = () => (
    <div className="grid gap-1">
      <Label className="text-xs">
        {clone ? t("api.setup.cloneTarget") : t("api.setup.worktreePath")}
      </Label>
      <div className="flex min-w-0 items-center gap-1.5">
        <Input
          value={worktreePath}
          onChange={(event) => setWorktreePath(event.target.value)}
          className="h-8 min-w-0 flex-1 font-mono text-xs"
          spellCheck={false}
          onBlur={() => void runPreflight({ silent: true })}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 shrink-0 gap-1 px-2 text-[11px]"
          onClick={() => void pickWorktreePath()}
          disabled={!pickable || picking}
          title={browseTitle}
        >
          <FolderOpen className="size-3.5" />
          <span className="hidden sm:inline">{t("api.setup.browse")}</span>
        </Button>
      </div>
      {!pickable
        ? (
          <p className="text-[10px] break-words text-muted-foreground">
            {t("api.setup.browseUnsupported")}
          </p>
        )
        : null}
      {worktreeTargetBlocked && suggestedWorktreePath && suggestedWorktreePath !== worktreePath
        ? (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <p className="text-[10px] break-words text-destructive">
              {t(clone ? "api.setup.cloneTargetNotEmpty" : "api.setup.pathNotEmpty")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 max-w-full px-2 text-[10px]"
              disabled={picking}
              onClick={() => void useSuggestedWorktreePath()}
            >
              <span className="truncate">
                {t("api.setup.useSuggestedPath", { path: suggestedWorktreePath })}
              </span>
            </Button>
          </div>
        )
        : null}
      {preflightFresh && preflight?.adoptable
        ? (
          <p className="text-[10px] break-words text-muted-foreground">
            {t("api.setup.pathAdoptable")}
          </p>
        )
        : null}
    </div>
  );

  const renderErrors = () =>
    preflightFresh && preflight && preflight.errors.length > 0
      ? (
        <div className="flex items-start gap-1.5 rounded bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
          <CircleAlert className="mt-0.5 size-3 shrink-0" />
          <div className="min-w-0 flex-1 break-words">
            {preflight.errors.map((message) => <p key={message}>{message}</p>)}
          </div>
        </div>
      )
      : null;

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
                    <div className="grid gap-1">
                      <Label className="text-xs">{t("api.setup.source")}</Label>
                      <Select
                        value={gitSource}
                        onValueChange={(value) => changeSource(value as ApiGitSource)}
                      >
                        <SelectTrigger size="sm" className="h-8 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="existing">
                            {t("api.setup.source.existing")}
                          </SelectItem>
                          <SelectItem value="clone">{t("api.setup.source.clone")}</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-[11px] break-words text-muted-foreground">
                        {t(clone ? "api.setup.source.cloneHint" : "api.setup.source.existingHint")}
                      </p>
                    </div>

                    {clone
                      ? (
                        <div className="grid gap-1">
                          <Label className="text-xs">{t("api.setup.cloneProtocol")}</Label>
                          <div className="grid gap-1 sm:grid-cols-2">
                            {(["ssh", "https"] as ApiCloneProtocol[]).map((protocol) => (
                              <Button
                                key={protocol}
                                type="button"
                                variant={cloneProtocol === protocol ? "secondary" : "outline"}
                                size="sm"
                                className="h-auto min-w-0 justify-start px-2 py-1.5 text-left text-[11px] whitespace-normal"
                                onClick={() => changeCloneProtocol(protocol)}
                              >
                                <CloudDownload className="mr-1 size-3.5 shrink-0" />
                                <span className="min-w-0 break-words">
                                  {t(`api.setup.cloneProtocol.${protocol}`)}
                                </span>
                              </Button>
                            ))}
                          </div>
                          <Label className="mt-1 text-xs">{t("api.setup.cloneUrl")}</Label>
                          <Input
                            value={cloneUrl}
                            onChange={(event) => changeCloneUrl(event.target.value)}
                            onBlur={() => void runPreflight({ cloneUrl, silent: true })}
                            placeholder={cloneUrlPlaceholder(cloneProtocol)}
                            className="h-8 font-mono text-xs"
                            spellCheck={false}
                            autoCapitalize="off"
                            autoCorrect="off"
                          />
                          {cloneInputError
                            ? (
                              <p className="text-[10px] break-words text-destructive">
                                {t(CLONE_ERROR_KEY[cloneInputError])}
                              </p>
                            )
                            : (
                              <p className="text-[10px] break-words text-muted-foreground">
                                {t(`api.setup.cloneUrlHint.${cloneProtocol}`)}
                              </p>
                            )}
                          <p className="text-[10px] break-words text-muted-foreground">
                            {t("api.setup.cloneBranchAuto")}
                          </p>
                        </div>
                      )
                      : (
                        <div className="grid gap-1">
                          <Label className="text-xs">{t("api.setup.scope")}</Label>
                          <div className="grid gap-1 sm:grid-cols-2">
                            {(["workspace", "worktree"] as ApiGitScope[]).map((scope) => (
                              <Button
                                key={scope}
                                type="button"
                                variant={gitScope === scope ? "secondary" : "outline"}
                                size="sm"
                                className="h-auto min-w-0 justify-start px-2 py-1.5 text-left text-[11px] whitespace-normal"
                                onClick={() => changeScope(scope)}
                              >
                                {scope === "workspace"
                                  ? <FolderGit2 className="mr-1 size-3.5 shrink-0" />
                                  : <GitBranch className="mr-1 size-3.5 shrink-0" />}
                                <span className="min-w-0 break-words">
                                  {t(`api.setup.scope.${scope}`)}
                                </span>
                              </Button>
                            ))}
                          </div>
                          <p className="text-[11px] break-words text-muted-foreground">
                            {t(
                              shared
                                ? "api.setup.scope.workspaceHint"
                                : "api.setup.scope.worktreeHint",
                            )}
                          </p>
                        </div>
                      )}

                    {clone
                      ? (
                        <>
                          <Check
                            ok={!cloneInputError && !!preflight?.cloneUrl}
                            label={preflight?.cloneUrl
                              ? `${t("api.setup.cloneUrl")}: ${preflight.cloneUrl}`
                              : t("api.setup.cloneUrlRequired")}
                          />
                          <Check
                            ok={preflightFresh && preflight?.worktreeExists !== true}
                            label={`${t("api.setup.cloneTarget")}: ${
                              preflight?.worktreePath ?? worktreePath ?? "—"
                            }`}
                          />
                          <p className="text-[11px] break-words text-muted-foreground">
                            {t("api.setup.cloneRepoSeparate")}
                          </p>
                        </>
                      )
                      : (
                        <>
                          <Check
                            ok={!!preflight?.workspace}
                            label={`${t("api.setup.workspace")}: ${preflight?.workspace ?? "—"}`}
                          />
                          <Check ok={!!preflight?.isRepo || initRepo} label={t("api.setup.repo")} />
                          <Check
                            ok={!!preflight &&
                              (preflight.worktreeExists === false || preflight.adoptable)}
                            label={shared ? t("api.setup.folder") : t("api.setup.worktree")}
                          />
                          {shared
                            ? (
                              <Check
                                ok={!!preflight?.isRepo}
                                label={preflight?.branch
                                  ? t("api.setup.branchFromRepo", { branch: preflight.branch })
                                  : t("api.setup.branchFromRepoUnknown")}
                              />
                            )
                            : (
                              <Check
                                ok={!preflight?.branchTakenBy}
                                label={preflight?.branchTakenBy
                                  ? `Branch dipakai di ${preflight.branchTakenBy}`
                                  : `Branch ${preflight?.branch ?? ""}`}
                              />
                            )}
                          {preflight && !preflight.isRepo
                            ? (
                              <label className="flex items-center gap-2 text-xs">
                                <Switch checked={initRepo} onCheckedChange={setInitRepo} />
                                {t("api.setup.initRepo")}
                              </label>
                            )
                            : null}
                          {!shared && preflight?.branchTakenBy && preflight.suggestedBranch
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
                        </>
                      )}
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
                    {shared
                      ? (
                        <>
                          <div className="grid gap-1">
                            <Label className="text-xs">{t("api.setup.folder")}</Label>
                            <div className="flex min-w-0 items-center gap-1.5">
                              <Input
                                value={folder}
                                onChange={(event) => setFolder(event.target.value)}
                                className="h-8 min-w-0 flex-1 font-mono text-xs"
                                spellCheck={false}
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 shrink-0 gap-1 px-2 text-[11px]"
                                onClick={() => void pickSharedFolder()}
                                disabled={!pickable || picking}
                                title={browseTitle}
                              >
                                <FolderOpen className="size-3.5" />
                                <span className="hidden sm:inline">{t("api.setup.browse")}</span>
                              </Button>
                            </div>
                            <p className="text-[10px] break-all text-muted-foreground">
                              {preflight?.worktreePath ?? ""}
                            </p>
                          </div>
                          <p className="rounded bg-muted/40 px-2 py-1 text-[11px] break-words text-muted-foreground">
                            {t("api.setup.sharedNoCommit")}
                          </p>
                        </>
                      )
                      : clone
                      ? (
                        <>
                          {renderLocationInput()}
                          <p className="rounded bg-muted/40 px-2 py-1 text-[11px] break-words text-muted-foreground">
                            {t("api.setup.cloneBranchAuto")}
                          </p>
                        </>
                      )
                      : (
                        <>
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
                          {renderLocationInput()}
                          <label className="flex items-center gap-2 text-xs">
                            <Switch checked={adoptExisting} onCheckedChange={setAdoptExisting} />
                            {t("api.setup.adopt")}
                          </label>
                        </>
                      )}
                    {renderErrors()}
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
                    {clone
                      ? (
                        <>
                          <p className="text-xs font-medium">{t("api.setup.source.clone")}</p>
                          <p className="font-mono text-[11px] break-all text-muted-foreground">
                            {preflight?.cloneUrl || cloneUrl}
                          </p>
                          <p className="font-mono text-[11px] break-all text-muted-foreground">
                            {`${t("api.setup.cloneTarget")}: ${
                              preflight?.worktreePath ?? worktreePath
                            }`}
                          </p>
                          <p className="rounded bg-muted/40 px-2 py-1 text-[11px] break-words text-muted-foreground">
                            {t("api.setup.clonePreviewNote")}
                          </p>
                        </>
                      )
                      : (
                        <>
                          <p className="text-xs font-medium">{t("api.setup.files")}</p>
                          <ul className="min-w-0 overflow-x-auto rounded border border-border/60 p-2 font-mono text-[11px] text-muted-foreground">
                            {SCAFFOLD_FILES.map((file) => (
                              <li key={file} className="break-all">{file}</li>
                            ))}
                          </ul>
                          <p className="font-mono text-[11px] break-all text-muted-foreground">
                            {shared
                              ? `${t("api.setup.folder")}: ${preflight?.worktreePath ?? folder}`
                              : `${t("api.setup.worktreePath")}: ${
                                preflight?.worktreePath ?? worktreePath
                              }`}
                          </p>
                          {shared
                            ? (
                              <p className="rounded bg-muted/40 px-2 py-1 text-[11px] break-words text-muted-foreground">
                                {t("api.setup.sharedNoCommit")}
                              </p>
                            )
                            : (
                              <>
                                <label className="flex items-center gap-2 text-xs">
                                  <Switch
                                    checked={initialCommit}
                                    onCheckedChange={setInitialCommit}
                                  />
                                  {t("api.setup.initialCommit")}
                                </label>
                                <p className="text-[11px] break-words text-muted-foreground">
                                  Commit dan Push adalah aksi terpisah.
                                </p>
                              </>
                            )}
                        </>
                      )}
                    {renderErrors()}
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
                    <p className="font-mono text-[11px] break-all">
                      {t("api.setup.source")}:{" "}
                      {t(`api.setup.source.${result.gitSource ?? gitSource}`)}
                    </p>
                    <p className="font-mono text-[11px] break-all">
                      scope: {t(`api.setup.scope.${result.gitScope ?? gitScope}`)}
                    </p>
                    <p className="font-mono text-[11px] break-all">branch: {result.branch}</p>
                    <p className="font-mono text-[11px] break-all">
                      {result.gitScope === "workspace"
                        ? `${t("api.setup.folder")}: ${result.folder ?? ""}`
                        : result.gitSource === "clone"
                        ? `${t("api.setup.cloneTarget")}: ${result.worktreePath}`
                        : `worktree: ${result.worktreePath}`}
                    </p>
                    <p className="font-mono text-[11px] break-all">
                      {(result.gitScope ?? gitScope) === "workspace"
                        ? t("api.setup.sharedNoCommit")
                        : `commit: ${result.commit ?? "—"}`}
                    </p>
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
                      {shared ? t("api.setup.sharedMigrateWarning") : t("api.setup.migrateWarning")}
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
                disabled={loading || picking || !!cloneInputError ||
                  (shared ? !folder.trim() : !worktreePath.trim()) ||
                  (!shared && !clone && !branch.trim())}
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
