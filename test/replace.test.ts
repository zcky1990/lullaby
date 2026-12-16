import { deepEqual, equal } from "node:assert/strict";
import { join, relative } from "node:path";
import { replaceInWorkspace } from "../src/fs/replace.ts";

async function makeRoot(prefix: string): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: `vsx6-${prefix}-` });
  return root;
}

Deno.test("replaceInWorkspace replaces literal matches across files (case-insensitive)", async () => {
  const root = await makeRoot("literal");
  await Deno.writeTextFile(join(root, "a.txt"), "alpha beta\nAlpha again\n");
  await Deno.writeTextFile(join(root, "b.txt"), "no match here\n");

  const result = await replaceInWorkspace(root, "alpha", "gamma");

  equal(result.error, undefined);
  equal(result.total, 2);
  equal(result.truncated, false);
  deepEqual(result.files, [{ path: "a.txt", replacements: 2 }]);
  equal(await Deno.readTextFile(join(root, "a.txt")), "gamma beta\ngamma again\n");
  equal(await Deno.readTextFile(join(root, "b.txt")), "no match here\n");
});

Deno.test("replaceInWorkspace honors caseSensitive", async () => {
  const root = await makeRoot("case");
  await Deno.writeTextFile(join(root, "a.txt"), "Alpha alpha ALPHA\n");

  const result = await replaceInWorkspace(root, "Alpha", "X", { caseSensitive: true });

  equal(result.total, 1);
  deepEqual(result.files, [{ path: "a.txt", replacements: 1 }]);
  equal(await Deno.readTextFile(join(root, "a.txt")), "X alpha ALPHA\n");
});

Deno.test("replaceInWorkspace supports regex with capture groups", async () => {
  const root = await makeRoot("regex");
  await Deno.writeTextFile(join(root, "a.ts"), "const a = foo(1);\nconst b = foo(2);\n");

  const result = await replaceInWorkspace(root, "foo\\((\\d)\\)", "bar($1)", { regex: true });

  equal(result.error, undefined);
  equal(result.total, 2);
  equal(await Deno.readTextFile(join(root, "a.ts")), "const a = bar(1);\nconst b = bar(2);\n");
});

Deno.test("replaceInWorkspace treats literal replacement text literally", async () => {
  const root = await makeRoot("literal-dollar");
  await Deno.writeTextFile(join(root, "a.txt"), "price: 10\n");

  await replaceInWorkspace(root, "10", "$&100");

  equal(await Deno.readTextFile(join(root, "a.txt")), "price: $&100\n");
});

Deno.test("replaceInWorkspace limits scope with paths and reports skipped dirty files", async () => {
  const root = await makeRoot("scope");
  await Deno.writeTextFile(join(root, "a.txt"), "todo\n");
  await Deno.writeTextFile(join(root, "b.txt"), "todo\n");

  const scoped = await replaceInWorkspace(root, "todo", "done", { paths: ["b.txt"] });
  equal(scoped.total, 1);
  deepEqual(scoped.files, [{ path: "b.txt", replacements: 1 }]);
  equal(await Deno.readTextFile(join(root, "a.txt")), "todo\n");
  equal(await Deno.readTextFile(join(root, "b.txt")), "done\n");

  await Deno.writeTextFile(join(root, "a.txt"), "todo\n");
  const skipped = await replaceInWorkspace(root, "todo", "done", { skip: ["a.txt"] });
  equal(skipped.total, 0);
  deepEqual(skipped.files, []);
  deepEqual(skipped.skipped, ["a.txt"]);
  equal(await Deno.readTextFile(join(root, "a.txt")), "todo\n");
});

Deno.test("replaceInWorkspace refuses when the search result is truncated", async () => {
  const root = await makeRoot("truncated");
  const content = Array.from({ length: 210 }, (_, index) => `needle ${index}`).join("\n") + "\n";
  await Deno.writeTextFile(join(root, "big.txt"), content);

  const result = await replaceInWorkspace(root, "needle", "pin");

  equal(result.truncated, true);
  equal(result.total, 0);
  deepEqual(result.files, []);
  equal(result.error?.includes("terpotong"), true);
  equal(await Deno.readTextFile(join(root, "big.txt")), content);
});

Deno.test("replaceInWorkspace reports invalid regex and blank query", async () => {
  const root = await makeRoot("errors");
  await Deno.writeTextFile(join(root, "a.txt"), "hello\n");

  const badRegex = await replaceInWorkspace(root, "([", "x", { regex: true });
  equal(badRegex.error?.startsWith("Regex tidak valid"), true);
  equal(badRegex.total, 0);

  const blank = await replaceInWorkspace(root, "   ", "x");
  equal(blank.error !== undefined, true);
  equal(blank.total, 0);
});

Deno.test("replaceInWorkspace cannot touch files outside the workspace", async () => {
  const root = await makeRoot("guard");
  await Deno.writeTextFile(join(root, "in.txt"), "needle\n");
  const outside = await Deno.makeTempFile({ prefix: "vsx6-outside-", suffix: ".txt" });
  await Deno.writeTextFile(outside, "secret needle\n");

  const escape = relative(root, outside);
  const result = await replaceInWorkspace(root, "needle", "pin", { paths: [escape] });

  equal(result.total, 0);
  deepEqual(result.files, []);
  // File di luar workspace tidak boleh tersentuh.
  equal(await Deno.readTextFile(outside), "secret needle\n");

  const inside = await replaceInWorkspace(root, "needle", "pin");
  equal(inside.total, 1);
  equal(await Deno.readTextFile(join(root, "in.txt")), "pin\n");
  equal(await Deno.readTextFile(outside), "secret needle\n");
});
