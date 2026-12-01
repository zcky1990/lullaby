/**
 * Urutan tab: drag & drop di `TabsBar` dan gerakan keyboard.
 *
 * `TabsBar` sengaja **tidak** memegang state tab (lihat `tab-menu.ts`). Semua
 * helper di sini murni, dan permintaan pindah tab dikirim lewat event
 * `rnd:tab-order` supaya `useEditorTabs` tetap satu-satunya pemilik state.
 *
 * Semantik indeks: `dropInsertIndex` mengembalikan posisi sisip di dalam array
 * **tanpa** tab yang diseret, jadi `fromId` dan `targetId` boleh berdekatan
 * tanpa hasil yang meleset satu posisi.
 */

export type TabDropEdge = "before" | "after";

export interface TabReorderRequest {
  /** Tab yang dipindah. */
  id: string;
  /** Tab acuan (tidak ikut berpindah). */
  targetId: string;
  edge: TabDropEdge;
}

const TAB_ORDER_EVENT = "rnd:tab-order";

/**
 * Posisi sisip untuk tab yang sedang diseret.
 *
 * `targetIndex` adalah indeks tab acuan di array **asli**; karena tab yang
 * diseret dicabut lebih dulu, semua indeks setelahnya bergeser satu ke kiri.
 */
export function dropInsertIndex(
  fromIndex: number,
  targetIndex: number,
  edge: TabDropEdge,
): number {
  // Menyeret tab ke dirinya sendiri = tidak ada perubahan.
  if (fromIndex === targetIndex) return fromIndex;
  const base = fromIndex < targetIndex ? targetIndex - 1 : targetIndex;
  return edge === "before" ? base : base + 1;
}

/**
 * Pindahkan `fromId` ke sisi `edge` dari `targetId`.
 *
 * Mengembalikan array yang **sama** (referensi) bila tidak ada yang berubah,
 * supaya pemanggil bisa memakai `prev === next` untuk melewati render.
 */
export function moveTabItem<T extends { id: string }>(
  tabs: T[],
  fromId: string,
  targetId: string,
  edge: TabDropEdge,
): T[] {
  if (fromId === targetId) return tabs;
  const fromIndex = tabs.findIndex((tab) => tab.id === fromId);
  const targetIndex = tabs.findIndex((tab) => tab.id === targetId);
  if (fromIndex === -1 || targetIndex === -1) return tabs;
  const insertIndex = dropInsertIndex(fromIndex, targetIndex, edge);
  const next = tabs.filter((_tab, index) => index !== fromIndex);
  next.splice(insertIndex, 0, tabs[fromIndex]);
  return next;
}

/**
 * Geser satu langkah ke kiri (`offset < 0`) atau ke kanan (`offset > 0`).
 * Dipakai `Alt+←` / `Alt+→` dan item context menu; `offset` di luar rentang
 * mengembalikan array yang sama.
 */
export function moveTabByOffset<T extends { id: string }>(
  tabs: T[],
  id: string,
  offset: number,
): T[] {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index === -1 || offset === 0) return tabs;
  const target = tabs[index + offset];
  if (!target) return tabs;
  return moveTabItem(tabs, id, target.id, offset > 0 ? "after" : "before");
}

/**
 * Setengah kiri tab = `before`, setengah kanan = `after`. Dipakai saat
 * `dragover`/`drop` karena posisi pointer menentukan sisi sisip.
 */
export function dropEdgeAt(
  pointerX: number,
  rect: { left: number; width: number },
): TabDropEdge {
  return pointerX < rect.left + rect.width / 2 ? "before" : "after";
}

/** Kirim permintaan pindah tab (dipakai `TabsBar`). */
export function requestTabReorder(request: TabReorderRequest) {
  window.dispatchEvent(new CustomEvent<TabReorderRequest>(TAB_ORDER_EVENT, { detail: request }));
}

/**
 * Terima permintaan pindah tab. Dipasang sekali di `useEditorTabs`; listener
 * lain (mis. test) bisa memakai fungsi ini juga.
 */
export function subscribeTabReorders(handler: (request: TabReorderRequest) => void) {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<TabReorderRequest>).detail;
    if (detail?.id && detail.targetId && (detail.edge === "before" || detail.edge === "after")) {
      handler(detail);
    }
  };
  window.addEventListener(TAB_ORDER_EVENT, listener);
  return () => window.removeEventListener(TAB_ORDER_EVENT, listener);
}
