import { equal, ok } from "node:assert/strict";
import { newFileDiff } from "../src/server/routes/git-file-view.ts";
import { changedLineRanges, parseUnifiedDiff } from "../web/src/lib/git-hunks.ts";

/**
 * VSX-8 (LOCAL-EC43A3) — diff `new file` sintetis untuk file untracked.
 *
 * Endpoint `git/file-view` memakai diff ini supaya file untracked tetap punya
 * penanda gutter (semua baris = added) walau `git diff` tidak menghasilkan apa
 * pun untuk file yang belum di-index.
 */
Deno.test("git-file-view: diff sintetis file untracked terbaca parser", () => {
  const diff = newFileDiff("src/baru.ts", "const a = 1;\nconst b = 2;\n");
  const parsed = parseUnifiedDiff(diff);
  equal(parsed.isNewFile, true);
  equal(parsed.hunks.length, 1);
  equal(parsed.hunks[0].newStart, 1);
  equal(parsed.hunks[0].newLines, 2);
  equal(parsed.hunks[0].lines.length, 2);

  const ranges = changedLineRanges(diff);
  equal(ranges.length, 1);
  equal(ranges[0].kind, "added");
  equal(ranges[0].startLine, 1);
  equal(ranges[0].endLine, 2);
});

Deno.test("git-file-view: file kosong / hanya newline tidak punya diff", () => {
  equal(newFileDiff("kosong.ts", ""), "");
  equal(newFileDiff("kosong.ts", "\n"), "");
  const satuBaris = newFileDiff("a.ts", "x");
  ok(satuBaris.includes("@@ -0,0 +1,1 @@"));
  ok(satuBaris.includes("\n+x\n"));
  equal(changedLineRanges(satuBaris).length, 1);
});
