import { describe, expect, it } from "vitest";
import {
  buildHunkPatch,
  changedLineRanges,
  diffLineCounts,
  hunkLabel,
  parseUnifiedDiff,
} from "@/lib/git-hunks";

const SAMPLE = [
  "diff --git a/web/src/app.ts b/web/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/web/src/app.ts",
  "+++ b/web/src/app.ts",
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

describe("parseUnifiedDiff", () => {
  it("memisahkan header file dan hunk", () => {
    const parsed = parseUnifiedDiff(SAMPLE);
    expect(parsed.header).toEqual([
      "diff --git a/web/src/app.ts b/web/src/app.ts",
      "index 1111111..2222222 100644",
      "--- a/web/src/app.ts",
      "+++ b/web/src/app.ts",
    ]);
    expect(parsed.hunks).toHaveLength(2);
    expect(parsed.hunks[0]).toMatchObject({ index: 0, oldStart: 1, oldLines: 3, newStart: 1 });
    expect(parsed.hunks[0].lines).toEqual([" const a = 1;", "-const b = 2;", "+const b = 3;"]);
    expect(parsed.hunks[1]).toMatchObject({ index: 1, oldStart: 10, newLines: 4 });
    expect(parsed.partialAllowed).toBe(true);
    expect(parsed.isNewFile).toBe(false);
  });

  it("menolak partial untuk file baru, terhapus, dan binary", () => {
    const created = parseUnifiedDiff([
      "diff --git a/new.txt b/new.txt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/new.txt",
      "@@ -0,0 +1,2 @@",
      "+a",
      "+b",
    ].join("\n"));
    expect(created.isNewFile).toBe(true);
    expect(created.partialAllowed).toBe(false);

    const deleted = parseUnifiedDiff([
      "diff --git a/old.txt b/old.txt",
      "deleted file mode 100644",
      "--- a/old.txt",
      "+++ /dev/null",
      "@@ -1,2 +0,0 @@",
      "-a",
      "-b",
    ].join("\n"));
    expect(deleted.isDeletedFile).toBe(true);
    expect(deleted.partialAllowed).toBe(false);

    const binary = parseUnifiedDiff([
      "diff --git a/logo.png b/logo.png",
      "Binary files a/logo.png and b/logo.png differ",
    ].join("\n"));
    expect(binary.isBinary).toBe(true);
    expect(binary.partialAllowed).toBe(false);
  });

  it("aman untuk diff kosong atau teks biasa", () => {
    expect(parseUnifiedDiff("")).toMatchObject({
      header: [],
      hunks: [],
      partialAllowed: false,
    });
    const plain = parseUnifiedDiff("(tidak ada diff)");
    expect(plain.hunks).toEqual([]);
    expect(plain.header).toEqual(["(tidak ada diff)"]);
  });
});

describe("buildHunkPatch", () => {
  it("membangun patch hanya dari hunk terpilih", () => {
    const parsed = parseUnifiedDiff(SAMPLE);
    const patch = buildHunkPatch(parsed, [1]);
    const lines = patch.trimEnd().split("\n");
    expect(lines.slice(0, 4)).toEqual(parsed.header);
    expect(lines[4]).toBe("@@ -10,3 +10,4 @@ export function x()");
    expect(lines).not.toContain("-const b = 2;");
    expect(patch.endsWith("\n")).toBe(true);

    const both = buildHunkPatch(parsed, [0, 1]);
    expect(both.trimEnd().split("\n")).toHaveLength(12);
  });

  it("mengembalikan string kosong bila tidak ada hunk terpilih", () => {
    const parsed = parseUnifiedDiff(SAMPLE);
    expect(buildHunkPatch(parsed, [])).toBe("");
    expect(buildHunkPatch(parseUnifiedDiff(""), [0])).toBe("");
  });
});

describe("hunkLabel", () => {
  it("memotong konteks setelah header hunk", () => {
    const parsed = parseUnifiedDiff(SAMPLE);
    expect(hunkLabel(parsed.hunks[0])).toBe("@@ -1,3 +1,3 @@");
    expect(hunkLabel(parsed.hunks[1])).toBe("@@ -10,3 +10,4 @@");
  });
});

// VSX-8 (LOCAL-EC43A3): hunk → rentang baris file baru untuk gutter editor.
describe("changedLineRanges", () => {
  it("memakai baris file baru untuk diff --unified=0", () => {
    const unified0 = [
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
      "+baru 1",
      "+baru 2",
      "",
    ].join("\n");
    expect(changedLineRanges(unified0)).toEqual([
      { startLine: 4, endLine: 4, kind: "deleted" },
      { startLine: 12, endLine: 12, kind: "modified" },
      { startLine: 22, endLine: 23, kind: "added" },
    ]);
    expect(diffLineCounts(unified0)).toEqual({ added: 3, removed: 3 });
  });

  it("mengabaikan baris konteks pada diff biasa", () => {
    expect(changedLineRanges(SAMPLE)).toEqual([
      { startLine: 2, endLine: 2, kind: "modified" },
      { startLine: 11, endLine: 11, kind: "added" },
    ]);
  });

  it("aman untuk diff kosong", () => {
    expect(changedLineRanges("")).toEqual([]);
    expect(diffLineCounts("")).toEqual({ added: 0, removed: 0 });
  });
});
