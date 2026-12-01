import { describe, expect, it, vi } from "vitest";
import {
  PRIMARY,
  SECONDARY,
  addTab,
  allTabIds,
  createEditorGroups,
  focusGroup,
  groupOf,
  isSplitOpen,
  moveTab,
  otherGroup,
  removeTab,
  requestTabGroupMove,
  setActive,
  subscribeTabGroupMoves,
  syncTabs,
  tabById,
  tabsOfGroup,
  type EditorGroups,
} from "@/lib/tab-groups";
import type { EditorTab } from "@/lib/tab-types";

/** Grup kiri `[a, b, c]` dengan `c` aktif, grup kanan kosong. */
function threeTabs(): EditorGroups {
  const groups = createEditorGroups("a");
  return addTab(addTab(groups, PRIMARY, "b"), PRIMARY, "c");
}

const tab = (id: string): EditorTab => ({ id, kind: "file", title: id });
const TABS = [tab("a"), tab("b"), tab("c"), tab("d")];

describe("editor group: dasar", () => {
  it("grup kanan kosong = split tertutup", () => {
    const groups = createEditorGroups("a");
    expect(isSplitOpen(groups)).toBe(false);
    expect(groups.focused).toBe(PRIMARY);
    expect(groupOf(groups, "a")).toBe(PRIMARY);
    expect(groupOf(groups, "tidak-ada")).toBeNull();
  });

  it("otherGroup menukar kiri ↔ kanan", () => {
    expect(otherGroup(PRIMARY)).toBe(SECONDARY);
    expect(otherGroup(SECONDARY)).toBe(PRIMARY);
  });

  it("addTab menambahkan di akhir dan menjadikannya aktif", () => {
    const groups = addTab(createEditorGroups("a"), PRIMARY, "b");
    expect(groups.primary.ids).toEqual(["a", "b"]);
    expect(groups.primary.activeId).toBe("b");
  });

  it("addTab untuk tab yang sudah ada hanya mengaktifkan", () => {
    const groups = addTab(threeTabs(), PRIMARY, "a");
    expect(groups.primary.ids).toEqual(["a", "b", "c"]);
    expect(groups.primary.activeId).toBe("a");
  });

  it("addTab untuk tab milik grup lain = pindah pane", () => {
    const groups = addTab(threeTabs(), SECONDARY, "b");
    expect(groups.primary.ids).toEqual(["a", "c"]);
    expect(groups.secondary.ids).toEqual(["b"]);
    expect(groups.focused).toBe(SECONDARY);
    expect(isSplitOpen(groups)).toBe(true);
  });

  it("setActive memfokuskan grup pemilik tab", () => {
    const groups = setActive(addTab(threeTabs(), SECONDARY, "c"), PRIMARY, "b");
    expect(groups.focused).toBe(PRIMARY);
    expect(groups.primary.activeId).toBe("b");
    // Tab yang tidak ada di grup itu tidak mengubah apa pun.
    expect(setActive(groups, SECONDARY, "tidak-ada")).toBe(groups);
  });

  it("focusGroup mengabaikan grup kosong", () => {
    const groups = threeTabs();
    expect(focusGroup(groups, SECONDARY)).toBe(groups);
    expect(focusGroup(groups, PRIMARY)).toBe(groups);
  });

  it("allTabIds mengikuti urutan kiri → kanan", () => {
    expect(allTabIds(addTab(threeTabs(), SECONDARY, "a"))).toEqual(["b", "c", "a"]);
  });
});

describe("editor group: pindah tab", () => {
  it("pindah ke grup kanan mempertahankan urutan grup asal", () => {
    const groups = moveTab(threeTabs(), "b", SECONDARY);
    expect(groups.primary.ids).toEqual(["a", "c"]);
    expect(groups.secondary.ids).toEqual(["b"]);
    expect(groups.secondary.activeId).toBe("b");
    expect(groups.focused).toBe(SECONDARY);
  });

  it("urutan di grup yang sama: sebelum target", () => {
    const groups = moveTab(threeTabs(), "c", PRIMARY, "a", "before");
    expect(groups.primary.ids).toEqual(["c", "a", "b"]);
    expect(groups.primary.activeId).toBe("c");
  });

  it("urutan di grup yang sama: sesudah target", () => {
    const groups = moveTab(threeTabs(), "a", PRIMARY, "b", "after");
    expect(groups.primary.ids).toEqual(["b", "a", "c"]);
  });

  it("tanpa target, tab diletakkan di akhir strip", () => {
    const groups = moveTab(threeTabs(), "a", PRIMARY);
    expect(groups.primary.ids).toEqual(["b", "c", "a"]);
  });

  it("pindah antar grup dengan target menyisip di sisi drop", () => {
    const base = addTab(threeTabs(), SECONDARY, "d");
    const groups = moveTab(base, "a", SECONDARY, "d", "before");
    expect(groups.primary.ids).toEqual(["b", "c"]);
    expect(groups.secondary.ids).toEqual(["a", "d"]);
  });

  it("tab yang tidak dikenal diabaikan (referensi sama)", () => {
    const groups = threeTabs();
    expect(moveTab(groups, "tidak-ada", SECONDARY)).toBe(groups);
  });
});

describe("editor group: hapus tab", () => {
  it("tab aktif pindah ke tetangga kanan", () => {
    const groups = removeTab(threeTabs(), "b");
    expect(groups.primary.ids).toEqual(["a", "c"]);
    expect(groups.primary.activeId).toBe("c");
  });

  it("tab aktif paling kanan pindah ke tetangga kiri", () => {
    const groups = removeTab(threeTabs(), "c");
    expect(groups.primary.activeId).toBe("b");
  });

  it("menghapus tab non-aktif tidak mengubah tab aktif", () => {
    const groups = removeTab(threeTabs(), "b");
    expect(removeTab(groups, "a").primary.activeId).toBe("c");
  });

  it("grup kanan kosong menutup split dan mengembalikan fokus ke kiri", () => {
    const groups = removeTab(addTab(threeTabs(), SECONDARY, "a"), "a");
    expect(isSplitOpen(groups)).toBe(false);
    expect(groups.focused).toBe(PRIMARY);
    // `a` sudah pindah ke pane kanan; pane kiri tetap punya tab aktif sendiri.
    expect(groups.primary.ids).toEqual(["b", "c"]);
    expect(groups.primary.activeId).toBe("b");
  });

  it("tab asing diabaikan", () => {
    const groups = threeTabs();
    expect(removeTab(groups, "tidak-ada")).toBe(groups);
  });
});

describe("sinkronisasi dengan daftar tab shell", () => {
  it("tab baru masuk ke grup fokus dan langsung aktif", () => {
    const groups = syncTabs(threeTabs(), ["a", "b", "c", "review:1"], PRIMARY);
    expect(groups.primary.ids).toEqual(["a", "b", "c", "review:1"]);
    expect(groups.primary.activeId).toBe("review:1");
  });

  it("tab baru masuk ke grup kanan bila grup itu yang fokus", () => {
    const base = addTab(threeTabs(), SECONDARY, "c");
    const groups = syncTabs(base, ["a", "b", "d"], SECONDARY);
    expect(groups.secondary.ids).toEqual(["d"]);
    expect(groups.primary.ids).toEqual(["a", "b"]);
    expect(groups.secondary.activeId).toBe("d");
  });

  it("id yang sudah hilang dibuang dari grupnya", () => {
    const groups = syncTabs(threeTabs(), ["a", "b"], PRIMARY);
    expect(groups.primary.ids).toEqual(["a", "b"]);
    // Tab aktif (`c`) hilang → jatuh ke tetangga terakhir yang tersisa.
    expect(groups.primary.activeId).toBe("b");
  });

  it("tanpa perubahan mengembalikan referensi yang sama", () => {
    const groups = threeTabs();
    expect(syncTabs(groups, ["a", "b", "c"], PRIMARY)).toBe(groups);
  });

  it("grup kanan kosong setelah sinkronisasi → fokus kembali ke kiri", () => {
    const base = addTab(threeTabs(), SECONDARY, "d");
    const groups = syncTabs(base, ["a", "b", "c"], SECONDARY);
    expect(isSplitOpen(groups)).toBe(false);
    expect(groups.focused).toBe(PRIMARY);
  });
});

describe("helper tampilan", () => {
  it("tabsOfGroup mengikuti urutan id dan melewati id asing", () => {
    const groups = addTab(threeTabs(), SECONDARY, "a");
    expect(tabsOfGroup(TABS, groups.secondary.ids).map((item) => item.id)).toEqual(["a"]);
    expect(tabsOfGroup(TABS, ["c", "tidak-ada", "a"]).map((item) => item.id)).toEqual(["c", "a"]);
  });

  it("tabById aman untuk id null", () => {
    expect(tabById(TABS, null)).toBeNull();
    expect(tabById(TABS, "b")?.id).toBe("b");
  });
});

describe("bus pindah pane", () => {
  it("meneruskan permintaan yang valid", () => {
    const handler = vi.fn();
    const stop = subscribeTabGroupMoves(handler);
    requestTabGroupMove({ id: "a", toGroup: SECONDARY, targetId: "b", edge: "after" });
    stop();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0]).toEqual({
      id: "a",
      toGroup: SECONDARY,
      targetId: "b",
      edge: "after",
    });
  });

  it("mengabaikan payload tanpa id / grup tidak dikenal", () => {
    const handler = vi.fn();
    const stop = subscribeTabGroupMoves(handler);
    requestTabGroupMove({ id: "", toGroup: SECONDARY });
    requestTabGroupMove({ id: "a", toGroup: "tengah" as unknown as "primary" });
    stop();
    expect(handler).not.toHaveBeenCalled();
  });

  it("berhenti mendengar setelah unsubscribe", () => {
    const handler = vi.fn();
    subscribeTabGroupMoves(handler)();
    requestTabGroupMove({ id: "a", toGroup: PRIMARY });
    expect(handler).not.toHaveBeenCalled();
  });
});
