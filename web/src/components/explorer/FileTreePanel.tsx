// FileTreePanel implementation — loaded lazily by @/components/FileTreePanel (PERF-9).
import type { DragEvent, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronsDownUp,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Crosshair,
  File,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Pencil,
  RefreshCw,
  Scissors,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { PanelHeader } from "@/components/PanelHeader";
import { Spinner } from "@/components/ui/spinner";
import { useI18n } from "@/lib/i18n";
import { api, type FileEntry, type GitStatus } from "@/lib/api";
import { useEventSubscription } from "@/lib/events-provider";
import { buildExplorerMarks, markForPath } from "@/lib/explorer-marks";
import { copyText } from "@/lib/clipboard";
import { WORKSPACE_PATH_MIME } from "@/lib/chat-drag";
import {
  ancestorDirsOf,
  applySelectionClick,
  EXPLORER_TREE_DRAG_MIME,
  flattenVisible,
  isDescendantPath,
  isValidDropTarget,
  parseTreeDrag,
  planMove,
  pruneNestedEntries,
  resolveRevealTarget,
  serializeTreeDrag,
  type ExplorerEntryLike,
} from "@/lib/explorer-selection";
import {
  loadedDirs,
  parseWorkspaceFsEvent,
  pickLoadedDirs,
  WORKSPACE_FS_DEBOUNCE_MS,
  WORKSPACE_FS_EVENT,
} from "@/lib/explorer-refresh";
import { isPreviewableHtml } from "@/lib/preview-url";
import { useDirtyPaths } from "@/hooks/useDirtyPaths";
import { cn } from "@/lib/utils";

export interface FileTreePanelProps {
  projectId: string | null;
  selectedPath: string | null;
  dirtyPaths?: ReadonlySet<string>;
  gitStatus?: GitStatus | null;
  onOpenFile: (path: string) => void;
  /** Buka file HTML langsung sebagai preview browser (PREVIEW-06). */
  onPreviewFile?: (path: string) => void;
  onWorkspaceChange?: () => void;
}

type CreateKind = "file" | "dir";

interface ClipboardEntry {
  mode: "cut" | "copy";
  items: { path: string; type: "file" | "dir" }[];
}

/** `dragover` tidak boleh membaca data; drop tetap butuh isi payload. */
function readDragData(dataTransfer: DataTransfer): string {
  try {
    return dataTransfer.getData(EXPLORER_TREE_DRAG_MIME) ?? "";
  } catch {
    return "";
  }
}

function parentOf(path: string | null | undefined): string {
  if (!path) return "";
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "" : normalized.slice(0, index);
}

function basenameOf(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index < 0 ? normalized : normalized.slice(index + 1);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable=true]"));
}

function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export function FileTreePanel({
  projectId,
  selectedPath,
  dirtyPaths,
  gitStatus = null,
  onOpenFile,
  onPreviewFile,
  onWorkspaceChange,
}: FileTreePanelProps) {
  const { t } = useI18n();
  const [rootEntries, setRootEntries] = useState<FileEntry[]>([]);
  const [children, setChildren] = useState<Record<string, FileEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [configured, setConfigured] = useState(true);
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const [focusType, setFocusType] = useState<"file" | "dir" | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [revealRequest, setRevealRequest] = useState<{ path: string; token: number } | null>(null);
  const selectionAnchorRef = useRef<string | null>(null);
  const dragSourcesRef = useRef<ExplorerEntryLike[]>([]);
  const [creating, setCreating] = useState<{ kind: CreateKind; parent: string } | null>(null);
  const [createName, setCreateName] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | undefined>();
  const [clipboard, setClipboard] = useState<ClipboardEntry | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [renaming, setRenaming] = useState<FileEntry | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | undefined>();
  const createInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const skipRenameBlurRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const loadedDirsRef = useRef<Set<string>>(new Set([""]));
  const pendingDirsRef = useRef<Set<string>>(new Set<string>());
  const autoRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteShortcutLabel = isApplePlatform() ? "⌘⌫" : "Ctrl+Backspace";

  const storedDirtyPaths = useDirtyPaths();
  const activeDirtyPaths = dirtyPaths ?? storedDirtyPaths;
  const marks = useMemo(
    () => buildExplorerMarks(activeDirtyPaths, gitStatus),
    [activeDirtyPaths, gitStatus],
  );

  /** Urutan baris terlihat — dasar rentang `Shift+klik` (VSX-7). */
  const visibleOrder = useMemo(
    () => flattenVisible(rootEntries, children, expanded).map((entry) => entry.path),
    [rootEntries, children, expanded],
  );

  /** Path yang sudah dikenal (root + folder yang pernah dimuat) — untuk reveal. */
  const knownPaths = useMemo(() => {
    const paths: string[] = [];
    for (const entry of rootEntries) paths.push(entry.path);
    for (const entries of Object.values(children)) {
      for (const entry of entries) paths.push(entry.path);
    }
    return paths;
  }, [children, rootEntries]);

  const createParent = useMemo(() => {
    if (focusType === "dir" && focusPath) return focusPath;
    if (focusType === "file" && focusPath) return parentOf(focusPath);
    if (selectedPath) return parentOf(selectedPath);
    return "";
  }, [focusPath, focusType, selectedPath]);

  const notifyChange = useCallback(() => {
    onWorkspaceChange?.();
  }, [onWorkspaceChange]);

  const fetchDir = useCallback(
    async (path: string): Promise<FileEntry[]> => {
      if (!projectId) return [];
      const res = await api.listFiles(projectId, path);
      setConfigured(res.configured);
      setError(res.truncated ? t("explorer.tree.truncated") : res.error);
      return res.entries;
    },
    [projectId, t],
  );

  const refreshDir = useCallback(
    async (path: string) => {
      const entries = await fetchDir(path);
      if (!path) setRootEntries(entries);
      else setChildren((prev) => ({ ...prev, [path]: entries }));
      return entries;
    },
    [fetchDir],
  );

  const refresh = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(undefined);
    setExpanded(new Set());
    setChildren({});
    setSelection([]);
    selectionAnchorRef.current = null;
    setDropTarget(null);
    setCreating(null);
    setCreateName("");
    setCreateError(undefined);
    setRenaming(null);
    setRenameName("");
    setRenameError(undefined);
    try {
      setRootEntries(await fetchDir(""));
    } catch (e) {
      setError((e as Error).message);
      setRootEntries([]);
    } finally {
      setLoading(false);
    }
  }, [projectId, fetchDir]);

  useEffect(() => {
    refresh().catch(console.error);
  }, [refresh]);

  useEffect(() => {
    loadedDirsRef.current = loadedDirs(children);
  }, [children]);

  const flushAutoRefresh = useCallback(async () => {
    autoRefreshTimerRef.current = null;
    const pending = [...pendingDirsRef.current];
    pendingDirsRef.current.clear();
    if (pending.length === 0) return;
    for (const dir of pickLoadedDirs(pending, loadedDirsRef.current)) {
      try {
        await refreshDir(dir);
      } catch {
        // Folder bisa saja sudah dihapus/di-rename: buang cache anaknya.
        if (!dir) continue;
        setChildren((prev) => {
          if (!(dir in prev)) return prev;
          const next = { ...prev };
          delete next[dir];
          return next;
        });
      }
    }
  }, [refreshDir]);

  useEventSubscription(WORKSPACE_FS_EVENT, (event) => {
    const change = parseWorkspaceFsEvent(event, projectId);
    if (!change) return;
    for (const dir of change.dirs) pendingDirsRef.current.add(dir);
    if (autoRefreshTimerRef.current !== null) return;
    autoRefreshTimerRef.current = setTimeout(() => {
      void flushAutoRefresh();
    }, WORKSPACE_FS_DEBOUNCE_MS);
  });

  useEffect(() => () => {
    if (autoRefreshTimerRef.current !== null) {
      clearTimeout(autoRefreshTimerRef.current);
      autoRefreshTimerRef.current = null;
    }
    pendingDirsRef.current.clear();
  }, []);

  useEffect(() => {
    if (!creating) return;
    const timer = requestAnimationFrame(() => createInputRef.current?.focus());
    return () => cancelAnimationFrame(timer);
  }, [creating]);

  useEffect(() => {
    if (!renaming) return;
    const timer = requestAnimationFrame(() => {
      const input = renameInputRef.current;
      if (!input) return;
      input.focus();
      const value = input.value;
      const dot = renaming.type === "file" ? value.lastIndexOf(".") : -1;
      if (dot > 0) input.setSelectionRange(0, dot);
      else input.select();
    });
    return () => cancelAnimationFrame(timer);
  }, [renaming]);

  const ensureExpanded = async (path: string) => {
    if (!path || expanded.has(path)) {
      if (path && !children[path]) {
        try {
          await refreshDir(path);
        } catch (e) {
          setError((e as Error).message);
        }
      }
      return;
    }
    setExpanded((prev) => new Set(prev).add(path));
    try {
      await refreshDir(path);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const startCreate = async (kind: CreateKind, parent = createParent) => {
    if (!projectId || !configured || createBusy || actionBusy || renameBusy) return;
    if (renaming) {
      setRenaming(null);
      setRenameName("");
      setRenameError(undefined);
    }
    if (parent) await ensureExpanded(parent);
    setCreating({ kind, parent });
    setCreateName(kind === "file" ? "untitled.txt" : "new-folder");
    setCreateError(undefined);
  };

  const cancelCreate = () => {
    if (createBusy) return;
    setCreating(null);
    setCreateName("");
    setCreateError(undefined);
  };

  const submitCreate = async () => {
    if (!projectId || !creating || createBusy) return;
    const name = createName.trim();
    if (!name) {
      setCreateError(t("explorer.tree.nameRequired"));
      return;
    }
    setCreateBusy(true);
    setCreateError(undefined);
    try {
      const result = await api.createPath(projectId, {
        type: creating.kind,
        parent: creating.parent,
        name,
      });
      await refreshDir(creating.parent);
      setCreating(null);
      setCreateName("");
      notifyChange();
      if (creating.kind === "file") {
        setFocusPath(result.path);
        setFocusType("file");
        onOpenFile(result.path);
      } else {
        setFocusPath(result.path);
        setFocusType("dir");
        await ensureExpanded(result.path);
      }
    } catch (e) {
      setCreateError((e as Error).message);
    } finally {
      setCreateBusy(false);
    }
  };

  const toggle = async (entry: FileEntry) => {
    setFocusPath(entry.path);
    setFocusType(entry.type);
    if (expanded.has(entry.path)) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(entry.path);
        return next;
      });
      return;
    }
    setExpanded((prev) => new Set(prev).add(entry.path));
    if (!children[entry.path]) {
      try {
        const entries = await fetchDir(entry.path);
        setChildren((prev) => ({ ...prev, [entry.path]: entries }));
      } catch (e) {
        setError((e as Error).message);
      }
    }
  };

  const refreshAfterTransfer = async (from: string, to: string) => {
    const parents = new Set([parentOf(from), parentOf(to), ""]);
    for (const parent of parents) {
      try {
        await refreshDir(parent);
      } catch {
        // ignore refresh of vanished parents
      }
    }
  };

  const pasteInto = async (parent: string) => {
    if (!projectId || !clipboard || actionBusy || renameBusy) return;
    setActionBusy(true);
    setError(undefined);
    try {
      if (parent) await ensureExpanded(parent);
      const mode = clipboard.mode;
      const items = pruneNestedEntries(clipboard.items);
      const pasted: string[] = [];
      let lastType: "file" | "dir" = items[items.length - 1]?.type ?? "file";
      for (const item of items) {
        const result = mode === "cut"
          ? await api.movePath(projectId, { from: item.path, parent })
          : await api.copyPath(projectId, { from: item.path, parent });
        pasted.push(result.path);
        lastType = item.type;
        await refreshAfterTransfer(item.path, result.path);
      }
      if (mode === "cut") setClipboard(null);
      const primary = pasted[pasted.length - 1] ?? null;
      setSelection(pasted);
      selectionAnchorRef.current = primary;
      setFocusPath(primary);
      setFocusType(lastType);
      notifyChange();
      if (mode === "copy" && items.length === 1 && items[0].type === "file" && primary) {
        onOpenFile(primary);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const findEntry = useCallback((path: string): FileEntry | null => {
    const walk = (entries: FileEntry[]): FileEntry | null => {
      for (const entry of entries) {
        if (entry.path === path) return entry;
        if (entry.type === "dir") {
          const nested = children[entry.path];
          if (nested) {
            const found = walk(nested);
            if (found) return found;
          }
        }
      }
      return null;
    };
    return walk(rootEntries);
  }, [children, rootEntries]);

  /** Sumber drag: seluruh seleksi bila entri yang diseret termasuk di dalamnya. */
  const dragSourcesFor = (entry: FileEntry): ExplorerEntryLike[] => {
    const paths = selection.includes(entry.path) ? selection : [entry.path];
    const items = pruneNestedEntries(
      paths
        .map((path) => findEntry(path) ?? (path === entry.path ? entry : null))
        .filter((item): item is FileEntry => Boolean(item))
        .map((item) => ({ path: item.path, type: item.type })),
    );
    return items.length > 0 ? items : [{ path: entry.path, type: entry.type }];
  };

  /** Target aksi menu kanan: seleksi (bila entri ikut terpilih) atau entri itu saja. */
  const menuTargetsFor = (entry: FileEntry): FileEntry[] => {
    if (!selection.includes(entry.path)) return [entry];
    const items = selection
      .map((path) => findEntry(path))
      .filter((item): item is FileEntry => Boolean(item));
    return items.length > 0 ? items : [entry];
  };

  /** Menu kanan → Copy relative path (banyak entri = satu path per baris). */
  const copyRelativePaths = async (targets: ExplorerEntryLike[]) => {
    await copyText(targets.map((item) => item.path).join("\n"));
  };

  /** Drag & drop pindah: satu `movePath` per sumber (guard ada di helper + backend). */
  const moveEntries = async (sources: ExplorerEntryLike[], targetDir: string) => {
    if (!projectId || actionBusy || createBusy || renameBusy) return;
    const steps = planMove(sources, targetDir);
    if (steps.length === 0) return;
    setActionBusy(true);
    setError(undefined);
    try {
      if (targetDir) await ensureExpanded(targetDir);
      const moved: string[] = [];
      for (const step of steps) {
        const result = await api.movePath(projectId, step);
        moved.push(result.path);
        remapPathPrefix(step.from, result.path);
        await refreshAfterTransfer(step.from, result.path);
      }
      const primary = moved[moved.length - 1] ?? null;
      setSelection(moved);
      selectionAnchorRef.current = primary;
      setFocusPath(primary);
      notifyChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  /** Collapse all: tutup semua folder tanpa membuang cache anaknya. */
  const collapseAll = () => {
    setExpanded(new Set());
    setDropTarget(null);
    if (creating) {
      setCreating(null);
      setCreateName("");
      setCreateError(undefined);
    }
  };

  /** Reveal active: expand folder induk file aktif di tab lalu scroll ke barisnya. */
  const revealActive = async () => {
    if (!projectId || !selectedPath) return;
    const target = resolveRevealTarget(selectedPath, knownPaths);
    if (!target) return;
    const loaded = new Set(Object.keys(children));
    for (const dir of ancestorDirsOf(target)) {
      setExpanded((prev) => (prev.has(dir) ? prev : new Set(prev).add(dir)));
      if (loaded.has(dir)) continue;
      try {
        const entries = await fetchDir(dir);
        loaded.add(dir);
        setChildren((prev) => ({ ...prev, [dir]: entries }));
      } catch {
        // folder induk belum/tidak bisa dimuat → biarkan pohon seperti adanya
      }
    }
    setFocusPath(target);
    setFocusType("file");
    setSelection([target]);
    selectionAnchorRef.current = target;
    setRevealRequest({ path: target, token: Date.now() });
  };

  useEffect(() => {
    if (!revealRequest) return;
    const root = panelRef.current;
    if (!root) return;
    const row = Array.from(root.querySelectorAll<HTMLElement>("[data-explorer-path]"))
      .find((element) => element.dataset.explorerPath === revealRequest.path);
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    setRevealRequest(null);
  }, [children, expanded, revealRequest]);

  const pasteLabel = () => {
    if (!clipboard) return t("explorer.tree.paste");
    if (clipboard.items.length === 1) {
      return t("explorer.tree.pasteWithName", { name: basenameOf(clipboard.items[0].path) });
    }
    return t("explorer.tree.pasteCount", { count: clipboard.items.length });
  };

  const deleteEntries = useCallback(async (entries: FileEntry[]) => {
    if (!projectId || actionBusy || renameBusy) return;
    const items = pruneNestedEntries(entries);
    if (items.length === 0) return;
    const label = items.length === 1
      ? (items[0].type === "dir"
        ? t("explorer.tree.folderLabel", { name: items[0].name })
        : items[0].name)
      : t("explorer.tree.deleteConfirmMany", { count: items.length });
    if (!globalThis.confirm(t("explorer.tree.deleteConfirm", { label }))) return;
    setActionBusy(true);
    setError(undefined);
    try {
      const parents = new Set<string>();
      for (const entry of items) {
        await api.deletePath(projectId, entry.path);
        parents.add(parentOf(entry.path));
      }
      const removed = (path: string) =>
        items.some((entry) =>
          path === entry.path || (entry.type === "dir" && isDescendantPath(path, entry.path))
        );
      setClipboard((prev) => {
        if (!prev) return prev;
        const remaining = prev.items.filter(
          (item) => !items.some((entry) => item.path === entry.path),
        );
        return remaining.length > 0 ? { ...prev, items: remaining } : null;
      });
      setSelection((prev) => prev.filter((path) => !removed(path)));
      if (focusPath && removed(focusPath)) {
        setFocusPath(null);
        setFocusType(null);
      }
      if (renaming && removed(renaming.path)) {
        setRenaming(null);
        setRenameName("");
        setRenameError(undefined);
      }
      setExpanded((prev) => {
        const next = new Set<string>();
        for (const path of prev) if (!removed(path)) next.add(path);
        return next;
      });
      setChildren((prev) => {
        const next: Record<string, FileEntry[]> = {};
        for (const [path, list] of Object.entries(prev)) {
          if (!removed(path)) next[path] = list;
        }
        return next;
      });
      for (const parent of parents) {
        try {
          await refreshDir(parent);
        } catch {
          // folder induk ikut terhapus (mis. yang dihapus adalah folder induknya)
        }
      }
      notifyChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  }, [
    actionBusy,
    focusPath,
    notifyChange,
    projectId,
    refreshDir,
    renameBusy,
    renaming,
    t,
  ]);

  const deleteFocusedEntry = useCallback(() => {
    if (actionBusy || createBusy || renameBusy || creating || renaming) return;
    const targets = selection
      .map((path) => findEntry(path))
      .filter((entry): entry is FileEntry => Boolean(entry));
    if (targets.length > 0) {
      void deleteEntries(targets);
      return;
    }
    const path = focusPath ?? selectedPath;
    if (!path) return;
    const entry = findEntry(path);
    if (entry) void deleteEntries([entry]);
  }, [
    actionBusy,
    createBusy,
    creating,
    deleteEntries,
    findEntry,
    focusPath,
    renameBusy,
    renaming,
    selectedPath,
    selection,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key !== "Backspace" && event.key !== "Delete" && event.key !== "Enter") return;
      if (isEditableTarget(event.target)) return;
      const panel = panelRef.current;
      if (!panel) return;
      const active = document.activeElement;
      if (active !== panel && !panel.contains(active)) return;
      event.preventDefault();
      event.stopPropagation();
      deleteFocusedEntry();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [deleteFocusedEntry]);

  const remapPathPrefix = (from: string, to: string) => {
    const rewrite = (path: string) => {
      if (path === from) return to;
      if (path.startsWith(`${from}/`)) return `${to}${path.slice(from.length)}`;
      return path;
    };
    const newName = basenameOf(to);
    setExpanded((prev) => {
      const next = new Set<string>();
      for (const path of prev) next.add(rewrite(path));
      return next;
    });
    setChildren((prev) => {
      const next: Record<string, FileEntry[]> = {};
      for (const [path, entries] of Object.entries(prev)) {
        next[rewrite(path)] = entries.map((entry) => ({
          ...entry,
          path: rewrite(entry.path),
          name: entry.path === from ? newName : entry.name,
        }));
      }
      return next;
    });
    setClipboard((prev) =>
      prev
        ? { ...prev, items: prev.items.map((item) => ({ ...item, path: rewrite(item.path) })) }
        : prev
    );
    setSelection((prev) => prev.map((path) => rewrite(path)));
    selectionAnchorRef.current = selectionAnchorRef.current
      ? rewrite(selectionAnchorRef.current)
      : null;
  };

  const startRename = (entry: FileEntry) => {
    if (!projectId || !configured || createBusy || actionBusy || renameBusy) return;
    setCreating(null);
    setCreateName("");
    setCreateError(undefined);
    setRenaming(entry);
    setRenameName(entry.name);
    setRenameError(undefined);
    setFocusPath(entry.path);
    setFocusType(entry.type);
  };

  const cancelRename = () => {
    if (renameBusy) return;
    skipRenameBlurRef.current = true;
    setRenaming(null);
    setRenameName("");
    setRenameError(undefined);
  };

  const submitRename = async () => {
    if (skipRenameBlurRef.current) {
      skipRenameBlurRef.current = false;
      return;
    }
    if (!projectId || !renaming || renameBusy) return;
    const name = renameName.trim();
    if (!name) {
      setRenameError(t("explorer.tree.nameRequired"));
      return;
    }
    if (name === renaming.name) {
      skipRenameBlurRef.current = true;
      setRenaming(null);
      setRenameName("");
      setRenameError(undefined);
      return;
    }
    setRenameBusy(true);
    setRenameError(undefined);
    setError(undefined);
    try {
      const from = renaming.path;
      const result = await api.movePath(projectId, { from, name });
      remapPathPrefix(from, result.path);
      await refreshAfterTransfer(from, result.path);
      setFocusPath(result.path);
      setFocusType(renaming.type);
      skipRenameBlurRef.current = true;
      setRenaming(null);
      setRenameName("");
      notifyChange();
    } catch (e) {
      setRenameError((e as Error).message);
    } finally {
      setRenameBusy(false);
    }
  };

  const renderCreateRow = (parent: string, depth: number): ReactNode => {
    if (!creating || creating.parent !== parent) return null;
    return (
      <div
        key={`create:${parent}:${creating.kind}`}
        style={{ paddingLeft: depth * 12 + 8 }}
        className="flex flex-col gap-1 py-1 pr-2"
      >
        <div className="flex items-center gap-1.5">
          <span className="size-3.5 shrink-0" />
          {creating.kind === "dir" ? (
            <Folder className="size-4 shrink-0 text-info" />
          ) : (
            <File className="size-4 shrink-0 text-muted-foreground" />
          )}
          <Input
            ref={createInputRef}
            value={createName}
            disabled={createBusy}
            className="h-7 text-xs"
            aria-label={creating.kind === "dir"
              ? t("explorer.tree.newFolderName")
              : t("explorer.tree.newFileName")}
            onChange={(event) => setCreateName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void submitCreate();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                cancelCreate();
              }
            }}
            onBlur={() => {
              if (!createBusy && !createName.trim()) cancelCreate();
            }}
          />
        </div>
        {createError ? <p className="pl-9 text-xs text-destructive">{createError}</p> : null}
      </div>
    );
  };

  const renderRenameRow = (entry: FileEntry, depth: number): ReactNode => {
    const isDir = entry.type === "dir";
    const isOpen = expanded.has(entry.path);
    return (
      <div
        key={`rename:${entry.path}`}
        style={{ paddingLeft: depth * 12 + 8 }}
        className="flex flex-col gap-1 py-1 pr-2"
      >
        <div className="flex items-center gap-1.5">
          {isDir ? (
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform",
                isOpen && "rotate-90",
              )}
            />
          ) : (
            <span className="size-3.5 shrink-0" />
          )}
          {isDir ? (
            isOpen ? (
              <FolderOpen className="size-4 shrink-0 text-info" />
            ) : (
              <Folder className="size-4 shrink-0 text-info" />
            )
          ) : (
            <File className="size-4 shrink-0 text-muted-foreground" />
          )}
          <Input
            ref={renameInputRef}
            value={renameName}
            disabled={renameBusy}
            className="h-7 text-xs"
            aria-label={t("explorer.tree.renameName")}
            onChange={(event) => setRenameName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void submitRename();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                cancelRename();
              }
            }}
            onBlur={() => {
              if (!renameBusy) void submitRename();
            }}
          />
        </div>
        {renameError ? <p className="pl-9 text-xs text-destructive">{renameError}</p> : null}
      </div>
    );
  };

  /**
   * Handler drop untuk satu baris: folder jadi target dirinya sendiri, file
   * jadi target folder induknya (mirip VS Code — menjatuhkan file ke file lain
   * memindahkannya ke folder yang sama).
   */
  const dropHandlersFor = (entry: FileEntry) => {
    const target = entry.type === "dir" ? entry.path : parentOf(entry.path);
    return {
      onDragOver: (event: DragEvent<HTMLButtonElement>) => {
        if (!Array.from(event.dataTransfer.types).includes(EXPLORER_TREE_DRAG_MIME)) return;
        event.stopPropagation();
        if (!isValidDropTarget(dragSourcesRef.current, target)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropTarget(target);
      },
      onDragLeave: () => setDropTarget((prev) => (prev === target ? null : prev)),
      onDrop: (event: DragEvent<HTMLButtonElement>) => {
        if (!Array.from(event.dataTransfer.types).includes(EXPLORER_TREE_DRAG_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        setDropTarget(null);
        const payload = parseTreeDrag(readDragData(event.dataTransfer));
        const sources = payload ?? dragSourcesRef.current;
        dragSourcesRef.current = [];
        void moveEntries(sources, target);
      },
    };
  };

  const entryTone = (entry: FileEntry) => {
    const mark = markForPath(marks, activeDirtyPaths, entry.path, entry.type === "dir");
    const isDir = entry.type === "dir";
    const git = isDir ? mark.childGit : mark.git;
    const dirty = isDir ? mark.childDirty : mark.dirty;
    const cutPending = clipboard?.mode === "cut" &&
      clipboard.items.some((item) => item.path === entry.path);
    return { mark, git, dirty, cutPending };
  };

  const renderEntryButton = (entry: FileEntry, depth: number) => {
    const isDir = entry.type === "dir";
    const isOpen = expanded.has(entry.path);
    const focused = focusPath === entry.path;
    const { git, dirty, cutPending } = entryTone(entry);
    const titleBits = [entry.name];
    if (dirty && !isDir) titleBits.push(t("explorer.tree.titleUnsaved"));
    if (git === "added") {
      titleBits.push(isDir ? t("explorer.tree.titleNewChildren") : t("explorer.tree.titleNewFile"));
    }
    if (git === "modified") {
      titleBits.push(
        isDir ? t("explorer.tree.titleModifiedChildren") : t("explorer.tree.titleModified"),
      );
    }
    const inSelection = selection.includes(entry.path);
    const dropActive = isDir && dropTarget === entry.path;
    return (
      <button
        type="button"
        data-explorer-path={entry.path}
        onClick={(event) => {
          const mods = { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey };
          if (mods.toggle || mods.range) {
            const result = applySelectionClick({
              selected: selection,
              anchor: selectionAnchorRef.current,
              path: entry.path,
              order: visibleOrder,
              modifiers: mods,
            });
            selectionAnchorRef.current = result.anchor;
            setSelection(result.selected);
            setFocusPath(result.primary);
            setFocusType(entry.type);
            return;
          }
          const result = applySelectionClick({
            selected: selection,
            path: entry.path,
            order: visibleOrder,
          });
          selectionAnchorRef.current = result.anchor;
          setSelection(result.selected);
          if (isDir) {
            void toggle(entry);
            return;
          }
          setFocusPath(entry.path);
          setFocusType("file");
          onOpenFile(entry.path);
        }}
        draggable
        onDragStart={(event) => {
          const sources = dragSourcesFor(entry);
          dragSourcesRef.current = sources;
          const dataTransfer = event.dataTransfer;
          dataTransfer.setData(EXPLORER_TREE_DRAG_MIME, serializeTreeDrag(sources));
          if (sources.length === 1 && sources[0].type === "file") {
            // Kompatibel dengan drop ke chat sidebar (satu file).
            dataTransfer.setData(WORKSPACE_PATH_MIME, sources[0].path);
            dataTransfer.setData("text/plain", sources[0].path);
          } else {
            dataTransfer.setData("text/plain", sources.map((source) => source.path).join("\n"));
          }
          dataTransfer.effectAllowed = "copyMove";
        }}
        onDragEnd={() => {
          dragSourcesRef.current = [];
          setDropTarget(null);
        }}
        {...dropHandlersFor(entry)}
        style={{ paddingLeft: depth * 12 + 8 }}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition-colors hover:bg-accent",
          (entry.path === selectedPath || focused || inSelection) && "bg-accent",
          dropActive && "bg-primary/10 ring-1 ring-primary ring-inset",
          cutPending && "opacity-50",
        )}
        title={titleBits.join(" — ")}
        aria-expanded={isDir ? isOpen : undefined}
        aria-level={depth + 1}
      >
        {isDir ? (
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              isOpen && "rotate-90",
            )}
          />
        ) : (
          <span className="size-3.5 shrink-0" />
        )}
        {isDir ? (
          isOpen ? (
            <FolderOpen
              className={cn(
                "size-4 shrink-0",
                git === "added" && "text-amber-600 dark:text-amber-400",
                git === "modified" && "text-sky-600 dark:text-sky-400",
                !git && dirty && "text-foreground",
                !git && !dirty && "text-info",
              )}
            />
          ) : (
            <Folder
              className={cn(
                "size-4 shrink-0",
                git === "added" && "text-amber-600 dark:text-amber-400",
                git === "modified" && "text-sky-600 dark:text-sky-400",
                !git && dirty && "text-foreground",
                !git && !dirty && "text-info",
              )}
            />
          )
        ) : (
          <File
            className={cn(
              "size-4 shrink-0",
              dirty && "text-foreground",
              !dirty && git === "added" && "text-amber-600 dark:text-amber-400",
              !dirty && git === "modified" && "text-sky-600 dark:text-sky-400",
              !dirty && !git && "text-muted-foreground",
            )}
          />
        )}
        <span
          className={cn(
            "truncate",
            (dirty || git) && "font-semibold",
            dirty && "text-foreground",
            !dirty && git === "added" && "text-amber-700 dark:text-amber-300",
            !dirty && git === "modified" && "text-sky-700 dark:text-sky-300",
          )}
        >
          {entry.name}
        </span>
        {dirty && !isDir ? (
          <>
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
            <span className="sr-only">{t("explorer.tree.unsavedMark")}</span>
          </>
        ) : null}
        {!dirty && git === "added" ? (
          <span className="shrink-0 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            U
          </span>
        ) : null}
        {!dirty && git === "modified" ? (
          <span className="shrink-0 text-[10px] font-medium text-sky-600 dark:text-sky-400">
            M
          </span>
        ) : null}
      </button>
    );
  };

  const renderEntryMenu = (entry: FileEntry, depth: number): ReactNode => {
    if (renaming?.path === entry.path) return renderRenameRow(entry, depth);
    const isDir = entry.type === "dir";
    const targets = menuTargetsFor(entry);
    const multiple = targets.length > 1;
    const pasteParent = isDir ? entry.path : parentOf(entry.path);
    const menuBusy = actionBusy || createBusy || renameBusy;
    return (
      <ContextMenu key={entry.path}>
        <ContextMenuTrigger asChild>{renderEntryButton(entry, depth)}</ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          <ContextMenuItem
            disabled={menuBusy}
            onSelect={() => {
              setFocusPath(entry.path);
              setFocusType(entry.type);
              void startCreate("file", isDir ? entry.path : parentOf(entry.path));
            }}
          >
            <FilePlus />
            {t("explorer.tree.newFile")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={menuBusy}
            onSelect={() => {
              setFocusPath(entry.path);
              setFocusType(entry.type);
              void startCreate("dir", isDir ? entry.path : parentOf(entry.path));
            }}
          >
            <FolderPlus />
            {t("explorer.tree.newFolder")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={menuBusy || multiple}
            onSelect={() => startRename(entry)}
          >
            <Pencil />
            {t("explorer.tree.rename")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={menuBusy}
            onSelect={() => {
              setClipboard({ mode: "cut", items: targets });
              setFocusPath(entry.path);
              setFocusType(entry.type);
            }}
          >
            <Scissors />
            {t("explorer.tree.cut")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={menuBusy}
            onSelect={() => {
              setClipboard({ mode: "copy", items: targets });
              setFocusPath(entry.path);
              setFocusType(entry.type);
            }}
          >
            <Copy />
            {t("explorer.tree.copy")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!clipboard || menuBusy}
            onSelect={() => void pasteInto(pasteParent)}
          >
            <ClipboardPaste />
            {pasteLabel()}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={menuBusy}
            onSelect={() => void copyRelativePaths(targets)}
          >
            <ClipboardCopy />
            {t("explorer.tree.copyPath")}
          </ContextMenuItem>
          {!isDir && isPreviewableHtml(entry.path) && onPreviewFile
            ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  disabled={menuBusy}
                  onSelect={() => {
                    setFocusPath(entry.path);
                    setFocusType("file");
                    onPreviewFile(entry.path);
                  }}
                >
                  <Globe />
                  {t("preview.openInBrowser")}
                </ContextMenuItem>
              </>
            )
            : null}
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            disabled={menuBusy}
            onSelect={() => void deleteEntries(targets)}
          >
            <Trash2 />
            {t("explorer.tree.delete")}
            <ContextMenuShortcut>{deleteShortcutLabel}</ContextMenuShortcut>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  const renderNodes = (entries: FileEntry[], depth: number, parent: string): ReactNode => (
    <>
      {renderCreateRow(parent, depth)}
      {entries.map((entry) => {
        const isDir = entry.type === "dir";
        const isOpen = expanded.has(entry.path);
        return (
          <div key={entry.path}>
            {renderEntryMenu(entry, depth)}
            {isDir && isOpen && children[entry.path]
              ? renderNodes(children[entry.path], depth + 1, entry.path)
              : isDir && isOpen
              ? renderCreateRow(entry.path, depth + 1)
              : null}
          </div>
        );
      })}
    </>
  );

  return (
    <div
      ref={panelRef}
      className="flex min-h-0 flex-1 flex-col outline-none"
      tabIndex={0}
      aria-label={t("explorer.tree.title")}
    >
      <div className="flex items-center justify-between pr-2">
        <PanelHeader title={t("explorer.tree.title")} count={rootEntries.length} />
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void startCreate("file")}
            disabled={!projectId || !configured || loading || createBusy || actionBusy || renameBusy}
            aria-label={t("explorer.tree.createFile")}
            title={t("explorer.tree.createFile")}
          >
            <FilePlus />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void startCreate("dir")}
            disabled={!projectId || !configured || loading || createBusy || actionBusy || renameBusy}
            aria-label={t("explorer.tree.createFolder")}
            title={t("explorer.tree.createFolder")}
          >
            <FolderPlus />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void revealActive()}
            disabled={!projectId || !selectedPath || loading}
            aria-label={t("explorer.tree.revealActive")}
            title={t("explorer.tree.revealActive")}
          >
            <Crosshair />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={collapseAll}
            disabled={expanded.size === 0}
            aria-label={t("explorer.tree.collapseAll")}
            title={t("explorer.tree.collapseAll")}
          >
            <ChevronsDownUp />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={refresh}
            disabled={!projectId || loading}
            aria-label={t("explorer.tree.refresh")}
          >
            <RefreshCw />
          </Button>
        </div>
      </div>
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2 text-xs",
          dropTarget === "" && "bg-primary/5",
        )}
        onDragOver={(event) => {
          if (!Array.from(event.dataTransfer.types).includes(EXPLORER_TREE_DRAG_MIME)) return;
          if (!isValidDropTarget(dragSourcesRef.current, "")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropTarget("");
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDropTarget((prev) => (prev === "" ? null : prev));
        }}
        onDrop={(event) => {
          if (!Array.from(event.dataTransfer.types).includes(EXPLORER_TREE_DRAG_MIME)) return;
          event.preventDefault();
          setDropTarget(null);
          const payload = parseTreeDrag(readDragData(event.dataTransfer));
          const sources = payload ?? dragSourcesRef.current;
          dragSourcesRef.current = [];
          void moveEntries(sources, "");
        }}
      >
        {!configured && (
          <p className="px-2 py-4 text-xs text-muted-foreground">
            {t("explorer.tree.workspaceNotSet")}
          </p>
        )}
        {configured && error && <p className="px-2 py-2 text-xs text-destructive">{error}</p>}
        {configured && loading && (
          <div className="flex items-center gap-2 px-2 py-4 text-xs text-muted-foreground">
            <Spinner />
            {t("explorer.tree.loading")}
          </div>
        )}
        {renderNodes(rootEntries, 0, "")}
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div className="min-h-16 flex-1 px-2 py-3 text-xs text-muted-foreground">
              {configured && !loading && rootEntries.length === 0 && !creating
                ? t("explorer.tree.empty")
                : null}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-48">
            <ContextMenuItem
              disabled={!configured || actionBusy || createBusy || renameBusy}
              onSelect={() => void startCreate("file", "")}
            >
              <FilePlus />
              {t("explorer.tree.newFile")}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!configured || actionBusy || createBusy || renameBusy}
              onSelect={() => void startCreate("dir", "")}
            >
              <FolderPlus />
              {t("explorer.tree.newFolder")}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!clipboard || !configured || actionBusy || renameBusy}
              onSelect={() => void pasteInto("")}
            >
              <ClipboardPaste />
              {t("explorer.tree.pasteIntoRoot")}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={!selectedPath || loading}
              onSelect={() => void revealActive()}
            >
              <Crosshair />
              {t("explorer.tree.revealActive")}
            </ContextMenuItem>
            <ContextMenuItem disabled={expanded.size === 0} onSelect={collapseAll}>
              <ChevronsDownUp />
              {t("explorer.tree.collapseAll")}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        {clipboard ? (
          <p className="px-2 pt-1 text-[10px] text-muted-foreground">
            {clipboard.items.length === 1
              ? t("explorer.tree.clipboardInfo", {
                mode: clipboard.mode,
                name: basenameOf(clipboard.items[0].path),
              })
              : t("explorer.tree.clipboardInfoMany", {
                mode: clipboard.mode,
                count: clipboard.items.length,
              })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
