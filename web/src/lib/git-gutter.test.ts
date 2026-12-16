import { describe, expect, it } from "vitest";
import { changedLineRanges, diffLineCounts } from "@/lib/git-hunks";
import {
  buildGutterDecorations,
  fetchGitLineRanges,
  GUTTER_CLASSES,
  gutterCacheKey,
  gutterSummary,
  mergeLineRanges,
} from "@/lib/git-gutter";

/** Diff `--unified=0`: tanpa baris konteks (yang dipakai gutter + tab Git). */
const UNIFIED0 = [
  "diff --git a/web/src/app.ts b/web/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/web/src/app.ts",
  "+++ b/web/src/app.ts",
  "@@ -5,2 +4,0 @@",
  "-yatim 1",
  "-yatim 2",
  "@@ -10 +12 @@",
  "-const b = 2;",
  "+const b = 3;",
  "@@ -20,0 +22,2 @@",
  "+baris baru 1",
  "+baris baru 2",
  "",
].join("\n");

describe("changedLineRanges (unified=0)", () => {
  it("memetakan hunk ke rentang baris file baru", () => {
    expect(changedLineRanges(UNIFIED0)).toEqual([
      // penghapusan: penanda menempel di baris sebelum potongan yang hilang
      { startLine: 4, endLine: 4, kind: "deleted" },
      { startLine: 12, endLine: 12, kind: "modified" },
      { startLine: 22, endLine: 23, kind: "added" },
    ]);
  });

  it("menghitung baris tambah/hapus seluruh hunk", () => {
    expect(diffLineCounts(UNIFIED0)).toEqual({ added: 3, removed: 3 });
  });
});

describe("changedLineRanges (diff dengan konteks)", () => {
  it("hanya menandai baris yang benar-benar berubah", () => {
    const withContext = [
      "diff --git a/app.ts b/app.ts",
      "--- a/app.ts",
      "+++ b/app.ts",
      "@@ -1,3 +1,3 @@",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 3;",
      "@@ -10,3 +10,4 @@ export function x()",
      " const c = 4;",
      "+const d = 5;",
      " const e = 6;",
      "",
    ].join("\n");
    expect(changedLineRanges(withContext)).toEqual([
      { startLine: 2, endLine: 2, kind: "modified" },
      { startLine: 11, endLine: 11, kind: "added" },
    ]);
  });

  it("menangani file baru, file kosong, dan penanda no-newline", () => {
    expect(changedLineRanges("@@ -0,0 +1,2 @@\n+a\n+b\n")).toEqual([
      { startLine: 1, endLine: 2, kind: "added" },
    ]);
    expect(changedLineRanges("")).toEqual([]);
    expect(changedLineRanges("(tidak ada diff)")).toEqual([]);
    expect(changedLineRanges("@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n")).toEqual([
      { startLine: 1, endLine: 1, kind: "modified" },
    ]);
  });

  it("penghapusan di awal file menempel di baris 1", () => {
    expect(changedLineRanges("@@ -1,2 +0,0 @@\n-a\n-b\n")).toEqual([
      { startLine: 1, endLine: 1, kind: "deleted" },
    ]);
  });
});

describe("mergeLineRanges", () => {
  it("menggabungkan rentang berurutan dengan jenis sama", () => {
    expect(
      mergeLineRanges([
        { startLine: 5, endLine: 6, kind: "added" },
        { startLine: 1, endLine: 2, kind: "added" },
        { startLine: 3, endLine: 4, kind: "added" },
      ]),
    ).toEqual([{ startLine: 1, endLine: 6, kind: "added" }]);
  });

  it("tidak menggabungkan jenis berbeda dan menormalkan rentang terbalik", () => {
    expect(
      mergeLineRanges([
        { startLine: 1, endLine: 2, kind: "added" },
        { startLine: 3, endLine: 4, kind: "modified" },
        { startLine: 9, endLine: 7, kind: "modified" },
        { startLine: 0, endLine: 0, kind: "deleted" },
      ]),
    ).toEqual([
      { startLine: 1, endLine: 1, kind: "deleted" },
      { startLine: 1, endLine: 2, kind: "added" },
      { startLine: 3, endLine: 4, kind: "modified" },
      { startLine: 7, endLine: 9, kind: "modified" },
    ]);
  });
});

describe("buildGutterDecorations", () => {
  it("memasang kelas gutter per jenis perubahan", () => {
    const decorations = buildGutterDecorations([
      { startLine: 2, endLine: 3, kind: "added" },
      { startLine: 5, endLine: 5, kind: "modified" },
      { startLine: 8, endLine: 8, kind: "deleted" },
    ]);

    expect(decorations).toHaveLength(3);
    expect(decorations[0]).toMatchObject({
      range: { startLineNumber: 2, startColumn: 1, endLineNumber: 3, endColumn: 1 },
      options: {
        isWholeLine: true,
        linesDecorationsClassName: GUTTER_CLASSES.added,
        className: "git-line-added",
      },
    });
    expect(decorations[1].options.linesDecorationsClassName).toBe(GUTTER_CLASSES.modified);
    expect(decorations[1].options.className).toBe("git-line-modified");
    // Baris terhapus tidak ada di file → hanya bar gutter, tanpa latar baris.
    expect(decorations[2].options.className).toBeUndefined();
    expect(decorations[2].options.linesDecorationsClassName).toBe(GUTTER_CLASSES.deleted);
  });

  it("menggabungkan rentang bersebelahan sebelum jadi dekorasi", () => {
    const decorations = buildGutterDecorations([
      { startLine: 1, endLine: 1, kind: "added" },
      { startLine: 2, endLine: 2, kind: "added" },
    ]);
    expect(decorations).toHaveLength(1);
    expect(decorations[0].range.endLineNumber).toBe(2);
  });
});

describe("gutterSummary", () => {
  it("merangkum jumlah baris per jenis", () => {
    expect(
      gutterSummary(changedLineRanges(UNIFIED0)),
    ).toEqual({ added: 2, modified: 1, deleted: 1 });
  });

  it("nol untuk diff kosong", () => {
    expect(gutterSummary([])).toEqual({ added: 0, modified: 0, deleted: 0 });
  });
});

describe("fetchGitLineRanges", () => {
  it("mengembalikan daftar kosong tanpa project/path", async () => {
    expect(await fetchGitLineRanges(null, "web/src/app.ts")).toEqual([]);
    expect(await fetchGitLineRanges("p1", "")).toEqual([]);
  });

  it("kunci cache mengikuti project + path", () => {
    expect(gutterCacheKey("p1", "a.ts")).not.toBe(gutterCacheKey("p2", "a.ts"));
    expect(gutterCacheKey("p1", "a.ts")).toBe("p1|a.ts");
    expect(gutterCacheKey(null, "a.ts")).toBe("|a.ts");
  });
});
