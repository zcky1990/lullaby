import { describe, expect, it } from "vitest";
import {
  buildFixAllTestsPrompt,
  buildFixTestPrompt,
  collectFailures,
  detectOutputRunner,
  failedTestFiles,
  guessSourceFile,
  parseTestOutput,
  stripAnsi,
} from "@/lib/tests-parse";

/** Output `deno test -A test/` (Deno 2.x) dengan satu test gagal. */
const DENO_OUTPUT = `running 2 tests from ./test/unit.test.ts
adds numbers ... ok (3ms)
handles empty ... FAILED (12ms)
------- output -------
debug line
----- output end --------

=== failures ===

handles empty => ./test/unit.test.ts:42:5
error: AssertionError: Values are not equal.

    [Diff] Actual / Expected

-   0
+   1

    at assert (https://deno.land/std@0.224.0/assert/assert_equals.ts:23:9)
    at file:///repo/test/unit.test.ts:42:5

FAILED | 1 passed | 1 failed (25ms)

error: Test failed
`;

/** Output `npm --prefix web run test` (vitest run, tanpa TTY). */
const VITEST_OUTPUT = ` RUN  v2.1.8 /repo/web

 ✓ src/lib/utils.test.ts (2 tests) 3ms
 ❯ src/lib/foo.test.ts (3 tests | 1 failed) 15ms
   ✓ keeps working
   × returns expected
     → expected 1 to be 2
 ↓ src/lib/skip.test.ts (2 tests | 2 skipped) 1ms

⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯

 FAIL  src/lib/foo.test.ts > returns expected
AssertionError: expected 1 to be 2

 Test Files  1 failed | 2 passed (3)
      Tests  1 failed | 6 passed | 2 skipped (9)
   Duration  1.42s
`;

describe("parseTestOutput: deno", () => {
  const parsed = parseTestOutput(DENO_OUTPUT, "deno");

  it("mengelompokkan hasil per file", () => {
    expect(parsed.files).toHaveLength(1);
    const file = parsed.files[0];
    expect(file.path).toBe("test/unit.test.ts");
    expect(file.status).toBe("failed");
    expect(file.tests).toBe(2);
    expect(file.passed).toBe(1);
    expect(file.failed).toBe(1);
    expect(file.durationMs).toBe(15);
  });

  it("menyimpan detail kegagalan terstruktur", () => {
    const failure = parsed.files[0].failures[0];
    expect(failure.name).toBe("handles empty");
    expect(failure.file).toBe("test/unit.test.ts");
    expect(failure.line).toBe(42);
    expect(failure.message).toContain("AssertionError: Values are not equal.");
    expect(failure.message).toContain("Actual / Expected");
  });

  it("memakai baris ringkasan runner untuk total + durasi", () => {
    expect(parsed.totals.passed).toBe(1);
    expect(parsed.totals.failed).toBe(1);
    expect(parsed.totals.files).toBe(1);
    expect(parsed.totals.failedFiles).toBe(1);
    expect(parsed.totals.durationMs).toBe(25);
    expect(parsed.summaryLine).toBe("FAILED | 1 passed | 1 failed (25ms)");
  });

  it("auto-detect saat kind tidak diberikan", () => {
    expect(detectOutputRunner(DENO_OUTPUT)).toBe("deno");
    expect(parseTestOutput(DENO_OUTPUT).runner).toBe("deno");
  });

  it("deno yang lulus: status passed tanpa kegagalan", () => {
    const ok = parseTestOutput(
      `running 1 test from ./test/a.test.ts\ndoes a thing ... ok (1ms)\n\nok | 1 passed (2ms)\n`,
      "deno",
    );
    expect(ok.files[0].status).toBe("passed");
    expect(ok.totals.failed).toBe(0);
    expect(ok.totals.passed).toBe(1);
    expect(failedTestFiles(ok)).toEqual([]);
  });
});

describe("parseTestOutput: vitest", () => {
  const parsed = parseTestOutput(VITEST_OUTPUT, "vitest");

  it("mengelompokkan hasil per file", () => {
    const paths = parsed.files.map((file) => file.path);
    expect(paths).toEqual([
      "src/lib/utils.test.ts",
      "src/lib/foo.test.ts",
      "src/lib/skip.test.ts",
    ]);
    const failed = parsed.files.find((file) => file.path === "src/lib/foo.test.ts")!;
    expect(failed.status).toBe("failed");
    expect(failed.tests).toBe(3);
    expect(failed.failed).toBe(1);
    expect(failed.passed).toBe(2);
    expect(failed.durationMs).toBe(15);
    const skipped = parsed.files.find((file) => file.path === "src/lib/skip.test.ts")!;
    expect(skipped.skipped).toBe(2);
    expect(skipped.status).toBe("skipped");
  });

  it("mengambil pesan kegagalan dari baris `→`", () => {
    const failed = parsed.files.find((file) => file.path === "src/lib/foo.test.ts")!;
    expect(failed.failures[0].name).toBe("returns expected");
    expect(failed.failures[0].message).toContain("expected 1 to be 2");
  });

  it("total mengikuti baris ringkasan (Tests / Duration)", () => {
    expect(parsed.totals.passed).toBe(6);
    expect(parsed.totals.failed).toBe(1);
    expect(parsed.totals.skipped).toBe(2);
    expect(parsed.totals.durationMs).toBe(1420);
    expect(parsed.totals.failedFiles).toBe(1);
    expect(parsed.summaryLine).toContain("1 failed | 6 passed | 2 skipped");
  });

  it("auto-detect vitest dari output mentah", () => {
    expect(detectOutputRunner(VITEST_OUTPUT)).toBe("vitest");
    expect(parseTestOutput(VITEST_OUTPUT).runner).toBe("vitest");
  });

  it("mengumpulkan error global (AssertionError) untuk banner", () => {
    expect(parsed.errors.some((line) => line.includes("AssertionError"))).toBe(true);
  });
});

describe("parseTestOutput: output aneh", () => {
  it("output kosong tidak melempar", () => {
    const parsed = parseTestOutput("");
    expect(parsed.files).toEqual([]);
    expect(parsed.totals).toMatchObject({ files: 0, passed: 0, failed: 0, skipped: 0 });
  });

  it("melucuti ANSI escape dan prefix `./`", () => {
    const raw = "\u001b[32mrunning 1 test from ./test/b.test.ts\u001b[0m\nt ... ok (1ms)\n";
    expect(stripAnsi(raw)).toContain("running 1 test from ./test/b.test.ts");
    const parsed = parseTestOutput(raw, "deno");
    expect(parsed.files[0].path).toBe("test/b.test.ts");
  });

  it("gagal tanpa pointer tetap menghasilkan entri kegagalan per file", () => {
    const parsed = parseTestOutput(
      "running 1 test from ./test/c.test.ts\nboom ... FAILED (2ms)\n\nFAILED | 0 passed | 1 failed (3ms)\n",
      "deno",
    );
    expect(collectFailures(parsed)).toHaveLength(1);
    expect(failedTestFiles(parsed)).toEqual(["test/c.test.ts"]);
  });

  it("pytest: hasil per file + ringkasan", () => {
    const parsed = parseTestOutput(
      [
        "tests/test_math.py::test_add PASSED",
        "tests/test_math.py::test_sub FAILED",
        "======= 1 failed, 1 passed in 0.12s =======",
      ].join("\n"),
      "pytest",
    );
    expect(parsed.files[0].path).toBe("tests/test_math.py");
    expect(parsed.files[0].status).toBe("failed");
    expect(parsed.totals).toMatchObject({ passed: 1, failed: 1, durationMs: 120 });
  });
});

describe("guessSourceFile", () => {
  it("memetakan file test ke file sumber", () => {
    expect(guessSourceFile("src/lib/foo.test.ts")).toBe("src/lib/foo.ts");
    expect(guessSourceFile("./web/src/App.spec.tsx")).toBe("web/src/App.tsx");
    expect(guessSourceFile("test/unit_test.ts")).toBe("test/unit.ts");
    expect(guessSourceFile("tests/test_math.py")).toBe("tests/math.py");
    expect(guessSourceFile("pkg/server_test.go")).toBe("pkg/server.go");
  });

  it("null bila pola tidak dikenali", () => {
    expect(guessSourceFile("test/unit.ts")).toBeNull();
    expect(guessSourceFile("")).toBeNull();
  });
});

describe("prompt Fix with AI", () => {
  it("memuat file test, file sumber, dan pesan kegagalan", () => {
    const prompt = buildFixTestPrompt({
      file: "src/lib/foo.test.ts",
      failures: [
        { name: "returns expected", message: "expected 1 to be 2", file: "src/lib/foo.test.ts", line: 12 },
      ],
      runner: "vitest",
      command: "npm --prefix web run test",
    });
    expect(prompt).toContain("src/lib/foo.test.ts");
    expect(prompt).toContain("src/lib/foo.ts");
    expect(prompt).toContain("expected 1 to be 2");
    expect(prompt).toContain("returns expected");
    expect(prompt).toContain("read_file");
    expect(prompt).not.toMatch(/^Kerjakan tiket/);
  });

  it("buildFixAllTestsPrompt menggabungkan beberapa file", () => {
    const prompt = buildFixAllTestsPrompt({
      files: [
        { file: "src/a.test.ts", failures: [{ name: "a", message: "boom" }] },
        { file: "src/b.test.ts", failures: [] },
      ],
      runner: "vitest",
    });
    expect(prompt).toContain("src/a.test.ts");
    expect(prompt).toContain("src/b.test.ts");
    expect(prompt).toContain("src/a.ts");
    expect(prompt).toContain("boom");
  });

  it("satu file = prompt per file", () => {
    const prompt = buildFixAllTestsPrompt({
      files: [{ file: "src/a.test.ts", failures: [{ name: "a", message: "boom" }] }],
    });
    expect(prompt).toBe(
      buildFixTestPrompt({ file: "src/a.test.ts", failures: [{ name: "a", message: "boom" }] }),
    );
  });
});
