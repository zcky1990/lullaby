import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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
} from "./explorer-selection";

/**
 * Guard **ergonomi Explorer (VSX-7)**.
 *
 * Sebelumnya Explorer hanya punya satu seleksi (`focusPath`) dan drag hanya
 * untuk chat. Kontrak sekarang:
 * - `Cmd/Ctrl+klik` toggle, `Shift+klik` rentang pada baris yang terlihat,
 * - drag & drop untuk memindah (`movePath`), ditolak bila target = dirinya
 *   sendiri / di dalamnya / no-op,
 * - reveal file aktif (expand folder induk) + collapse all,
 * - menu kanan: copy path relatif,
 * - langganan `workspace.fs` tetap satu (helper baru tidak menambah SSE).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const panel = read("../components/explorer/FileTreePanel.tsx");

const dir = (path: string) => ({ path, type: "dir" as const });
const file = (path: string) => ({ path, type: "file" as const });

describe("multi-select: klik + modifier", () => {
  const order = ["src", "src/a.ts", "src/b.ts", "README.md"];

  it("klik biasa memilih satu entri dan menyimpan anchor", () => {
    expect(applySelectionClick({ selected: ["src/a.ts"], path: "README.md", order })).toEqual({
      selected: ["README.md"],
      anchor: "README.md",
      primary: "README.md",
    });
  });

  it("Cmd/Ctrl+klik menambah lalu melepas entri (toggle)", () => {
    const added = applySelectionClick({
      selected: ["src/a.ts"],
      anchor: "src/a.ts",
      path: "src/b.ts",
      order,
      modifiers: { toggle: true },
    });
    expect(added.selected).toEqual(["src/a.ts", "src/b.ts"]);
    expect(added.primary).toBe("src/b.ts");
    expect(added.anchor).toBe("src/b.ts");

    const removed = applySelectionClick({
      selected: added.selected,
      anchor: added.anchor,
      path: "src/a.ts",
      order,
      modifiers: { toggle: true },
    });
    expect(removed.selected).toEqual(["src/b.ts"]);
    expect(removed.primary).toBe("src/a.ts");
  });

  it("Shift+klik memilih rentang pada baris terlihat (maju maupun mundur)", () => {
    const forward = applySelectionClick({
      selected: ["src"],
      anchor: "src",
      path: "src/b.ts",
      order,
      modifiers: { range: true },
    });
    expect(forward.selected).toEqual(["src", "src/a.ts", "src/b.ts"]);
    expect(forward.anchor).toBe("src");
    expect(forward.primary).toBe("src/b.ts");

    const backward = applySelectionClick({
      selected: ["src"],
      anchor: "src",
      path: "README.md",
      order,
      modifiers: { range: true },
    });
    expect(backward.selected).toEqual(order);
    expect(backward.primary).toBe("README.md");

    const reversed = applySelectionClick({
      selected: ["README.md"],
      anchor: "README.md",
      path: "src/a.ts",
      order,
      modifiers: { range: true },
    });
    expect(reversed.selected).toEqual(["src/a.ts", "src/b.ts", "README.md"]);
  });

  it("anchor yang sudah tidak terlihat (folder ditutup) jatuh ke seleksi tunggal", () => {
    const result = applySelectionClick({
      selected: ["src/a.ts"],
      anchor: "src/a.ts",
      path: "README.md",
      order: ["src", "README.md"],
      modifiers: { range: true },
    });
    expect(result).toEqual({ selected: ["README.md"], anchor: "README.md", primary: "README.md" });
  });

  it("rentang hanya mencakup baris yang terlihat (expand state dihormati)", () => {
    const roots = [dir("src"), file("README.md")];
    const children = { src: [file("src/a.ts"), file("src/b.ts")] };
    const collapsed = flattenVisible(roots, children, new Set<string>());
    expect(collapsed.map((entry) => entry.path)).toEqual(["src", "README.md"]);

    const expandedOrder = flattenVisible(roots, children, new Set(["src"]))
      .map((entry) => entry.path);
    expect(expandedOrder).toEqual(["src", "src/a.ts", "src/b.ts", "README.md"]);
    expect(
      applySelectionClick({
        selected: ["src"],
        anchor: "src",
        path: "src/b.ts",
        order: expandedOrder,
        modifiers: { range: true },
      }).selected,
    ).toEqual(["src", "src/a.ts", "src/b.ts"]);
  });
});

describe("entri bersarang", () => {
  it("folder + anaknya yang ikut terpilih tidak dikirim dua kali", () => {
    const entries = [dir("src"), file("src/a.ts"), dir("src/server"), file("docs/x.md")];
    expect(pruneNestedEntries(entries).map((entry) => entry.path)).toEqual([
      "src",
      "docs/x.md",
    ]);
  });

  it("file di luar folder terpilih tetap dibiarkan", () => {
    const entries = [file("srcx/a.ts"), dir("src")];
    expect(pruneNestedEntries(entries).map((entry) => entry.path)).toEqual([
      "srcx/a.ts",
      "src",
    ]);
  });
});

describe("drop target valid (drag & drop pindah)", () => {
  it("folder lain adalah target valid", () => {
    expect(isValidDropTarget([file("src/a.ts")], "docs")).toBe(true);
    expect(isValidDropTarget([dir("src")], "docs")).toBe(true);
  });

  it("root (\"\") valid untuk entri yang tidak di root", () => {
    expect(isValidDropTarget([file("src/a.ts")], "")).toBe(true);
  });

  it("tidak boleh ke dalam dirinya sendiri atau turunannya", () => {
    expect(isValidDropTarget([dir("src")], "src")).toBe(false);
    expect(isValidDropTarget([dir("src")], "src/server")).toBe(false);
    expect(isValidDropTarget([dir("src"), dir("src/server")], "src/server/routes")).toBe(false);
  });

  it("no-op: semua sumber sudah di folder tujuan", () => {
    expect(isValidDropTarget([file("src/a.ts"), file("src/b.ts")], "src")).toBe(false);
    expect(isValidDropTarget([file("README.md")], "")).toBe(false);
  });

  it("campuran: satu sumber sudah di tujuan, satu belum", () => {
    expect(isValidDropTarget([file("src/a.ts"), file("docs/b.md")], "src")).toBe(true);
  });

  it("daftar kosong ditolak", () => {
    expect(isValidDropTarget([], "src")).toBe(false);
  });

  it("rencana move melewati sumber yang sudah berada di tujuan", () => {
    // `docs/b.md` ikut terpindah karena foldernya (`docs`) juga diseret.
    expect(planMove([file("src/a.ts"), file("docs/b.md"), dir("docs")], "src")).toEqual([
      { from: "docs", parent: "src" },
    ]);
    expect(planMove([file("src/a.ts"), file("docs/b.md")], "src")).toEqual([
      { from: "docs/b.md", parent: "src" },
    ]);
  });

  it("rencana move ke root memakai parent kosong", () => {
    expect(planMove([file("src/a.ts")], "")).toEqual([{ from: "src/a.ts", parent: "" }]);
  });
});

describe("payload drag pohon", () => {
  it("round-trip: entri bersarang dipangkas, tipe ikut tersimpan", () => {
    const raw = serializeTreeDrag([dir("src"), file("src/a.ts"), file("docs/x.md")]);
    expect(parseTreeDrag(raw)).toEqual([
      { path: "src", type: "dir" },
      { path: "docs/x.md", type: "file" },
    ]);
  });

  it("payload rusak / kosong diabaikan", () => {
    expect(parseTreeDrag("")).toBeNull();
    expect(parseTreeDrag("{")).toBeNull();
    expect(parseTreeDrag("{}")).toBeNull();
    expect(parseTreeDrag(JSON.stringify({ entries: [{ path: "" }] }))).toBeNull();
  });

  it("MIME internal tidak bentrok dengan MIME drag ke chat", () => {
    expect(EXPLORER_TREE_DRAG_MIME).not.toBe("application/x-rnd-workspace-path");
  });
});

describe("reveal file aktif", () => {
  it("folder induk yang perlu di-expand, urut dari luar", () => {
    expect(ancestorDirsOf("src/server/router.ts")).toEqual(["src", "src/server"]);
    expect(ancestorDirsOf("README.md")).toEqual([]);
    expect(ancestorDirsOf("")).toEqual([]);
  });

  it("path relatif dipakai apa adanya (walau belum termuat)", () => {
    expect(resolveRevealTarget("src/baru.ts", [])).toBe("src/baru.ts");
  });

  it("path absolut dicocokkan lewat suffix path yang sudah dikenal", () => {
    const known = ["src", "src/a.ts", "docs/x.md"];
    expect(resolveRevealTarget("/home/me/project/src/a.ts", known)).toBe("src/a.ts");
    expect(resolveRevealTarget("C:\\work\\proj\\docs\\x.md", known)).toBe("docs/x.md");
  });

  it("path absolut di luar workspace tidak bisa di-reveal", () => {
    expect(resolveRevealTarget("/tmp/lain/file.txt", ["src/a.ts"])).toBeNull();
    expect(resolveRevealTarget(null, ["src/a.ts"])).toBeNull();
    expect(resolveRevealTarget("", ["src/a.ts"])).toBeNull();
  });

  it("descendant helper tidak salah cocok awalan nama folder", () => {
    expect(isDescendantPath("srcx/a.ts", "src")).toBe(false);
    expect(isDescendantPath("src/a.ts", "src")).toBe(true);
    expect(isDescendantPath("src/a.ts", "")).toBe(false);
  });
});

describe("FileTreePanel: wiring VSX-7 + langganan event tetap satu", () => {
  it("memakai helper murni untuk seleksi, drop target, dan reveal", () => {
    expect(panel).toContain("applySelectionClick({");
    expect(panel).toContain("isValidDropTarget(");
    expect(panel).toContain("planMove(sources, targetDir)");
    expect(panel).toContain("resolveRevealTarget(selectedPath, knownPaths)");
    expect(panel).toContain("ancestorDirsOf(target)");
  });

  it("multi-select: toggle + rentang dari modifier klik", () => {
    expect(panel).toContain("toggle: event.metaKey || event.ctrlKey");
    expect(panel).toContain("range: event.shiftKey");
    expect(panel).toContain("flattenVisible(rootEntries, children, expanded)");
  });

  it("drag & drop pindah memakai movePath + highlight drop target", () => {
    expect(panel).toContain("EXPLORER_TREE_DRAG_MIME");
    expect(panel).toContain("api.movePath(projectId, step)");
    expect(panel).toContain("dropTarget === entry.path");
  });

  it("aksi banyak entri: delete/cut/copy/paste per seleksi", () => {
    expect(panel).toContain("pruneNestedEntries(clipboard.items)");
    expect(panel).toContain("menuTargetsFor(entry)");
    expect(panel).not.toContain("clipboard.path");
  });

  it("collapse all + reveal active + copy path relatif tersedia", () => {
    expect(panel).toContain('t("explorer.tree.collapseAll")');
    expect(panel).toContain('t("explorer.tree.revealActive")');
    expect(panel).toContain('t("explorer.tree.copyPath")');
    expect(panel).toContain("await copyText(");
    expect(panel).toContain("data-explorer-path={entry.path}");
    expect(panel).toContain('scrollIntoView({ block: "nearest" })');
  });

  it("tetap satu langganan workspace.fs (tidak ada EventSource baru)", () => {
    const subscriptions = panel.match(/useEventSubscription\(WORKSPACE_FS_EVENT/g) ?? [];
    expect(subscriptions).toHaveLength(1);
    expect(panel).not.toContain("new EventSource");
  });

  it("drag satu file tetap mengisi MIME chat (kompatibel drag ke chat)", () => {
    expect(panel).toContain("dataTransfer.setData(WORKSPACE_PATH_MIME, sources[0].path)");
  });
});
