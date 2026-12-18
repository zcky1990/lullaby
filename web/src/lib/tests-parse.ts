/**
 * NEXT-14 (LOCAL-94755A) — parser output test untuk panel Tests.
 *
 * Modul murni (tanpa React/DOM) supaya bisa diuji vitest dan dipakai ulang:
 *
 *   1. `parseTestOutput` — output mentah runner (Deno / vitest / jest / pytest
 *      / go / cargo) → daftar hasil **per file** + ringkasan.
 *   2. `guessSourceFile` — tebak file sumber yang diuji sebuah file test
 *      (`src/lib/foo.test.ts` → `src/lib/foo.ts`).
 *   3. `buildFixTestPrompt` — prompt Build chat untuk tombol **"Fix with AI"**.
 *
 * Server tidak mem-parse output: ia hanya men-spawn proses dan meng-stream
 * chunk lewat SSE (`src/server/tests/run.ts`), jadi parser ini tetap bisa
 * diuji tanpa Deno.
 */

export type TestRunnerKind = "deno" | "vitest" | "jest" | "pytest" | "go" | "cargo" | "unknown";

export interface TestFailure {
  name: string;
  message: string;
  file?: string;
  line?: number;
}

export interface TestFileResult {
  path: string;
  status: "passed" | "failed" | "skipped";
  durationMs?: number;
  tests: number;
  passed: number;
  failed: number;
  skipped: number;
  failures: TestFailure[];
}

export interface TestRunTotals {
  files: number;
  failedFiles: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs?: number;
}

export interface ParsedTestOutput {
  runner: TestRunnerKind;
  files: TestFileResult[];
  totals: TestRunTotals;
  /** Baris ringkasan dari runner (bila ada), mis. `1 failed | 8 passed (9)`. */
  summaryLine?: string;
  /** Error global (compile error, runner crash, unhandled error). */
  errors: string[];
}

const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;
const MAX_ERRORS = 6;
const MAX_DETAIL_LINES = 16;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}

function normalizePath(value: string): string {
  let path = value.trim().replace(/\\/g, "/");
  path = path.replace(/^file:\/\//i, "");
  while (path.startsWith("./")) path = path.slice(2);
  return path;
}

function milliseconds(value: string | undefined, unit: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return undefined;
  return unit === "s" ? amount * 1000 : amount;
}

function normalizeKind(kind: string | undefined): TestRunnerKind {
  switch ((kind ?? "").toLowerCase()) {
    case "deno":
      return "deno";
    case "vitest":
      return "vitest";
    case "jest":
      return "jest";
    case "pytest":
      return "pytest";
    case "go":
      return "go";
    case "cargo":
      return "cargo";
    default:
      return "unknown";
  }
}

/** Tebak runner dari bentuk output (dipakai bila runner tidak diketahui). */
export function detectOutputRunner(text: string): TestRunnerKind {
  const clean = stripAnsi(text);
  if (/^\s*Test Files\s+/m.test(clean) || /^\s*Test Suites:\s+/m.test(clean)) {
    return /^\s*Test Suites:\s+/m.test(clean) ? "jest" : "vitest";
  }
  if (/^\s*running \d+ tests? from /m.test(clean)) return "deno";
  if (/^(ok|FAILED) \| /m.test(clean)) return "deno";
  if (/=+ test session starts =+/.test(clean)) return "pytest";
  if (/^test result: (ok|FAILED)/m.test(clean)) return "cargo";
  if (/^(ok|FAIL|\?)\s+\S+\s+[\d.]+s$/m.test(clean) || /^=== RUN\s+/m.test(clean)) return "go";
  if (/(^|\n)\s*FAIL\s+\S+\.(test|spec)\.[cm]?[jt]sx?(?:\s|$)/.test(clean)) return "jest";
  return "unknown";
}

function emptyFile(path: string): TestFileResult {
  return { path, status: "passed", tests: 0, passed: 0, failed: 0, skipped: 0, failures: [] };
}

function finishFile(file: TestFileResult): TestFileResult {
  if (file.failed > 0 || file.failures.length > 0) file.status = "failed";
  else if (file.tests > 0 && file.skipped >= file.tests) file.status = "skipped";
  return file;
}

interface Bucket {
  files: Map<string, TestFileResult>;
  errors: string[];
}

function ensureFile(bucket: Bucket, path: string): TestFileResult {
  let file = bucket.files.get(path);
  if (!file) {
    file = emptyFile(path);
    bucket.files.set(path, file);
  }
  return file;
}

function pushError(bucket: Bucket, line: string): void {
  const text = line.trim();
  if (!text || bucket.errors.includes(text) || bucket.errors.length >= MAX_ERRORS) return;
  bucket.errors.push(text);
}

// ---------------------------------------------------------------------------
// Deno (`running N tests from ./path`, `name ... ok (1ms)`, `FAILED | 1 passed`)
// ---------------------------------------------------------------------------
const DENO_RUNNING = /^running \d+ tests? from (.+)$/;
const DENO_RESULT = /^(.+?)\s+\.\.\.\s+(ok|FAILED|ignored)(?:\s+\(([\d.]+)(ms|s)\))?$/;
const DENO_POINTER = /^(.+?)\s+=>\s+(\S+):(\d+):(\d+)$/;
const DENO_SUMMARY = /^(ok|FAILED) \| (.+?)\s+\(([\d.]+)(ms|s)\)$/;

function parseDeno(bucket: Bucket, lines: string[]): {
  summaryLine?: string;
  durationMs?: number;
  counts?: { passed: number; failed: number; skipped: number };
} {
  let currentFile = "";
  let collecting: TestFailure | null = null;
  let detailLines: string[] = [];
  let detailBlank = 0;

  const flushDetail = () => {
    if (!collecting) return;
    const message = detailLines.join("\n").trim();
    if (message) collecting.message = collecting.message ? `${collecting.message}\n${message}` : message;
    collecting = null;
    detailLines = [];
    detailBlank = 0;
  };

  let summaryLine: string | undefined;
  let durationMs: number | undefined;
  let counts: { passed: number; failed: number; skipped: number } | undefined;

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const trimmed = line.trim();

    const running = DENO_RUNNING.exec(trimmed);
    if (running) {
      flushDetail();
      currentFile = normalizePath(running[1]);
      ensureFile(bucket, currentFile);
      continue;
    }

    const pointer = DENO_POINTER.exec(trimmed);
    if (pointer) {
      flushDetail();
      const name = pointer[1].trim();
      const path = normalizePath(pointer[2]);
      const file = ensureFile(bucket, path);
      let failure = file.failures.find((item) => item.name === name);
      if (!failure) {
        failure = { name, message: "", file: path };
        file.failures.push(failure);
        file.failed += 1;
      }
      failure.file = path;
      failure.line = Number(pointer[3]);
      file.status = "failed";
      collecting = failure;
      continue;
    }

    const summary = DENO_SUMMARY.exec(trimmed);
    if (summary) {
      flushDetail();
      summaryLine = trimmed;
      durationMs = milliseconds(summary[3], summary[4]);
      const passed = /(\d+) passed/.exec(summary[2]);
      const failed = /(\d+) failed/.exec(summary[2]);
      const ignored = /(\d+) ignored/.exec(summary[2]);
      counts = {
        passed: passed ? Number(passed[1]) : 0,
        failed: failed ? Number(failed[1]) : 0,
        skipped: ignored ? Number(ignored[1]) : 0,
      };
      continue;
    }

    if (collecting) {
      if (trimmed === "") {
        detailBlank += 1;
        if (detailBlank >= 2) flushDetail();
        else detailLines.push("");
        continue;
      }
      if (detailLines.length >= MAX_DETAIL_LINES) {
        flushDetail();
        continue;
      }
      detailBlank = 0;
      detailLines.push(line.replace(/^\s{2,}/, ""));
      continue;
    }

    const result = DENO_RESULT.exec(trimmed);
    if (result) {
      const name = result[1].trim();
      const verdict = result[2];
      const duration = milliseconds(result[3], result[4]);
      const path = currentFile || "(unknown)";
      const file = ensureFile(bucket, path);
      file.tests += 1;
      if (duration !== undefined) file.durationMs = (file.durationMs ?? 0) + duration;
      if (verdict === "FAILED") {
        file.failed += 1;
        file.status = "failed";
        if (!file.failures.some((item) => item.name === name)) {
          file.failures.push({ name, message: "", file: path });
        }
      } else if (verdict === "ignored") {
        file.skipped += 1;
      } else {
        file.passed += 1;
      }
      continue;
    }

    if (/^(error|Error):\s/.test(trimmed)) pushError(bucket, trimmed);
  }
  flushDetail();
  return { summaryLine, durationMs, counts };
}

// ---------------------------------------------------------------------------
// vitest / jest
// ---------------------------------------------------------------------------
const JS_FILE_LINE =
  /^([\u2713\u2714\u00d7\u2717\u2715\u276f\u21e9\u2193\u221a])\s+(.+?)\s+\(([^)]*)\)(?:\s+([\d.]+)(ms|s))?$/;
const JS_TEST_LINE = /^[\s\u00a0]*([\u2713\u2714\u00d7\u2717\u2715\u2193\u221a])\s+(.+?)(?:\s+(\d+)ms)?$/;
const JS_JEST_FILE = /^(PASS|FAIL)\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)\s*(?:\(([\d.]+)\s*s\))?$/;
const JS_SUMMARY_FILES = /^Test Files\s+(.+?)(?:\s+\((\d+)\))?$/;
const JS_SUMMARY_TESTS = /^Tests:?\s+(.+)$/;

function parseJsTests(bucket: Bucket, lines: string[]): {
  summaryLine?: string;
  durationMs?: number;
  counts?: { passed: number; failed: number; skipped: number };
} {
  let currentFile: TestFileResult | null = null;
  let lastFailure: TestFailure | null = null;
  let summaryLine: string | undefined;
  let durationMs: number | undefined;
  let counts: { passed: number; failed: number; skipped: number } | undefined;

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const trimmed = line.trim();

    const jestFile = JS_JEST_FILE.exec(trimmed);
    if (jestFile) {
      const file = ensureFile(bucket, normalizePath(jestFile[2]));
      currentFile = file;
      file.tests += 1;
      if (jestFile[1] === "FAIL") file.status = "failed";
      if (jestFile[3] !== undefined) file.durationMs = Number(jestFile[3]) * 1000;
      continue;
    }

    if (line.startsWith(" ")) {
      const fileMatch = JS_FILE_LINE.exec(trimmed);
      if (fileMatch) {
        const file = ensureFile(bucket, normalizePath(fileMatch[2]));
        const inner = fileMatch[3] ?? "";
        const totalMatch = /(\d+)\s+tests?/.exec(inner);
        const failedMatch = /(\d+)\s+failed/.exec(inner);
        const skippedMatch = /(\d+)\s+(?:skipped|todo)/.exec(inner);
        const total = totalMatch ? Number(totalMatch[1]) : 0;
        const failed = failedMatch ? Number(failedMatch[1]) : 0;
        const skipped = skippedMatch ? Number(skippedMatch[1]) : 0;
        file.tests = Math.max(file.tests, total);
        file.failed = Math.max(file.failed, failed);
        file.skipped = Math.max(file.skipped, skipped);
        file.passed = Math.max(file.passed, total - failed - skipped);
        if (failed > 0) file.status = "failed";
        if (fileMatch[4] !== undefined) {
          file.durationMs = milliseconds(fileMatch[4], fileMatch[5]);
        }
        currentFile = file;
        lastFailure = null;
        continue;
      }
      const testMatch = JS_TEST_LINE.exec(line);
      if (testMatch && currentFile) {
        const symbol = testMatch[1];
        const name = testMatch[2].trim();
        if (symbol === "\u00d7" || symbol === "\u2717" || symbol === "\u2715") {
          const failure: TestFailure = { name, message: "", file: currentFile.path };
          currentFile.failures.push(failure);
          currentFile.status = "failed";
          currentFile.failed = Math.max(currentFile.failed, 1);
          lastFailure = failure;
        } else if (symbol === "\u2193") {
          currentFile.skipped += 1;
          lastFailure = null;
        } else {
          lastFailure = null;
        }
        continue;
      }
      if (/^[\u2192\u21d2\u279c]/.test(trimmed) && lastFailure) {
        const message = trimmed.replace(/^[\u2192\u21d2\u279c]\s*/, "");
        lastFailure.message = lastFailure.message
          ? `${lastFailure.message}\n${message}`
          : message;
        continue;
      }
    }

    const filesSummary = JS_SUMMARY_FILES.exec(trimmed);
    if (filesSummary) {
      summaryLine = trimmed;
      continue;
    }
    const testsSummary = JS_SUMMARY_TESTS.exec(trimmed);
    if (testsSummary) {
      summaryLine = summaryLine ? `${summaryLine} · ${trimmed}` : trimmed;
      const failed = /(\d+)\s+failed/.exec(testsSummary[1]);
      const passed = /(\d+)\s+passed/.exec(testsSummary[1]);
      const skipped = /(\d+)\s+(?:skipped|todo)/.exec(testsSummary[1]);
      counts = {
        passed: passed ? Number(passed[1]) : 0,
        failed: failed ? Number(failed[1]) : 0,
        skipped: skipped ? Number(skipped[1]) : 0,
      };
      continue;
    }
    const duration = /^Duration\s+([\d.]+)(ms|s)/.exec(trimmed);
    if (duration) {
      durationMs = milliseconds(duration[1], duration[2]);
      continue;
    }
    if (/^(?:[A-Za-z]*Error):\s/.test(trimmed)) pushError(bucket, trimmed);
  }

  return { summaryLine, durationMs, counts };
}

// ---------------------------------------------------------------------------
// pytest / go / cargo (ringkas: per file + ringkasan)
// ---------------------------------------------------------------------------
function parseGeneric(bucket: Bucket, lines: string[]): {
  summaryLine?: string;
  durationMs?: number;
  counts?: { passed: number; failed: number; skipped: number };
} {
  let summaryLine: string | undefined;
  let durationMs: number | undefined;
  let counts: { passed: number; failed: number; skipped: number } | undefined;

  for (const raw of lines) {
    const trimmed = raw.trim();
    const pytestResult = /^(\S+\.py)::(\S+)\s+(PASSED|FAILED|ERROR|SKIPPED)/.exec(trimmed);
    if (pytestResult) {
      const file = ensureFile(bucket, normalizePath(pytestResult[1]));
      file.tests += 1;
      if (pytestResult[3] === "PASSED") file.passed += 1;
      else if (pytestResult[3] === "SKIPPED") file.skipped += 1;
      else {
        file.failed += 1;
        file.status = "failed";
        file.failures.push({ name: pytestResult[2], message: "", file: file.path });
      }
      continue;
    }
    const pytestSummary = /^=+ (.+?) in ([\d.]+)s =+$/.exec(trimmed);
    if (pytestSummary) {
      summaryLine = pytestSummary[1];
      durationMs = Number(pytestSummary[2]) * 1000;
      const failed = /(\d+) failed/.exec(pytestSummary[1]);
      const passed = /(\d+) passed/.exec(pytestSummary[1]);
      const skipped = /(\d+) skipped/.exec(pytestSummary[1]);
      counts = {
        passed: passed ? Number(passed[1]) : 0,
        failed: failed ? Number(failed[1]) : 0,
        skipped: skipped ? Number(skipped[1]) : 0,
      };
      continue;
    }
    const goPackage = /^(ok|FAIL|---)\s+(\S+)\s+([\d.]+)s/.exec(trimmed);
    if (goPackage) {
      const file = ensureFile(bucket, normalizePath(goPackage[2]));
      file.tests += 1;
      if (goPackage[1] === "ok") file.passed += 1;
      else if (goPackage[1] === "FAIL") {
        file.failed += 1;
        file.status = "failed";
      }
      if (!durationMs) durationMs = Number(goPackage[3]) * 1000;
      continue;
    }
    const goTest = /^--- (PASS|FAIL|SKIP): (\S+)/.exec(trimmed);
    if (goTest && bucket.files.size > 0) {
      const file = [...bucket.files.values()][bucket.files.size - 1];
      if (goTest[1] === "FAIL") {
        file.failed += 1;
        file.status = "failed";
        file.failures.push({ name: goTest[2], message: "", file: file.path });
      }
      continue;
    }
    const cargoResult = /^test (.+?) \.\.\. (ok|FAILED|ignored)/.exec(trimmed);
    if (cargoResult) {
      const file = ensureFile(bucket, "(cargo)");
      file.tests += 1;
      if (cargoResult[2] === "ok") file.passed += 1;
      else if (cargoResult[2] === "ignored") file.skipped += 1;
      else {
        file.failed += 1;
        file.status = "failed";
        file.failures.push({ name: cargoResult[1], message: "", file: "(cargo)" });
      }
      continue;
    }
    const cargoSummary = /^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored/.exec(
      trimmed,
    );
    if (cargoSummary) {
      summaryLine = trimmed;
      counts = {
        passed: Number(cargoSummary[1]),
        failed: Number(cargoSummary[2]),
        skipped: Number(cargoSummary[3]),
      };
      continue;
    }
    if (/^(?:[A-Za-z]*Error):\s/.test(trimmed)) pushError(bucket, trimmed);
  }

  return { summaryLine, durationMs, counts };
}

/**
 * Output mentah runner → hasil per file + ringkasan.
 *
 * `kind` boleh `undefined` (auto-detect dari bentuk output). Output yang tidak
 * dikenali tetap menghasilkan `errors`/`summaryLine` kosong tanpa melempar.
 */
export function parseTestOutput(output: string, kind?: string): ParsedTestOutput {
  const clean = stripAnsi(output ?? "");
  const lines = clean.split(/\r?\n/);
  const bucket: Bucket = { files: new Map(), errors: [] };

  let runner = normalizeKind(kind);
  if (runner === "unknown") runner = detectOutputRunner(clean);

  const parsed = runner === "deno"
    ? parseDeno(bucket, lines)
    : runner === "vitest" || runner === "jest"
    ? parseJsTests(bucket, lines)
    : parseGeneric(bucket, lines);

  const files = [...bucket.files.values()].map(finishFile);
  const derived = files.reduce(
    (acc, file) => ({
      passed: acc.passed + file.passed,
      failed: acc.failed + file.failed,
      skipped: acc.skipped + file.skipped,
    }),
    { passed: 0, failed: 0, skipped: 0 },
  );

  const totals: TestRunTotals = {
    files: files.length,
    failedFiles: files.filter((file) => file.status === "failed").length,
    passed: parsed.counts ? parsed.counts.passed : derived.passed,
    failed: parsed.counts ? parsed.counts.failed : derived.failed,
    skipped: parsed.counts ? parsed.counts.skipped : derived.skipped,
    ...(parsed.durationMs !== undefined ? { durationMs: parsed.durationMs } : {}),
  };

  return {
    runner,
    files,
    totals,
    ...(parsed.summaryLine ? { summaryLine: parsed.summaryLine } : {}),
    errors: bucket.errors,
  };
}

/** Semua kegagalan lintas file (dipakai tombol "Fix all failed tests"). */
export function collectFailures(parsed: ParsedTestOutput): TestFailure[] {
  return parsed.files.flatMap((file) =>
    file.failures.length > 0
      ? file.failures
      : file.status === "failed"
      ? [{ name: file.path, message: "", file: file.path }]
      : []
  );
}

/** File test yang gagal (untuk "run only failed"). */
export function failedTestFiles(parsed: ParsedTestOutput): string[] {
  return parsed.files.filter((file) => file.status === "failed").map((file) => file.path);
}

// ---------------------------------------------------------------------------
// "Fix with AI"
// ---------------------------------------------------------------------------
const JS_TEST_SUFFIX = /[._](?:test|spec)\.([cm]?[jt]sx?)$/i;
const NATIVE_TEST_SUFFIX = /_test\.(go|py|rb|rs)$/i;
const JAVA_TEST_SUFFIX = /Test\.(java|kt)$/;

/**
 * Tebak file sumber yang diuji sebuah file test.
 *
 * `src/lib/foo.test.ts` → `src/lib/foo.ts`, `test/foo_test.ts` → `test/foo.ts`,
 * `tests/test_foo.py` → `tests/foo.py`. `null` bila pola tidak dikenali.
 */
export function guessSourceFile(testPath: string): string | null {
  const path = normalizePath(testPath);
  if (!path) return null;
  const js = JS_TEST_SUFFIX.exec(path);
  if (js) return path.replace(JS_TEST_SUFFIX, `.${js[1]}`);
  const native = NATIVE_TEST_SUFFIX.exec(path);
  if (native) return path.replace(NATIVE_TEST_SUFFIX, `.${native[1]}`);
  const java = JAVA_TEST_SUFFIX.exec(path);
  if (java) return path.replace(JAVA_TEST_SUFFIX, `.${java[1]}`);
  const base = path.split("/").pop() ?? "";
  if (base.startsWith("test_")) {
    return path.replace(/test_[^/]+$/, base.slice("test_".length));
  }
  return null;
}

const MAX_PROMPT_CHARS = 12_000;
const MAX_FAILURE_MESSAGE = 1_500;

function clip(text: string, max: number): string {
  const trimmed = (text ?? "").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1))}…`;
}

export interface FixTestPromptInput {
  /** File test yang gagal (path relatif workspace). */
  file: string;
  /** Kegagalan di file itu (boleh kosong → pakai ringkasan status). */
  failures: TestFailure[];
  runner?: string;
  command?: string;
}

/**
 * Prompt Build chat untuk tombol **"Fix with AI"**.
 *
 * Sengaja tidak diawali `Kerjakan tiket <KEY>:` supaya server tidak mengira ini
 * run tiket (pola yang sama dengan `lib/pr-inbox.buildFailedChecksPrompt`).
 */
export function buildFixTestPrompt(input: FixTestPromptInput): string {
  const file = normalizePath(input.file);
  const source = guessSourceFile(file);
  const lines: string[] = [
    `Perbaiki test yang gagal di ${file}${input.runner ? ` (runner: ${input.runner})` : ""}.`,
    "",
    `File test: ${file}`,
  ];
  if (source) lines.push(`File sumber terkait: ${source}`);
  if (input.command) lines.push(`Command: ${input.command}`);

  const failures = input.failures.filter((failure) => failure.name || failure.message);
  if (failures.length > 0) {
    lines.push("", `Kegagalan (${failures.length}):`);
    failures.slice(0, 10).forEach((failure, index) => {
      const location = failure.line ? `${file}:${failure.line}` : file;
      lines.push(`${index + 1}. ${failure.name || "(tanpa nama)"} — ${location}`);
      const message = clip(failure.message, MAX_FAILURE_MESSAGE);
      if (message) {
        lines.push("   ```");
        lines.push(...message.split("\n").map((line) => `   ${line}`));
        lines.push("   ```");
      }
    });
  }

  lines.push(
    "",
    "Langkah:",
    `1. Baca file test ${file} dan file sumbernya dengan tool read_file.`,
    ...(source
      ? []
      : ["   Nama file sumber tidak bisa ditebak dari nama test — pakai search_files."]),
    "2. Cari akar masalahnya di kode sumber (bukan dengan menghapus/melunakkan test).",
    "3. Perbaiki di workspace project ini, lalu jalankan ulang test lewat panel Tests.",
    "4. Jelaskan singkat apa yang kamu ubah.",
  );

  return clip(lines.join("\n"), MAX_PROMPT_CHARS);
}

export interface FixAllTestsPromptInput {
  files: Array<{ file: string; failures: TestFailure[] }>;
  runner?: string;
  command?: string;
}

/** Prompt Build chat untuk tombol **"Fix failed tests with AI"** (banyak file). */
export function buildFixAllTestsPrompt(input: FixAllTestsPromptInput): string {
  const entries = input.files.filter((entry) => entry.file);
  if (entries.length === 0) return "";
  if (entries.length === 1) {
    return buildFixTestPrompt({
      file: entries[0].file,
      failures: entries[0].failures,
      runner: input.runner,
      command: input.command,
    });
  }

  const lines: string[] = [
    `Perbaiki ${entries.length} file test yang gagal berikut${
      input.runner ? ` (runner: ${input.runner})` : ""
    }.`,
    "",
  ];
  if (input.command) lines.push(`Command: ${input.command}`, "");

  entries.forEach((entry, index) => {
    const file = normalizePath(entry.file);
    const source = guessSourceFile(file);
    lines.push(`## ${index + 1}. ${file}`);
    if (source) lines.push(`File sumber terkait: ${source}`);
    const failures = entry.failures.filter((failure) => failure.name || failure.message);
    if (failures.length === 0) {
      lines.push("(tidak ada detail kegagalan — baca file test-nya)");
    } else {
      failures.slice(0, 5).forEach((failure, failureIndex) => {
        lines.push(
          `${failureIndex + 1}) ${failure.name || "(tanpa nama)"}${
            failure.line ? ` — ${file}:${failure.line}` : ""
          }`,
        );
        const message = clip(failure.message, 800);
        if (message) {
          lines.push("   ```");
          lines.push(...message.split("\n").map((line) => `   ${line}`));
          lines.push("   ```");
        }
      });
    }
    lines.push("");
  });

  lines.push(
    "Langkah: baca tiap file test + file sumbernya dengan read_file (pakai search_files bila " +
      "nama file sumber tidak bisa ditebak), cari akar masalahnya di kode sumber (jangan " +
      "menghapus/melunakkan test), perbaiki di workspace project ini, lalu jalankan ulang test " +
      "lewat panel Tests dan jelaskan singkat apa yang kamu ubah.",
  );

  return clip(lines.join("\n"), MAX_PROMPT_CHARS);
}
