/**
 * **Editor group** — model split view ala VS Code.
 *
 * Sebelumnya split view berarti "pin satu tab di pane kanan": satu tab tinggal
 * di strip yang sama, pane kanan hanya menampilkannya. Model itu punya dua
 * keterbatasan yang terasa dibanding VS Code: pane kanan tidak bisa punya strip
 * sendiri (pindah tab di kanan = mengubah pane kiri) dan tab aktif tidak boleh
 * dipindah ke kanan.
 *
 * Sekarang tab **dimiliki** salah satu dari dua grup:
 *
 * ```
 * ┌──────────────────────────────┬─┬──────────────────────────────┐
 * │ strip grup 1                 │⫼│ strip grup 2                 │
 * │ konten tab aktif grup 1      │ │ konten tab aktif grup 2      │
 * └──────────────────────────────┴─┴──────────────────────────────┘
 * ```
 *
 * Sebuah tab hanya boleh berada di satu grup (tidak ada Monaco ganda untuk file
 * yang sama). "Split" berarti memindahkan tab aktif ke grup kanan; "merge"
 * mengembalikan semuanya ke grup kiri.
 *
 * Semua fungsi di sini **murni** dan mengembalikan referensi yang sama bila
 * tidak ada yang berubah, supaya pemanggil (`useEditorTabs`) bisa melewati
 * render. Modul ini tidak menyentuh React.
 */

import type { TabDropEdge } from "@/lib/tab-order";
import type { EditorTab } from "@/lib/tab-types";

export type TabGroupId = "primary" | "secondary";

export const PRIMARY: TabGroupId = "primary";
export const SECONDARY: TabGroupId = "secondary";

/** Urutan tampil grup (kiri → kanan). */
export const GROUP_IDS: readonly TabGroupId[] = [PRIMARY, SECONDARY];

export interface EditorGroup {
  /** Id tab di grup ini, sesuai urutan strip. */
  ids: string[];
  /** Tab aktif grup ini; selalu anggota `ids` (atau `null` saat kosong). */
  activeId: string | null;
}

export interface EditorGroups {
  primary: EditorGroup;
  secondary: EditorGroup;
  /** Grup yang menerima tab baru & menjadi target shortcut. */
  focused: TabGroupId;
}

export function emptyGroup(): EditorGroup {
  return { ids: [], activeId: null };
}

export function createEditorGroups(activeId: string | null = null): EditorGroups {
  return {
    primary: { ids: activeId ? [activeId] : [], activeId },
    secondary: emptyGroup(),
    focused: PRIMARY,
  };
}

export function otherGroup(groupId: TabGroupId): TabGroupId {
  return groupId === PRIMARY ? SECONDARY : PRIMARY;
}

/** Grup tempat `id` berada (`null` bila tab tidak ada di grup mana pun). */
export function groupOf(groups: EditorGroups, id: string): TabGroupId | null {
  for (const groupId of GROUP_IDS) {
    if (groups[groupId].ids.includes(id)) return groupId;
  }
  return null;
}

/** Split terbuka bila grup kanan berisi minimal satu tab. */
export function isSplitOpen(groups: EditorGroups): boolean {
  return groups.secondary.ids.length > 0;
}

export function activeIdOf(groups: EditorGroups, groupId: TabGroupId): string | null {
  return groups[groupId].activeId;
}

export function allTabIds(groups: EditorGroups): string[] {
  return [...groups.primary.ids, ...groups.secondary.ids];
}

/** Tab grup sesuai urutan strip (id yang tidak ada di `tabs` dilewati). */
export function tabsOfGroup(tabs: readonly EditorTab[], ids: readonly string[]): EditorTab[] {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const result: EditorTab[] = [];
  for (const id of ids) {
    const tab = byId.get(id);
    if (tab) result.push(tab);
  }
  return result;
}

export function tabById(tabs: readonly EditorTab[], id: string | null): EditorTab | null {
  if (!id) return null;
  return tabs.find((tab) => tab.id === id) ?? null;
}

/**
 * Ganti isi satu grup. Ditulis dengan cabang eksplisit (bukan computed key
 * `[groupId]`) supaya tipenya tetap `EditorGroups` yang literal.
 */
function withGroup(
  groups: EditorGroups,
  groupId: TabGroupId,
  group: EditorGroup,
): EditorGroups {
  if (groups[groupId] === group) return groups;
  return groupId === PRIMARY
    ? { ...groups, primary: group }
    : { ...groups, secondary: group };
}

/**
 * Pastikan `activeId` anggota `ids`. Grup kosong tidak punya tab aktif.
 * `preferIndex` dipakai saat tab aktif dihapus: pilih tetangga kanan, atau
 * tetangga terakhir bila yang dihapus paling kanan (perilaku VS Code).
 */
function normalize(group: EditorGroup, preferIndex: number): EditorGroup {
  if (group.ids.length === 0) {
    return group.activeId === null ? group : { ...group, activeId: null };
  }
  if (group.activeId !== null && group.ids.includes(group.activeId)) return group;
  const index = Math.max(0, Math.min(preferIndex, group.ids.length - 1));
  return { ...group, activeId: group.ids[index] ?? null };
}

function normalizeGroups(groups: EditorGroups): EditorGroups {
  let next = withGroup(groups, PRIMARY, normalize(groups.primary, groups.primary.ids.length - 1));
  next = withGroup(next, SECONDARY, normalize(groups.secondary, groups.secondary.ids.length - 1));
  if (
    next.focused === SECONDARY &&
    next.secondary.ids.length === 0 &&
    next.primary.ids.length > 0
  ) {
    next = { ...next, focused: PRIMARY };
  }
  return next;
}

/** Jadikan `id` aktif di grupnya (grup ikut difokuskan). */
export function setActive(
  groups: EditorGroups,
  groupId: TabGroupId,
  id: string,
): EditorGroups {
  const group = groups[groupId];
  if (!group.ids.includes(id)) return groups;
  if (group.activeId === id && groups.focused === groupId) return groups;
  return {
    ...withGroup(groups, groupId, { ...group, activeId: id }),
    focused: groupId,
  };
}

/** Fokuskan grup; grup kosong diabaikan (tidak ada yang bisa difokus). */
export function focusGroup(groups: EditorGroups, groupId: TabGroupId): EditorGroups {
  if (groups.focused === groupId) return groups;
  if (groups[groupId].ids.length === 0) return groups;
  return { ...groups, focused: groupId };
}

/**
 * Sisipkan `id` ke `toGroup` lalu jadikan aktif.
 *
 * - sudah ada di grup itu → hanya diaktifkan,
 * - sudah ada di grup lain → dipindahkan,
 * - belum ada di grup mana pun → ditambahkan di akhir strip.
 */
export function addTab(groups: EditorGroups, toGroup: TabGroupId, id: string): EditorGroups {
  const owner = groupOf(groups, id);
  if (owner === toGroup) return setActive(groups, toGroup, id);
  if (owner) return moveTab(groups, id, toGroup);
  const group = groups[toGroup];
  return {
    ...withGroup(groups, toGroup, { ids: [...group.ids, id], activeId: id }),
    focused: toGroup,
  };
}

/**
 * Pindahkan `id` ke `toGroup` (boleh grup yang sama untuk mengubah urutan).
 *
 * `targetId` adalah tab acuan di grup tujuan; `edge` menentukan sisi sisip.
 * Tanpa `targetId`, tab diletakkan di akhir strip tujuan.
 */
export function moveTab(
  groups: EditorGroups,
  id: string,
  toGroup: TabGroupId,
  targetId?: string,
  edge: TabDropEdge = "before",
): EditorGroups {
  const owner = groupOf(groups, id);
  if (!owner) return groups;

  const source = groups[owner];
  const fromIndex = source.ids.indexOf(id);
  const sourceIds = source.ids.filter((item) => item !== id);
  const sourceGroup = normalize(
    {
      ids: sourceIds,
      activeId: source.activeId === id ? null : source.activeId,
    },
    Math.min(fromIndex, Math.max(0, sourceIds.length - 1)),
  );

  // Indeks target dihitung pada array tujuan **tanpa** `id` (kalau satu grup,
  // `id` sudah dicabut di atas), jadi "sesudah target" = targetIndex + 1.
  const targetIds = owner === toGroup ? sourceIds : groups[toGroup].ids;
  const targetIndex = targetId ? targetIds.indexOf(targetId) : -1;
  const insertAt = targetIndex === -1
    ? targetIds.length
    : (edge === "after" ? targetIndex + 1 : targetIndex);

  const ids = [...targetIds];
  ids.splice(insertAt, 0, id);
  const destination: EditorGroup = { ids, activeId: id };

  if (owner === toGroup) {
    return { ...withGroup(groups, toGroup, destination), focused: toGroup };
  }
  // Dua grup berubah sekaligus: tulis keduanya secara eksplisit.
  return {
    primary: owner === PRIMARY ? sourceGroup : destination,
    secondary: owner === SECONDARY ? sourceGroup : destination,
    focused: toGroup,
  };
}

/** Hapus `id` dari grupnya; tab aktif grup pindah ke tetangga terdekat. */
export function removeTab(groups: EditorGroups, id: string): EditorGroups {
  const owner = groupOf(groups, id);
  if (!owner) return groups;
  const group = groups[owner];
  const index = group.ids.indexOf(id);
  const ids = group.ids.filter((item) => item !== id);
  const next = normalize(
    { ids, activeId: group.activeId === id ? null : group.activeId },
    Math.min(index, Math.max(0, ids.length - 1)),
  );
  const result = withGroup(groups, owner, next);
  // Grup kanan kosong = split tertutup → fokus kembali ke kiri.
  if (owner === SECONDARY && ids.length === 0 && result.focused === SECONDARY) {
    return { ...result, focused: PRIMARY };
  }
  return result;
}

/**
 * Sinkronkan grup dengan daftar tab yang dipegang `useEditorTabs`.
 *
 * Dipakai karena `App.tsx` masih bisa menambah/menghapus tab langsung lewat
 * `setTabs` (mis. efek tab Review). Tab baru masuk ke grup `preferred`;
 * id yang sudah tidak ada dibuang dari grupnya.
 */
export function syncTabs(
  groups: EditorGroups,
  tabIds: readonly string[],
  preferred: TabGroupId,
): EditorGroups {
  const valid = new Set(tabIds);
  const keptPrimary = groups.primary.ids.filter((id) => valid.has(id));
  const keptSecondary = groups.secondary.ids.filter((id) => valid.has(id));
  const known = new Set([...keptPrimary, ...keptSecondary]);
  const added = tabIds.filter((id) => !known.has(id));

  const changed = added.length > 0 ||
    keptPrimary.length !== groups.primary.ids.length ||
    keptSecondary.length !== groups.secondary.ids.length;

  if (!changed) return normalizeGroups(groups);

  const primaryIds = preferred === PRIMARY ? [...keptPrimary, ...added] : keptPrimary;
  const secondaryIds = preferred === SECONDARY ? [...keptSecondary, ...added] : keptSecondary;
  // Tab baru di grup fokus langsung diaktifkan (mis. tab Review yang dibuka
  // otomatis) supaya `activeTabId` menunjuk ke sana.
  const activated = added.length > 0 && preferred === groups.focused
    ? added[added.length - 1] ?? null
    : null;

  const next: EditorGroups = {
    primary: {
      ids: primaryIds,
      activeId: preferred === PRIMARY && activated ? activated : groups.primary.activeId,
    },
    secondary: {
      ids: secondaryIds,
      activeId: preferred === SECONDARY && activated ? activated : groups.secondary.activeId,
    },
    focused: groups.focused,
  };
  return normalizeGroups(next);
}

export interface TabGroupMoveRequest {
  /** Tab yang dipindah. */
  id: string;
  /** Grup tujuan (pane tempat tab dijatuhkan). */
  toGroup: TabGroupId;
  /** Tab acuan di grup tujuan (opsional; tanpa ini tab masuk ke akhir strip). */
  targetId?: string;
  edge?: TabDropEdge;
}

const TAB_GROUP_EVENT = "rnd:tab-group";

/**
 * Permintaan pindah tab **antar pane** (drag ke strip pane lain).
 * Pindah urutan di dalam satu pane tetap memakai `requestTabReorder`.
 */
export function requestTabGroupMove(request: TabGroupMoveRequest): void {
  window.dispatchEvent(new CustomEvent<TabGroupMoveRequest>(TAB_GROUP_EVENT, { detail: request }));
}

export function subscribeTabGroupMoves(
  handler: (request: TabGroupMoveRequest) => void,
): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<TabGroupMoveRequest>).detail;
    if (!detail?.id) return;
    if (detail.toGroup !== PRIMARY && detail.toGroup !== SECONDARY) return;
    handler(detail);
  };
  window.addEventListener(TAB_GROUP_EVENT, listener);
  return () => window.removeEventListener(TAB_GROUP_EVENT, listener);
}
