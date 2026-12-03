import { equal, ok } from "node:assert/strict";
import { patchPaths, patchScopeError } from "../src/server/git-patch.ts";

const SAMPLE = [
  "diff --git a/web/src/app.ts b/web/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/web/src/app.ts",
  "+++ b/web/src/app.ts",
  "@@ -1,3 +1,3 @@",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "@@ -10,3 +10,4 @@",
  " const c = 4;",
  "+const d = 5;",
  " const e = 6;",
  "",
].join("\n");

Deno.test("git-patch: patchPaths membaca header a/ b/ dan /dev/null", () => {
  equal(patchPaths(SAMPLE).every((path) => path === "web/src/app.ts"), true);

  const created = [
    "diff --git a/baru.txt b/baru.txt",
    "--- /dev/null",
    "+++ b/baru.txt",
    "@@ -0,0 +1 @@",
  ];
  const paths = patchPaths(created.join("\n"));
  equal(paths.includes("/dev/null"), true);
  equal(paths.includes("baru.txt"), true);

  const quoted = patchPaths('diff --git "a/pa th.txt" "b/pa th.txt"');
  equal(quoted.length, 2);
  equal(quoted[0], "pa th.txt");
  equal(quoted[1], "pa th.txt");
});

Deno.test("git-patch: patchScopeError hanya menerima satu file + hunk", () => {
  equal(patchScopeError(SAMPLE, "web/src/app.ts"), null);
  equal(patchScopeError(SAMPLE, "./web/src/app.ts"), null);

  const other = patchScopeError(SAMPLE, "web/src/lain.ts");
  ok(other && /file lain/.test(other), `expected mismatch error, got ${other}`);

  equal(patchScopeError("not a patch", "web/src/app.ts"), "Patch tidak memuat hunk.");

  const twoFiles = [
    SAMPLE,
    "diff --git a/web/src/b.ts b/web/src/b.ts",
    "--- a/web/src/b.ts",
    "+++ b/web/src/b.ts",
    "@@ -1 +1 @@",
    "-x",
    "+y",
  ].join("\n");
  const mixed = patchScopeError(twoFiles, "web/src/app.ts");
  ok(mixed && /web\/src\/b\.ts/.test(mixed), `expected multi-file error, got ${mixed}`);

  const traversal = [
    "diff --git a/../evil.ts b/../evil.ts",
    "--- a/../evil.ts",
    "+++ b/../evil.ts",
    "@@ -1 +1 @@",
    "-x",
    "+y",
  ].join("\n");
  ok(patchScopeError(traversal, "web/src/app.ts"));
});
