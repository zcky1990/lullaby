/**
 * Panel kiri Menu API (LOCAL-2BFA28).
 *
 * Tree: collection (banyak per project) → folder → request. Badge storage
 * (`lokal`/`git`), scope git (`worktree` vs `git project`), sumber git (`clone`),
 * branch + jumlah file belum di-commit, dan status `not_setup`/`missing`/
 * `detached` dari `git-status`.
 *
 * Panel **tidak menyentuh router**: klik request memanggil
 * `onOpenRequest(collectionId, slug)` yang disediakan shell.
 *
 * Alur: satu sumber keputusan `collectionHealth()` (`lib/api-collection-flow`)
 * — collection git tanpa worktree hanya menawarkan Setup wizard, dan aksi
 * request/import/env dinonaktifkan supaya tidak berakhir error 400 di server.
 *
 * **Scope git** (`LOCAL-A4010B` lanjutan): collection dengan `gitScope:
 * "workspace"` memakai git project — tombol Commit/Push/Repair disembunyikan
 * karena commit/push dikerjakan panel Git project.
 *
 * **Sumber git**: collection hasil `clone` menampilkan badge `clone`; branch-nya
 * bisa diganti lewat dialog branch (worktree/clone saja, bukan git project).
 *
 * Semua dialog di-`lazy()` supaya tidak masuk chunk utama.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  CloudUpload,
  GitBranch,
  GitCommitHorizontal,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  apiClientApi,
  type ApiCollection,
  type ApiGitStatus,
  type ApiRequestRecord,
  type ApiStorage,
} from "@/lib/api-collections";
import {
  type ApiCollectionHealth,
  canCommit,
  canEditRequests,
  canPush,
  canRepairWorktree,
  canSwitchBranch,
  collectionHealth,
  isCloneCollection,
  needsSetupWizard,
  requiresSetupAfterCreate,
  usesProjectGit,
} from "@/lib/api-collection-flow";
import { methodTone, slugify } from "@/lib/api-tab";
import { CHAT_OPEN_REQUEST_EVENT, requestChatOpen } from "@/lib/chat-drag";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ApiPanelProps } from "@/components/ApiPanel";

const ApiGitSetupDialog = lazy(() =>
  import("@/components/api/ApiGitSetupDialog").then((module) => ({
    default: module.ApiGitSetupDialog,
  }))
);
const ApiEnvironmentDialog = lazy(() =>
  import("@/components/api/ApiEnvironmentDialog").then((module) => ({
    default: module.ApiEnvironmentDialog,
  }))
);
const ApiImportDialog = lazy(() =>
  import("@/components/api/ApiImportDialog").then((module) => ({
    default: module.ApiImportDialog,
  }))
);
const ApiBranchesDialog = lazy(() =>
  import("@/components/api/ApiBranchesDialog").then((module) => ({
    default: module.ApiBranchesDialog,
  }))
);

const API_REQUEST_MIME = "application/x-rnd-api-request";

interface CollectionState {
  collection: ApiCollection;
  requests: ApiRequestRecord[];
  git?: ApiGitStatus;
  health: ApiCollectionHealth;
}

interface FolderNode {
  name: string;
  path: string;
  folders: FolderNode[];
  requests: ApiRequestRecord[];
}

function buildTree(requests: ApiRequestRecord[]): FolderNode {
  const root: FolderNode = { name: "", path: "", folders: [], requests: [] };
  for (const request of requests) {
    const parts = request.folder ? request.folder.split("/") : [];
    let node = root;
    let path = "";
    for (const part of parts) {
      path = path ? `${path}/${part}` : part;
      let child = node.folders.find((folder) => folder.path === path);
      if (!child) {
        child = { name: part, path, folders: [], requests: [] };
        node.folders.push(child);
      }
      node = child;
    }
    node.requests.push(request);
  }
  return root;
}

export function ApiPanel({ projectId, onOpenRequest }: ApiPanelProps) {
  const { t } = useI18n();
  const [collections, setCollections] = useState<CollectionState[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newStorage, setNewStorage] = useState<ApiStorage>("local");
  const [commitFor, setCommitFor] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("chore(api): update collection");
  const [setupFor, setSetupFor] = useState<string | null>(null);
  const [branchesFor, setBranchesFor] = useState<string | null>(null);
  const [envFor, setEnvFor] = useState<string | null>(null);
  const [importFor, setImportFor] = useState<string | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [requestDraft, setRequestDraft] = useState<{ collectionId: string; folder: string } | null>(
    null,
  );
  const [requestName, setRequestName] = useState("");

  const load = useCallback(async () => {
    if (!projectId) {
      setCollections([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await apiClientApi.listCollections(projectId);
      // Paralel: dulu satu-per-satu (N+1) sehingga panel terasa lambat.
      // `git-status` dilewati untuk collection git yang belum punya worktree.
      const next = await Promise.all(list.map(async (collection) => {
        const [requests, git] = await Promise.all([
          apiClientApi.listRequests(projectId, collection.id).catch(() => []),
          collection.storage === "git" && collection.worktreePath
            ? apiClientApi.gitStatus(projectId, collection.id).catch(() => undefined)
            : Promise.resolve(undefined),
        ]);
        const health = collectionHealth(collection, git);
        return {
          collection: {
            ...collection,
            branch: git?.branch || collection.branch,
            gitHealth: health === "local" ? undefined : health,
          },
          requests,
          git,
          health,
        } satisfies CollectionState;
      }));
      setCollections(next);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Drag request ke chat sidebar: buka chat saat dragstart (pola dokumen/tiket).
  useEffect(() => {
    const openChat = () => requestChatOpen();
    window.addEventListener("rnd:api-drag-start", openChat);
    return () => window.removeEventListener("rnd:api-drag-start", openChat);
  }, []);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return collections;
    return collections
      .map((state) => ({
        ...state,
        requests: state.requests.filter((request) =>
          `${request.name} ${request.slug} ${request.url}`.toLowerCase().includes(needle)
        ),
      }))
      .filter((state) =>
        state.requests.length > 0 ||
        state.collection.name.toLowerCase().includes(needle)
      );
  }, [collections, search]);

  const call = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      await load();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const createCollection = async () => {
    if (!projectId || !newName.trim()) return;
    setBusy("create");
    setError(null);
    try {
      const created = await apiClientApi.createCollection(projectId, {
        name: newName.trim(),
        storage: newStorage,
      });
      setCreating(false);
      setNewName("");
      setNewStorage("local");
      await load();
      // Mode git wajib lewat Setup wizard (keputusan #4): jangan tinggalkan
      // collection "git" tanpa worktree yang membingungkan.
      if (requiresSetupAfterCreate(created.storage)) setSetupFor(created.id);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const createRequest = async () => {
    if (!projectId || !requestDraft || !requestName.trim()) return;
    await call("request", async () => {
      const request = await apiClientApi.createRequest(projectId, requestDraft.collectionId, {
        name: requestName.trim(),
        folder: requestDraft.folder,
        method: "GET",
        url: "",
      });
      onOpenRequest(requestDraft.collectionId, request.slug, request.name);
    });
    setRequestDraft(null);
    setRequestName("");
  };

  const dragProps = (request: ApiRequestRecord, collection: ApiCollection) => ({
    draggable: true,
    onDragStart: (event: React.DragEvent) => {
      const payload = {
        kind: "api",
        collectionId: collection.id,
        slug: request.slug,
        name: request.name,
        method: request.method,
        url: request.url,
      };
      event.dataTransfer.setData(API_REQUEST_MIME, JSON.stringify(payload));
      event.dataTransfer.setData(
        "text/plain",
        `${request.method} ${request.url || request.name}`,
      );
      event.dataTransfer.effectAllowed = "copy";
      requestChatOpen();
    },
  });

  const renderNode = (node: FolderNode, collection: ApiCollection, depth: number) => (
    <div key={`${collection.id}:${node.path}:${depth}`} className="flex flex-col">
      {node.folders.map((folder) => {
        const key = `${collection.id}:${folder.path}`;
        const open = expanded[key] ?? true;
        return (
          <div key={key}>
            <button
              type="button"
              onClick={() => setExpanded((current) => ({ ...current, [key]: !open }))}
              className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-xs text-muted-foreground hover:bg-accent/60"
              style={{ paddingLeft: 8 + depth * 10 }}
            >
              {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              <span className="truncate">{folder.name}</span>
            </button>
            {open ? renderNode(folder, collection, depth + 1) : null}
          </div>
        );
      })}
      {node.requests.map((request) => (
        <div key={`${collection.id}:${request.slug}`} className="group flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onOpenRequest(collection.id, request.slug, request.name)}
            {...dragProps(request, collection)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs hover:bg-accent/60"
            style={{ paddingLeft: 8 + depth * 10 }}
            title={request.url || request.slug}
          >
            <span className={cn("w-10 shrink-0 font-mono text-[10px]", methodTone(request.method))}>
              {request.method}
            </span>
            <span className="truncate">{request.name}</span>
            {request.invalid
              ? (
                <Badge variant="destructive" className="px-1 py-0 text-[9px]">
                  invalid
                </Badge>
              )
              : null}
          </button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 opacity-0 transition-opacity group-hover:opacity-100"
            title={t("api.confirmDeleteRequest", { name: request.name })}
            onClick={() => {
              if (!projectId) {
                return;
              }
              if (!confirm(t("api.confirmDeleteRequest", { name: request.name }))) {
                return;
              }
              void call("delete-request", () =>
                apiClientApi.deleteRequest(projectId, collection.id, request.slug));
            }}
          >
            <Trash2 className="size-3" />
          </Button>
        </div>
      ))}
    </div>
  );

  if (!projectId) {
    return <p className="p-4 text-xs text-muted-foreground">{t("api.panel.emptyHint")}</p>;
  }

  return (
    <div className="flex min-h-0 w-full flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("api.panel.title")}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            title={t("api.panel.import")}
            onClick={() => setImportFor("new")}
          >
            <Upload className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            title={t("api.panel.newCollection")}
            onClick={() => setCreating((value) => !value)}
          >
            <Plus className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            title={t("api.panel.retry")}
            onClick={() => void load()}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="absolute top-1.5 left-2 size-3 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("api.panel.search")}
            className="h-7 pl-7 text-xs"
          />
        </div>
      </div>

      {creating
        ? (
          <div className="mx-3 mb-2 flex flex-col gap-1.5 rounded border border-border/60 p-2">
            <Input
              autoFocus
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder={t("api.panel.newCollection")}
              className="h-7 text-xs"
              onKeyDown={(event) => {
                if (event.key === "Enter") void createCollection();
                if (event.key === "Escape") setCreating(false);
              }}
            />
            <div className="flex items-center gap-1">
              {(["local", "git"] as ApiStorage[]).map((storage) => (
                <Button
                  key={storage}
                  size="sm"
                  variant={newStorage === storage ? "secondary" : "ghost"}
                  className="h-6 px-2 text-[10px]"
                  onClick={() => setNewStorage(storage)}
                >
                  {t(`api.storage.${storage}`)}
                </Button>
              ))}
              <Button
                size="sm"
                className="ml-auto h-6 px-2 text-[10px]"
                disabled={!newName.trim() || busy === "create"}
                onClick={() => void createCollection()}
              >
                {t("api.common.save")}
              </Button>
            </div>
            {newStorage === "git"
              ? (
                <p className="text-[10px] break-words text-muted-foreground">
                  {t("api.panel.setupFirst")}
                </p>
              )
              : null}
          </div>
        )
        : null}

      {error
        ? (
          <p className="mx-3 mb-2 rounded bg-destructive/10 px-2 py-1 text-[11px] break-words text-destructive">
            {error}
          </p>
        )
        : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        {loading && collections.length === 0
          ? (
            <div className="flex flex-col gap-2 p-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-5/6" />
            </div>
          )
          : filtered.length === 0
          ? (
            <div className="flex flex-col gap-1 p-3 text-[11px] text-muted-foreground">
              <p>{t("api.panel.empty")}</p>
              <p>{t("api.panel.emptyHint")}</p>
            </div>
          )
          : filtered.map(({ collection, requests, git, health }) => {
            const key = `collection:${collection.id}`;
            const open = expanded[key] ?? true;
            const tree = buildTree(requests);
            const editable = canEditRequests(health);
            const canEditHint = editable ? undefined : t("api.panel.setupFirst");
            const sharedGit = usesProjectGit(collection);
            const branchSwitchable = canSwitchBranch(collection, health);
            return (
              <div key={collection.id} className="mb-1">
                <div className="group flex items-center gap-1 px-1 py-1">
                  <button
                    type="button"
                    onClick={() => setExpanded((current) => ({ ...current, [key]: !open }))}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left"
                  >
                    {open
                      ? <ChevronDown className="size-3" />
                      : <ChevronRight className="size-3" />}
                    <Server className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate text-xs font-medium">{collection.name}</span>
                  </button>
                  <Badge variant="secondary" className="shrink-0 px-1 py-0 text-[9px]">
                    {t(`api.storage.${collection.storage}`)}
                  </Badge>
                  {sharedGit
                    ? (
                      <Badge
                        variant="outline"
                        className="shrink-0 px-1 py-0 text-[9px]"
                        title={t("api.panel.commitViaProject")}
                      >
                        {t("api.panel.gitProject")}
                      </Badge>
                    )
                    : null}
                  {isCloneCollection(collection)
                    ? (
                      <Badge
                        variant="outline"
                        className="shrink-0 px-1 py-0 text-[9px]"
                        title={collection.remoteUrl ?? t("api.panel.clone")}
                      >
                        {t("api.panel.clone")}
                      </Badge>
                    )
                    : null}
                </div>

                <div className="flex flex-wrap items-center gap-1 px-2 pb-1 pl-5">
                  {collection.storage === "git"
                    ? (
                      <>
                        <span className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground">
                          <GitBranch className="size-3 shrink-0" />
                          {branchSwitchable
                            ? (
                              <button
                                type="button"
                                className="min-w-0 truncate underline-offset-2 hover:underline"
                                title={t("api.panel.switchBranch")}
                                onClick={() => setBranchesFor(collection.id)}
                              >
                                {collection.branch ?? "—"}
                              </button>
                            )
                            : <span className="truncate">{collection.branch ?? "—"}</span>}
                          {git && git.dirtyCount > 0
                            ? ` · ${t("api.dirty", { count: String(git.dirtyCount) })}`
                            : ""}
                        </span>
                        {needsSetupWizard(collection, health)
                          ? (
                            <Badge variant="outline" className="px-1 py-0 text-[9px]">
                              {t("api.health.not_setup")}
                            </Badge>
                          )
                          : null}
                        {health === "missing"
                          ? (
                            <Badge variant="destructive" className="px-1 py-0 text-[9px]">
                              {t("api.health.missing")}
                            </Badge>
                          )
                          : null}
                        {health === "detached"
                          ? (
                            <Badge variant="outline" className="px-1 py-0 text-[9px]">
                              {t("api.health.detached")}
                            </Badge>
                          )
                          : null}
                        {needsSetupWizard(collection, health)
                          ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-5 px-2 text-[10px]"
                              title={t("api.panel.setupGit")}
                              onClick={() => setSetupFor(collection.id)}
                            >
                              <Wrench className="mr-1 size-3" />
                              {t("api.panel.setupGit")}
                            </Button>
                          )
                          : null}
                        {
                          /*
                          Scope `workspace` = git sama dengan project: Commit/Push
                          tidak ditampilkan karena dikerjakan panel Git project.
                        */
                        }
                        {canCommit(collection, health)
                          ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-5"
                              title={t("api.panel.commit")}
                              onClick={() => {
                                setCommitFor(collection.id);
                                setCommitMessage(`chore(api): update ${collection.name}`);
                              }}
                            >
                              <GitCommitHorizontal className="size-3" />
                            </Button>
                          )
                          : null}
                        {canPush(collection, health)
                          ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-5"
                              title={t("api.panel.push")}
                              disabled={busy === `push:${collection.id}`}
                              onClick={() => {
                                if (!projectId) return;
                                void call(`push:${collection.id}`, () =>
                                  apiClientApi.gitPush(projectId, collection.id));
                              }}
                            >
                              <CloudUpload className="size-3" />
                            </Button>
                          )
                          : null}
                        {canRepairWorktree(collection, health)
                          ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-5"
                              title={t("api.panel.repair")}
                              onClick={() => {
                                if (!projectId) return;
                                void call(`repair:${collection.id}`, () =>
                                  apiClientApi.gitRepair(projectId, collection.id));
                              }}
                            >
                              <Wrench className="size-3" />
                            </Button>
                          )
                          : null}
                      </>
                    )
                    : (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-5"
                        title={t("api.setup.migrateToGit")}
                        onClick={() => setSetupFor(collection.id)}
                      >
                        <GitBranch className="size-3" />
                      </Button>
                    )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-5"
                    title={editable ? t("api.panel.environment") : canEditHint}
                    disabled={!editable}
                    onClick={() => setEnvFor(collection.id)}
                  >
                    <SlidersHorizontal className="size-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-5"
                    title={editable ? t("api.panel.import") : canEditHint}
                    disabled={!editable}
                    onClick={() => setImportFor(collection.id)}
                  >
                    <Upload className="size-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-5"
                    title={editable ? t("api.panel.newRequest") : canEditHint}
                    disabled={!editable}
                    onClick={() => {
                      setRequestDraft({ collectionId: collection.id, folder: "" });
                      setRequestName("");
                    }}
                  >
                    <Plus className="size-3" />
                  </Button>
                  {collection.storage === "git"
                    ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-5"
                        title={t("api.panel.settings")}
                        onClick={() => setSetupFor(collection.id)}
                      >
                        <Settings2 className="size-3" />
                      </Button>
                    )
                    : null}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-5 text-destructive"
                    title={t("api.panel.delete")}
                    onClick={() => {
                      if (!projectId) return;
                      if (!confirm(t("api.confirmDelete", { name: collection.name }))) return;
                      void call(
                        `delete:${collection.id}`,
                        () => apiClientApi.deleteCollection(projectId, collection.id),
                      );
                    }}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>

                {requestDraft?.collectionId === collection.id
                  ? (
                    <div className="mx-2 mb-1 flex items-center gap-1 pl-4">
                      <Input
                        autoFocus
                        value={requestName}
                        onChange={(event) => setRequestName(event.target.value)}
                        placeholder={t("api.panel.newRequest")}
                        className="h-6 text-[11px]"
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void createRequest();
                          if (event.key === "Escape") setRequestDraft(null);
                        }}
                      />
                      <span className="max-w-24 truncate text-[10px] text-muted-foreground">
                        {slugify(requestName || "request")}
                      </span>
                    </div>
                  )
                  : null}

                {open ? renderNode(tree, collection, 1) : null}
                <Separator className="my-1 opacity-50" />
              </div>
            );
          })}
      </div>

      {setupFor
        ? (
          <Suspense fallback={null}>
            <ApiGitSetupDialog
              projectId={projectId}
              collectionId={setupFor}
              onClose={() => setSetupFor(null)}
              onDone={() => {
                setSetupFor(null);
                void load();
              }}
            />
          </Suspense>
        )
        : null}

      {branchesFor
        ? (
          <Suspense fallback={null}>
            <ApiBranchesDialog
              projectId={projectId}
              collectionId={branchesFor}
              onClose={() => setBranchesFor(null)}
              onSwitched={() => void load()}
            />
          </Suspense>
        )
        : null}

      {envFor
        ? (
          <Suspense fallback={null}>
            <ApiEnvironmentDialog
              projectId={projectId}
              collectionId={envFor}
              onClose={() => setEnvFor(null)}
              onSaved={() => void load()}
            />
          </Suspense>
        )
        : null}

      {importFor && importFor !== "new"
        ? (
          <Suspense fallback={null}>
            <ApiImportDialog
              projectId={projectId}
              collectionId={importFor}
              onClose={() => setImportFor(null)}
              onImported={() => void load()}
            />
          </Suspense>
        )
        : null}

      {importFor === "new"
        ? (
          <Suspense fallback={null}>
            <ApiImportDialog
              projectId={projectId}
              collectionId={null}
              onClose={() => setImportFor(null)}
              onImported={() => void load()}
            />
          </Suspense>
        )
        : null}

      {commitFor
        ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border border-border bg-background p-4">
              <p className="mb-2 text-sm font-semibold break-words">{t("api.commit.title")}</p>
              <Input
                autoFocus
                value={commitMessage}
                onChange={(event) => setCommitMessage(event.target.value)}
                placeholder={t("api.commit.message")}
                className="mb-3 h-8 text-xs"
              />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setCommitFor(null)}>
                  {t("api.common.cancel")}
                </Button>
                <Button
                  size="sm"
                  disabled={!commitMessage.trim() || busy === "commit"}
                  onClick={() => {
                    if (!projectId || !commitFor) return;
                    void call("commit", async () => {
                      await apiClientApi.gitCommit(projectId, commitFor, commitMessage.trim());
                      setCommitFor(null);
                    });
                  }}
                >
                  {t("api.commit.submit")}
                </Button>
              </div>
            </div>
          </div>
        )
        : null}
    </div>
  );
}
