import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SetStateAction } from "react";
import type { Menu } from "@/components/ActivityBar";
import { api } from "@/lib/api";
import {
  collectDirtyPaths,
  publishDirtyPaths,
  resolveDirtyFlag,
} from "@/lib/dirty-paths";
import {
  parseWorkspaceFsEvent,
  WORKSPACE_FS_DEBOUNCE_MS,
  WORKSPACE_FS_EVENT,
} from "@/lib/explorer-refresh";
import { useEventSubscription } from "@/lib/events-provider";
import { decideFileDiskAction, isChangedFile } from "@/lib/file-reload";
import { subscribeOpenProblem } from "@/lib/problems";
import {
  activeIdOf,
  addTab,
  createEditorGroups,
  type EditorGroups,
  focusGroup as focusGroupIn,
  groupOf,
  isSplitOpen,
  moveTab as moveTabInGroups,
  otherGroup,
  PRIMARY,
  removeTab,
  setActive,
  subscribeTabGroupMoves,
  syncTabs,
  type TabGroupId,
} from "@/lib/tab-groups";
import { subscribeTabMenuActions } from "@/lib/tab-menu";
import { subscribeTabReorders } from "@/lib/tab-order";
import type { EditorTab, TabKind } from "@/lib/tab-types";

export const PANEL_FOR_KIND: Record<TabKind, Menu> = {
  workspace: "workspace",
  ticket: "ticket",
  git: "git",
  settings: "settings",
  global: "global",
  review: "files",
  document: "document",
  file: "files",
  // PREVIEW-09: tab preview milik Explorer (sumber file-nya dari sana).
  preview: "files",
  workflow: "workflow",
  "workflow-docs": "workflow",
  cron: "cron",
  "cron-docs": "cron",
  api: "api",
  // NEXT-14: tab Test Explorer (deteksi runner + hasil per file).
  tests: "tests",
};

/**
 * Kontrak yang dipakai `TabWorkspace` (split view ala VS Code).
 *
 * Dikumpulkan dalam satu objek supaya shell (`App.tsx`, yang tidak bisa ditulis
 * ulang utuh lewat tool) hanya perlu meneruskan **satu** prop lewat patch
 * ber-anchor — lihat `scripts/apply-tab-split.ts`.
 */
export interface TabWorkspaceModel {
  tabs: EditorTab[];
  groups: EditorGroups;
  /** Grup kanan berisi ≥ 1 tab. */
  splitOpen: boolean;
  /** Aktifkan tab (grupnya ikut difokuskan). */
  select: (id: string) => void;
  close: (id: string) => void;
  focusGroup: (groupId: TabGroupId) => void;
  /** Pindahkan tab ke grup lain (drag antar pane / context menu). */
  moveToGroup: (id: string, groupId: TabGroupId) => void;
  /** Split/toggle: pindahkan tab aktif ke pane kanan, atau gabung kembali. */
  split: () => void;
  /** Gabungkan pane kanan ke kiri (tanpa menutup tab). */
  mergeSplit: () => void;
}

interface TabState {
  tabs: EditorTab[];
  groups: EditorGroups;
}

/**
 * State tab: satu-satunya pemilik daftar tab **dan** pembagiannya ke editor
 * group (`primary`/`secondary`).
 *
 * Semua aksi (context menu, drag & drop, keyboard, tombol pane) masuk ke sini
 * lewat event bus (`rnd:tab-menu`, `rnd:tab-order`, `rnd:tab-group`) supaya
 * komponen tab tetap presentasional. `tabs` dan `groups` disimpan dalam satu
 * `useState` agar perubahan keduanya atomik (tidak ada render antara).
 */
export function useEditorTabs(
  setMenu: (menu: Menu) => void,
  currentId: string | null,
) {
  const [state, setState] = useState<TabState>(() => ({
    tabs: [],
    groups: createEditorGroups(),
  }));

  const tabs = state.tabs;
  const groups = state.groups;
  /** Tab aktif = tab aktif grup yang sedang fokus (konsep "active editor" VS Code). */
  const activeTabId = activeIdOf(groups, groups.focused);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  /** Isi terakhir yang diketahui berasal dari disk, per tab id. */
  const diskContentRef = useRef(new Map<string, string>());

  /** Pengganti `useState<EditorTab[]>` untuk shell: grup ikut disinkronkan. */
  const setTabs = useCallback((next: SetStateAction<EditorTab[]>) => {
    setState((current) => {
      const value = typeof next === "function"
        ? (next as (previous: EditorTab[]) => EditorTab[])(current.tabs)
        : next;
      if (value === current.tabs) return current;
      const ids = value.map((tab) => tab.id);
      return {
        tabs: value,
        groups: syncTabs(current.groups, ids, current.groups.focused),
      };
    });
  }, []);

  /**
   * Pengganti `setActiveTabId`: mengaktifkan tab di grup pemiliknya (grup itu
   * ikut difokuskan) dan mendukung bentuk updater seperti setter React.
   */
  const setActiveTabId = useCallback((next: SetStateAction<string | null>) => {
    setState((current) => {
      const focused = current.groups.focused;
      const currentActive = activeIdOf(current.groups, focused);
      const id = typeof next === "function"
        ? (next as (previous: string | null) => string | null)(currentActive)
        : next;
      if (id === currentActive) return current;
      if (!id) {
        const group = current.groups[focused];
        if (group.activeId === null) return current;
        const cleared: EditorGroups = focused === PRIMARY
          ? { ...current.groups, primary: { ...group, activeId: null } }
          : { ...current.groups, secondary: { ...group, activeId: null } };
        return { ...current, groups: cleared };
      }
      const owner = groupOf(current.groups, id);
      if (!owner) return current;
      const nextGroups = setActive(current.groups, owner, id);
      return nextGroups === current.groups
        ? current
        : { ...current, groups: nextGroups };
    });
  }, []);

  // Explorer menebalkan file yang belum disimpan; ringkasannya dipublikasikan ke store
  // supaya panel file tidak perlu menerima prop dari `App.tsx`.
  useEffect(() => {
    publishDirtyPaths(collectDirtyPaths(tabs));
  }, [tabs]);

  const focusTab = useCallback(
    (tab: EditorTab, keepMenu = false) => {
      setState((current) => {
        const exists = current.tabs.some((item) => item.id === tab.id);
        const nextTabs = exists
          ? current.tabs.map((item) =>
            item.id === tab.id ? { ...item, title: tab.title } : item
          )
          : [...current.tabs, tab];
        const target = groupOf(current.groups, tab.id) ??
          current.groups.focused;
        return {
          tabs: nextTabs,
          groups: addTab(current.groups, target, tab.id),
        };
      });
      if (!keepMenu) setMenu(PANEL_FOR_KIND[tab.kind]);
    },
    [setMenu],
  );

  const patchTab = useCallback((id: string, patch: Partial<EditorTab>) => {
    const diskContent = diskContentRef.current;
    const { dirty, baseline } = resolveDirtyFlag(patch, diskContent.get(id));
    if (baseline !== undefined) diskContent.set(id, baseline);

    const changes: Partial<EditorTab> = dirty === undefined
      ? patch
      : { ...patch, dirty };
    // VSX-3: isi yang kembali sinkron dengan disk (`dirty` -> false) juga
    // menyelesaikan konflik "file berubah di disk".
    const applied: Partial<EditorTab> = changes.dirty === false &&
        changes.conflict === undefined
      ? { ...changes, conflict: false }
      : changes;
    setState((current) => ({
      ...current,
      tabs: current.tabs.map((
        tab,
      ) => (tab.id === id ? { ...tab, ...applied } : tab)),
    }));
  }, []);

  /**
   * VSX-3 (LOCAL-E5D7FC): auto-reload tab file saat file berubah di disk
   * (terminal, `git checkout`, chat `write_file`, editor lain).
   *
   * `paths` dari event `workspace.fs` digabung dulu (debounce + coalesce) baru
   * di-fetch satu kali per tab. Tab bersih -> isi model diganti isi baru dari
   * disk; tab dirty -> hanya ditandai `conflict` (banner di `FileTab`) dan isi
   * edit user tidak pernah disentuh. Keputusan ada di helper murni
   * `lib/file-reload` supaya bisa diuji tanpa Monaco.
   */
  const pendingChangedPathsRef = useRef(new Set<string>());
  const diskSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncTabsWithDisk = useCallback(async () => {
    diskSyncTimerRef.current = null;
    const changed = [...pendingChangedPathsRef.current];
    pendingChangedPathsRef.current.clear();
    const projectId = currentId;
    if (changed.length === 0 || !projectId) return;

    for (const tab of tabsRef.current) {
      if (tab.kind !== "file" || tab.loading || tab.binary || tab.error) {
        continue;
      }
      const path = tab.ref ?? tab.title;
      if (!isChangedFile(path, changed)) continue;
      const base = { tabPath: path, changedPaths: changed };
      let nextContent: string;
      try {
        const res = await api.readFile(projectId, path);
        if (res.binary) continue;
        nextContent = res.content;
      } catch {
        continue; // file bisa saja sudah dihapus / dipindah
      }
      // Baca ulang tab: dirty/isi bisa berubah selama fetch berlangsung.
      const live = tabsRef.current.find((item) => item.id === tab.id);
      if (!live) continue;
      const action = decideFileDiskAction({
        ...base,
        dirty: live.dirty,
        currentContent: live.content ?? "",
        nextContent,
      });
      if (action === "reload") patchTab(live.id, { content: nextContent });
      else if (action === "conflict" && !live.conflict) {
        patchTab(live.id, { conflict: true });
      }
    }
  }, [currentId, patchTab]);

  useEventSubscription(WORKSPACE_FS_EVENT, (event) => {
    const change = parseWorkspaceFsEvent(event, currentId);
    if (!change || change.paths.length === 0) return;
    for (const path of change.paths) pendingChangedPathsRef.current.add(path);
    if (diskSyncTimerRef.current !== null) return;
    diskSyncTimerRef.current = setTimeout(() => {
      void syncTabsWithDisk();
    }, WORKSPACE_FS_DEBOUNCE_MS);
  });

  useEffect(
    () => () => {
      if (diskSyncTimerRef.current !== null) {
        clearTimeout(diskSyncTimerRef.current);
        diskSyncTimerRef.current = null;
      }
      pendingChangedPathsRef.current.clear();
    },
    [],
  );

  const closeTab = useCallback((id: string) => {
    if (!tabsRef.current.some((tab) => tab.id === id)) return;
    diskContentRef.current.delete(id);
    setState((current) => ({
      tabs: current.tabs.filter((tab) => tab.id !== id),
      groups: removeTab(current.groups, id),
    }));
  }, []);

  /**
   * VSX-2 (LOCAL-7A4B5E): buka file di baris terkait dari panel Problems.
   *
   * Panel tidak memegang `openFile` milik shell (`App.tsx` > 50.000 karakter,
   * jadi tidak bisa ditulis ulang lewat tool — lihat `scripts/apply-*.ts`).
   * Permintaannya masuk lewat `lib/problems.subscribeOpenProblem`, dan
   * handler-nya tinggal di sini karena hook ini pemilik state tab: `focusTab`
   * + `patchTab` + `line` (mekanisme yang sama dengan Find). `keepMenu = true`
   * supaya panel Problems tetap terbuka saat file dibuka.
   */
  const openFileAtLine = useCallback(
    async (path: string, line?: number) => {
      if (!currentId) return;
      const id = `file:${currentId}:${path}`;
      const existing = tabsRef.current.find((tab) => tab.id === id);
      if (existing && !existing.error) {
        if (line) patchTab(id, { line });
        setActiveTabId(id);
        return;
      }
      if (existing) {
        patchTab(id, { loading: true, error: undefined, line });
        setActiveTabId(id);
      } else {
        focusTab({
          id,
          kind: "file",
          title: path,
          ref: path,
          loading: true,
          line,
          preview: false,
        }, true);
      }
      try {
        const res = await api.readFile(currentId, path);
        patchTab(id, {
          content: res.content,
          binary: res.binary,
          size: res.size,
          loading: false,
          line,
        });
      } catch (error) {
        patchTab(id, { loading: false, error: (error as Error).message });
      }
    },
    [currentId, focusTab, patchTab, setActiveTabId],
  );

  useEffect(
    () =>
      subscribeOpenProblem(({ path, line }) => {
        void openFileAtLine(path, line);
      }),
    [openFileAtLine],
  );

  /** Tutup semua tab yang cocok; aktif berpindah ke tetangga terdekat. */
  const closeTabsWhere = useCallback(
    (predicate: (tab: EditorTab, index: number) => boolean) => {
      const current = tabsRef.current;
      const removed = new Set(
        current.filter((tab, index) => predicate(tab, index)).map((tab) =>
          tab.id
        ),
      );
      if (removed.size === 0) return;
      for (const id of removed) diskContentRef.current.delete(id);
      setState((previous) => {
        let nextGroups = previous.groups;
        for (const id of removed) nextGroups = removeTab(nextGroups, id);
        return {
          tabs: previous.tabs.filter((tab) => !removed.has(tab.id)),
          groups: nextGroups,
        };
      });
    },
    [],
  );

  const closeOtherTabs = useCallback(
    (id: string) => {
      closeTabsWhere((tab) => tab.id !== id);
    },
    [closeTabsWhere],
  );

  /** Urutan acuan = urutan strip **grup tempat tab itu berada**. */
  const idsInGroupOf = useCallback((id: string): string[] => {
    const owner = groupOf(groupsRef.current, id);
    return owner
      ? groupsRef.current[owner].ids
      : tabsRef.current.map((tab) => tab.id);
  }, []);

  const closeTabsAfter = useCallback(
    (id: string) => {
      const ids = idsInGroupOf(id);
      const index = ids.indexOf(id);
      if (index === -1) return;
      const removed = new Set(ids.slice(index + 1));
      closeTabsWhere((tab) => removed.has(tab.id));
    },
    [closeTabsWhere, idsInGroupOf],
  );

  const closeTabsBefore = useCallback(
    (id: string) => {
      const ids = idsInGroupOf(id);
      const index = ids.indexOf(id);
      if (index === -1) return;
      const removed = new Set(ids.slice(0, index));
      closeTabsWhere((tab) => removed.has(tab.id));
    },
    [closeTabsWhere, idsInGroupOf],
  );

  const closeAllTabs = useCallback(() => {
    closeTabsWhere(() => true);
  }, [closeTabsWhere]);

  /** Geser urutan tab satu langkah di dalam grupnya (`Alt+←/→`, context menu). */
  const moveTab = useCallback((id: string, offset: number) => {
    setState((current) => {
      const owner = groupOf(current.groups, id);
      if (!owner) return current;
      const ids = current.groups[owner].ids;
      const targetId = ids[ids.indexOf(id) + offset];
      if (!targetId) return current;
      const nextGroups = moveTabInGroups(
        current.groups,
        id,
        owner,
        targetId,
        offset > 0 ? "after" : "before",
      );
      return nextGroups === current.groups
        ? current
        : { ...current, groups: nextGroups };
    });
  }, []);

  const moveToGroup = useCallback((id: string, groupId: TabGroupId) => {
    setState((current) => {
      const nextGroups = moveTabInGroups(current.groups, id, groupId);
      return nextGroups === current.groups
        ? current
        : { ...current, groups: nextGroups };
    });
  }, []);

  /** Context menu "pindah ke pane lain": tab pindah grup, pane tujuan fokus. */
  const openInSplit = useCallback((id: string) => {
    setState((current) => {
      const owner = groupOf(current.groups, id);
      if (!owner) return current;
      const nextGroups = moveTabInGroups(current.groups, id, otherGroup(owner));
      return nextGroups === current.groups
        ? current
        : { ...current, groups: nextGroups };
    });
  }, []);

  /** Gabungkan pane kanan ke kiri; tidak ada tab yang ditutup. */
  const mergeSplit = useCallback(() => {
    setState((current) => {
      if (!isSplitOpen(current.groups)) return current;
      let nextGroups = current.groups;
      for (const id of [...current.groups.secondary.ids]) {
        nextGroups = moveTabInGroups(nextGroups, id, PRIMARY);
      }
      return { ...current, groups: { ...nextGroups, focused: PRIMARY } };
    });
  }, []);

  /** `Cmd/Ctrl+\`: pindahkan tab aktif ke pane kanan, atau gabung kembali. */
  const split = useCallback(() => {
    setState((current) => {
      const { groups: currentGroups } = current;
      if (isSplitOpen(currentGroups)) {
        let nextGroups = currentGroups;
        for (const id of [...currentGroups.secondary.ids]) {
          nextGroups = moveTabInGroups(nextGroups, id, PRIMARY);
        }
        return { ...current, groups: { ...nextGroups, focused: PRIMARY } };
      }
      const active = activeIdOf(currentGroups, currentGroups.focused);
      if (!active) return current;
      const nextGroups = moveTabInGroups(
        currentGroups,
        active,
        otherGroup(currentGroups.focused),
      );
      return nextGroups === currentGroups
        ? current
        : { ...current, groups: nextGroups };
    });
  }, []);

  const focusGroup = useCallback((groupId: TabGroupId) => {
    setState((current) => {
      const nextGroups = focusGroupIn(current.groups, groupId);
      return nextGroups === current.groups
        ? current
        : { ...current, groups: nextGroups };
    });
  }, []);

  const select = useCallback(
    (id: string) => {
      setState((current) => {
        const owner = groupOf(current.groups, id);
        if (!owner) return current;
        const nextGroups = setActive(current.groups, owner, id);
        return nextGroups === current.groups
          ? current
          : { ...current, groups: nextGroups };
      });
      const tab = tabsRef.current.find((item) => item.id === id);
      if (tab) setMenu(PANEL_FOR_KIND[tab.kind]);
    },
    [setMenu],
  );

  // Klik kanan / `Alt+←→` pada tab hanya mengirim permintaan; state tab tetap di sini.
  useEffect(
    () =>
      subscribeTabMenuActions(({ action, id }) => {
        if (action === "close-all") closeAllTabs();
        else if (action === "close-split") mergeSplit();
        else if (!id) return;
        else if (action === "close-others") closeOtherTabs(id);
        else if (action === "close-after") closeTabsAfter(id);
        else if (action === "close-before") closeTabsBefore(id);
        else if (action === "move-left") moveTab(id, -1);
        else if (action === "move-right") moveTab(id, 1);
        else if (action === "split") openInSplit(id);
      }),
    [
      closeAllTabs,
      closeOtherTabs,
      closeTabsAfter,
      closeTabsBefore,
      mergeSplit,
      moveTab,
      openInSplit,
    ],
  );

  // Drag & drop di dalam satu strip: `TabStrip` mengirim `rnd:tab-order`.
  useEffect(
    () =>
      subscribeTabReorders(({ id, targetId, edge }) => {
        setState((current) => {
          const owner = groupOf(current.groups, id);
          if (!owner) return current;
          const nextGroups = moveTabInGroups(
            current.groups,
            id,
            owner,
            targetId,
            edge,
          );
          return nextGroups === current.groups
            ? current
            : { ...current, groups: nextGroups };
        });
      }),
    [],
  );

  // Drag & drop antar pane: strip tujuan mengirim `rnd:tab-group`.
  useEffect(
    () =>
      subscribeTabGroupMoves(({ id, toGroup, targetId, edge }) => {
        setState((current) => {
          const nextGroups = moveTabInGroups(
            current.groups,
            id,
            toGroup,
            targetId,
            edge,
          );
          return nextGroups === current.groups
            ? current
            : { ...current, groups: nextGroups };
        });
      }),
    [],
  );

  const openSingleton = useCallback(
    (kind: TabKind, title: string) => {
      if (kind === "global") {
        focusTab({ id: "global", kind, title });
        return;
      }
      if (!currentId) return;
      focusTab({ id: `${kind}:${currentId}`, kind, title });
    },
    [currentId, focusTab],
  );

  const tabWorkspace = useMemo<TabWorkspaceModel>(
    () => ({
      tabs,
      groups,
      splitOpen: isSplitOpen(groups),
      select,
      close: closeTab,
      focusGroup,
      moveToGroup,
      split,
      mergeSplit,
    }),
    [
      tabs,
      groups,
      select,
      closeTab,
      focusGroup,
      moveToGroup,
      split,
      mergeSplit,
    ],
  );

  return {
    tabs,
    setTabs,
    tabsRef,
    activeTabId,
    setActiveTabId,
    focusTab,
    patchTab,
    closeTab,
    closeOtherTabs,
    closeTabsAfter,
    closeTabsBefore,
    closeAllTabs,
    openSingleton,
    moveTab,
    /** Split view ala VS Code: dua editor group dengan strip masing-masing. */
    groups,
    splitOpen: isSplitOpen(groups),
    tabWorkspace,
    openInSplit,
    mergeSplit,
    split,
    focusGroup,
  };
}
