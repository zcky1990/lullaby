import { describe, expect, it, vi } from "vitest";
import {
  dropEdgeAt,
  dropInsertIndex,
  moveTabByOffset,
  moveTabItem,
  requestTabReorder,
  subscribeTabReorders,
} from "@/lib/tab-order";

const TABS = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
const ids = (tabs: Array<{ id: string }>) => tabs.map((tab) => tab.id);

describe("dropInsertIndex", () => {
  it("menggeser indeks acuan setelah tab yang diseret dicabut", () => {
    // a(0) diseret ke sisi kiri c(2): setelah a dicabut, c ada di indeks 1.
    expect(dropInsertIndex(0, 2, "before")).toBe(1);
    expect(dropInsertIndex(0, 2, "after")).toBe(2);
  });

  it("tidak menggeser saat menyeret ke kiri", () => {
    // d(3) diseret ke sisi kiri b(1): posisi b tidak berubah.
    expect(dropInsertIndex(3, 1, "before")).toBe(1);
    expect(dropInsertIndex(3, 1, "after")).toBe(2);
  });

  it("menyeret ke dirinya sendiri bukan perubahan", () => {
    expect(dropInsertIndex(2, 2, "before")).toBe(2);
    expect(dropInsertIndex(2, 2, "after")).toBe(2);
  });
});

describe("moveTabItem", () => {
  it("memindahkan tab ke sisi kiri/kanan acuan", () => {
    expect(ids(moveTabItem(TABS, "a", "c", "before"))).toEqual(["b", "a", "c", "d"]);
    expect(ids(moveTabItem(TABS, "a", "c", "after"))).toEqual(["b", "c", "a", "d"]);
    expect(ids(moveTabItem(TABS, "d", "b", "before"))).toEqual(["a", "d", "b", "c"]);
    expect(ids(moveTabItem(TABS, "b", "d", "after"))).toEqual(["a", "c", "d", "b"]);
  });

  it("mengembalikan referensi yang sama bila tidak ada perubahan", () => {
    expect(moveTabItem(TABS, "b", "b", "after")).toBe(TABS);
    expect(moveTabItem(TABS, "z", "a", "before")).toBe(TABS);
    expect(moveTabItem(TABS, "a", "z", "before")).toBe(TABS);
  });

  it("tidak memutasi array masukan", () => {
    const source = [...TABS];
    moveTabItem(source, "a", "d", "after");
    expect(ids(source)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("moveTabByOffset", () => {
  it("menggeser satu langkah sesuai arah", () => {
    expect(ids(moveTabByOffset(TABS, "b", 1))).toEqual(["a", "c", "b", "d"]);
    expect(ids(moveTabByOffset(TABS, "c", -1))).toEqual(["a", "c", "b", "d"]);
  });

  it("menahan tab di ujung", () => {
    expect(moveTabByOffset(TABS, "a", -1)).toBe(TABS);
    expect(moveTabByOffset(TABS, "d", 1)).toBe(TABS);
    expect(moveTabByOffset(TABS, "z", 1)).toBe(TABS);
    expect(moveTabByOffset(TABS, "b", 0)).toBe(TABS);
  });
});

describe("dropEdgeAt", () => {
  const rect = { left: 100, width: 80 };

  it("setengah kiri = before, setengah kanan = after", () => {
    expect(dropEdgeAt(100, rect)).toBe("before");
    expect(dropEdgeAt(139, rect)).toBe("before");
    expect(dropEdgeAt(140, rect)).toBe("after");
    expect(dropEdgeAt(180, rect)).toBe("after");
  });
});

describe("event rnd:tab-order", () => {
  it("meneruskan permintaan ke subscriber sampai unsubscribe", () => {
    const handler = vi.fn();
    const stop = subscribeTabReorders(handler);

    requestTabReorder({ id: "a", targetId: "c", edge: "after" });
    expect(handler).toHaveBeenCalledWith({ id: "a", targetId: "c", edge: "after" });

    stop();
    requestTabReorder({ id: "b", targetId: "d", edge: "before" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("mengabaikan payload tidak lengkap", () => {
    const handler = vi.fn();
    const stop = subscribeTabReorders(handler);

    window.dispatchEvent(new CustomEvent("rnd:tab-order", { detail: { id: "a" } }));
    window.dispatchEvent(new CustomEvent("rnd:tab-order", { detail: null }));

    expect(handler).not.toHaveBeenCalled();
    stop();
  });
});
