import { equal, ok } from "node:assert/strict";
import {
  buildTestCommand,
  cargoFilterOf,
  detectTestRunners,
  goPackageOf,
  parseJsoncLoose,
  type TestRunner,
} from "../src/server/tests/detect.ts";
import { matchTestsRoute } from "../src/server/routes/tests.ts";

/**
 * NEXT-14 (LOCAL-94755A) — deteksi runner Test Explorer.
 *
 * Fixture ditulis ke direktori temp supaya tidak bergantung isi repo (repo ini
 * sendiri punya `deno.json` + `web/package.json`, jadi ada test terpisah yang
 * memeriksa keduanya terdeteksi).
 */
async function withTempWorkspace(
  files: Record<string, string>,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "lullaby-tests-" });
  try {
    for (const [path, content] of Object.entries(files)) {
      const full = `${root}/${path}`;
      const index = full.lastIndexOf("/");
      await Deno.mkdir(full.slice(0, index), { recursive: true });
      await Deno.writeTextFile(full, content);
    }
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const DENO_JSON_WITH_TASK = JSON.stringify({
  tasks: { test: "deno test -A test/", build: "echo b" },
});

// JSONC: komentar baris + blok + trailing comma.
const DENO_JSON_NO_TASK = [
  "// komentar",
  "{",
  "  /* blok */",
  '  "tasks": {',
  '    "dev": "x",',
  "  },",
  "}",
].join("\n");

const WEB_PACKAGE_JSON = JSON.stringify({
  name: "web",
  scripts: { test: "vitest run" },
  devDependencies: { vitest: "^5.0.5" },
});

const JEST_PACKAGE_JSON = JSON.stringify({
  name: "app",
  devDependencies: { jest: "^29.0.0" },
});

const NO_TEST_PACKAGE_JSON = JSON.stringify({
  name: "x",
  scripts: { dev: "vite" },
});

Deno.test("detect: deno.json dengan task test → `deno task test`", async () => {
  await withTempWorkspace({ "deno.json": DENO_JSON_WITH_TASK }, async (root) => {
    const runners = await detectTestRunners(root);
    equal(runners.length, 1);
    equal(runners[0].kind, "deno");
    equal(runners[0].task, "test");
    equal(runners[0].label, "deno task test");
    equal(buildTestCommand(runners[0]).command, "deno task test");
  });
});

Deno.test("detect: deno.json tanpa task test → `deno test -A`", async () => {
  await withTempWorkspace({ "deno.json": DENO_JSON_NO_TASK }, async (root) => {
    const runners = await detectTestRunners(root);
    equal(runners[0].kind, "deno");
    equal(runners[0].task, undefined);
    equal(buildTestCommand(runners[0]).command, "deno test -A");
    // Per file: path diteruskan apa adanya (tanpa prefix `./`).
    const one = buildTestCommand(runners[0], ["./test/unit.test.ts"]);
    equal(one.command, "deno test -A test/unit.test.ts");
  });
});

Deno.test("detect: vitest di subdirektori → `npm --prefix`", async () => {
  await withTempWorkspace({ "web/package.json": WEB_PACKAGE_JSON }, async (root) => {
    const runners = await detectTestRunners(root);
    equal(runners.length, 1);
    equal(runners[0].kind, "vitest");
    equal(runners[0].cwd, "web");
    const all = buildTestCommand(runners[0]);
    equal(all.command, "npm --prefix web run test");
    equal(all.cwd, "web");
    const one = buildTestCommand(runners[0], ["src/lib/foo.test.ts"]);
    equal(one.command, "npm --prefix web run test -- src/lib/foo.test.ts");
  });
});

Deno.test("detect: jest tanpa script test → `npx jest`", async () => {
  await withTempWorkspace({ "package.json": JEST_PACKAGE_JSON }, async (root) => {
    const runners = await detectTestRunners(root);
    equal(runners[0].kind, "jest");
    equal(buildTestCommand(runners[0]).command, "npx jest");
    const one = buildTestCommand(runners[0], ["src/a.test.ts"]);
    equal(one.command, "npx jest src/a.test.ts");
  });
});

Deno.test("detect: pytest", async () => {
  await withTempWorkspace({ "pytest.ini": "[pytest]\n" }, async (root) => {
    const runners = await detectTestRunners(root);
    equal(runners[0].kind, "pytest");
    equal(buildTestCommand(runners[0]).command, "pytest -q");
    const one = buildTestCommand(runners[0], ["tests/test_a.py"]);
    equal(one.command, "pytest -q tests/test_a.py");
  });
});

Deno.test("detect: go", async () => {
  await withTempWorkspace({ "go.mod": "module example.com/app\n" }, async (root) => {
    const runners = await detectTestRunners(root);
    equal(runners[0].kind, "go");
    equal(buildTestCommand(runners[0]).command, "go test ./...");
    const one = buildTestCommand(runners[0], ["pkg/server_test.go"]);
    equal(one.command, "go test ./pkg");
    equal(goPackageOf("main_test.go"), ".");
  });
});

Deno.test("detect: cargo", async () => {
  const cargo = '[package]\nname = "x"\n';
  await withTempWorkspace({ "Cargo.toml": cargo }, async (root) => {
    const runners = await detectTestRunners(root);
    equal(runners[0].kind, "cargo");
    equal(buildTestCommand(runners[0]).command, "cargo test");
    const one = buildTestCommand(runners[0], ["tests/e2e_test.rs"]);
    equal(one.command, "cargo test e2e_test");
    equal(cargoFilterOf("tests/e2e_test.rs"), "e2e_test");
  });
});

Deno.test("detect: package.json tanpa framework test diabaikan", async () => {
  const files = { "package.json": NO_TEST_PACKAGE_JSON };
  await withTempWorkspace(files, async (root) => {
    equal((await detectTestRunners(root)).length, 0);
  });
});

Deno.test("detect: workspace tanpa manifest / path kosong", async () => {
  await withTempWorkspace({ "readme.md": "hi" }, async (root) => {
    equal((await detectTestRunners(root)).length, 0);
  });
  equal((await detectTestRunners("")).length, 0);
});

Deno.test("detect: repo ini punya `deno task test` + vitest di web/", async () => {
  const runners = await detectTestRunners(Deno.cwd());
  const deno = runners.find((runner) => runner.kind === "deno");
  ok(deno, "runner deno tidak terdeteksi di root repo");
  equal(buildTestCommand(deno).command, "deno task test");
  const vitest = runners.find((runner) => runner.kind === "vitest");
  ok(vitest, "runner vitest tidak terdeteksi di web/");
  equal(vitest.cwd, "web");
  equal(buildTestCommand(vitest).command, "npm --prefix web run test");
});

Deno.test("parseJsoncLoose: komentar + trailing comma", () => {
  const text = [
    "{",
    "  // komentar baris",
    '  "tasks": {',
    '    "test": "deno test -A test/", /* blok */',
    "  },",
    '  "url": "https://example.com/a//b",',
    "}",
  ].join("\n");
  const parsed = parseJsoncLoose(text);
  ok(parsed);
  equal(parsed.tasks !== undefined, true);
  equal((parsed as { url: string }).url, "https://example.com/a//b");
});

Deno.test("route: path tests dikenali", () => {
  equal(matchTestsRoute("/api/projects/abc/tests")?.kind, "state");
  equal(matchTestsRoute("/api/projects/abc/tests/run")?.kind, "run");
  equal(matchTestsRoute("/api/projects/abc/tests/cancel")?.kind, "cancel");
  equal(matchTestsRoute("/api/projects/abc/files"), null);
});

Deno.test("buildTestCommand: runner deno per file mengabaikan task", () => {
  const runner: TestRunner = {
    id: "deno:.",
    kind: "deno",
    label: "deno task test",
    cwd: "",
    manifest: "deno.json",
    task: "test",
  };
  const one = buildTestCommand(runner, ["test/a.test.ts", "test/a.test.ts"]);
  equal(one.command, "deno test -A test/a.test.ts");
});
