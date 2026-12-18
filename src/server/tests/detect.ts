/**
 * NEXT-14 (LOCAL-94755A) — deteksi runner test workspace.
 *
 * Modul murni (hanya `Deno.stat`/`Deno.readFile` + `node:path`) supaya bisa
 * diuji tanpa menyalakan server. Deteksi memeriksa root workspace lalu
 * subdirektori satu tingkat (mis. `web/` pada repo ini) untuk manifest yang
 * dikenal:
 *
 * | Bukti                                   | Runner        |
 * | --------------------------------------- | ------------- |
 * | `deno.json` (+ `tasks.test`)            | `deno task test` |
 * | `deno.json` tanpa task test             | `deno test -A`   |
 * | `package.json` + vitest                 | `npm run test`   |
 * | `package.json` + jest                   | `npm run test`   |
 * | `pytest.ini` / `conftest.py` / pyproject | `pytest`        |
 * | `go.mod`                                | `go test ./...`  |
 * | `Cargo.toml`                            | `cargo test`     |
 */
import { join } from "node:path";

export type TestRunnerKind = "deno" | "vitest" | "jest" | "pytest" | "go" | "cargo";

export interface TestRunner {
  /** Stabil antar deteksi: `<kind>:<cwd atau ".">`. */
  id: string;
  kind: TestRunnerKind;
  label: string;
  /** Direktori relatif workspace tempat runner dijalankan ("" = root). */
  cwd: string;
  /** File manifest yang jadi bukti deteksi. */
  manifest: string;
  /** Nama task deno / script npm (kalau ada). */
  task?: string;
  script?: string;
  hasTestScript?: boolean;
}

export interface TestCommand {
  bin: string;
  args: string[];
  /** Direktori relatif workspace ("" = root). */
  cwd: string;
  /** Command line yang ditampilkan di panel Tests. */
  command: string;
}

/** Direktori yang tidak pernah dipindai untuk manifest runner. */
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  "target",
  "vendor",
  "venv",
  "tmp",
]);

function slash(value: string): string {
  return value.replace(/\\/g, "/");
}

async function isFile(path: string): Promise<boolean> {
  const stat = await Deno.stat(path).catch(() => null);
  return !!stat?.isFile;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch {
    return null;
  }
}

/**
 * `deno.json` boleh JSONC (komentar + trailing comma) — parser ini melucuti
 * komentar baris/blok di luar string lalu membuang trailing comma, cukup untuk
 * membaca daftar `tasks`.
 */
export function parseJsoncLoose(text: string): Record<string, unknown> | null {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
      out += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index += 1;
      index += 1;
      continue;
    }
    out += char;
  }
  const cleaned = out.replace(/,(\s*[}\]])/g, "$1");
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function objectKeys(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>);
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function denoRunner(cwd: string, parsed: Record<string, unknown>): TestRunner {
  const tasks = objectKeys(parsed.tasks);
  const task = tasks.find((name) => name === "test") ??
    tasks.find((name) => name.startsWith("test:"));
  return {
    id: `deno:${cwd || "."}`,
    kind: "deno",
    label: task ? `deno task ${task}` : "deno test",
    cwd,
    manifest: "deno.json",
    ...(task ? { task } : {}),
  };
}

function packageRunner(cwd: string, parsed: Record<string, unknown>): TestRunner | null {
  const scripts = (parsed.scripts ?? {}) as Record<string, unknown>;
  const testScript = stringValue(scripts.test).toLowerCase();
  const deps = [
    ...objectKeys(parsed.dependencies),
    ...objectKeys(parsed.devDependencies),
    ...objectKeys(parsed.peerDependencies),
  ];
  const hasVitest = deps.includes("vitest") || testScript.includes("vitest");
  const hasJest = deps.includes("jest") || testScript.includes("jest");
  if (!hasVitest && !hasJest) return null;
  const kind: TestRunnerKind = hasVitest ? "vitest" : "jest";
  const script = stringValue(scripts.test) ? "test" : undefined;
  const name = kind === "vitest" ? "vitest" : "jest";
  return {
    id: `${kind}:${cwd || "."}`,
    kind,
    label: script ? `${name} (npm run ${script})` : `npx ${name}`,
    cwd,
    manifest: "package.json",
    ...(script ? { script } : {}),
    hasTestScript: !!script,
  };
}

async function pytestRunner(dir: string, cwd: string): Promise<TestRunner | null> {
  const markers = ["pytest.ini", "conftest.py", "tox.ini", "setup.cfg", "pyproject.toml"];
  for (const marker of markers) {
    if (!(await isFile(join(dir, marker)))) continue;
    if (marker === "pyproject.toml" || marker === "setup.cfg" || marker === "tox.ini") {
      const text = await readText(join(dir, marker)) ?? "";
      if (!/\[tool\.pytest|\[pytest\]|\[tool:pytest\]/.test(text)) continue;
    }
    return {
      id: `pytest:${cwd || "."}`,
      kind: "pytest",
      label: "pytest",
      cwd,
      manifest: marker,
    };
  }
  return null;
}

async function detectIn(dir: string, cwd: string): Promise<TestRunner[]> {
  const runners: TestRunner[] = [];

  for (const name of ["deno.json", "deno.jsonc"]) {
    if (!(await isFile(join(dir, name)))) continue;
    const text = await readText(join(dir, name));
    const parsed = text ? parseJsoncLoose(text) : null;
    if (!parsed) continue;
    runners.push(denoRunner(cwd, parsed));
    break;
  }

  if (await isFile(join(dir, "package.json"))) {
    const text = await readText(join(dir, "package.json"));
    const parsed = text ? parseJsoncLoose(text) : null;
    const runner = parsed ? packageRunner(cwd, parsed) : null;
    if (runner) runners.push(runner);
  }

  const python = await pytestRunner(dir, cwd);
  if (python) runners.push(python);

  if (await isFile(join(dir, "go.mod"))) {
    runners.push({
      id: `go:${cwd || "."}`,
      kind: "go",
      label: "go test",
      cwd,
      manifest: "go.mod",
    });
  }

  if (await isFile(join(dir, "Cargo.toml"))) {
    runners.push({
      id: `cargo:${cwd || "."}`,
      kind: "cargo",
      label: "cargo test",
      cwd,
      manifest: "Cargo.toml",
    });
  }

  return runners;
}

/** Direktori root + subdirektori satu tingkat (manifest monorepo seperti `web/`). */
async function candidateDirs(root: string): Promise<string[]> {
  const dirs = [""];
  const entries: string[] = [];
  try {
    for await (const entry of Deno.readDir(root)) {
      if (!entry.isDirectory) continue;
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      entries.push(entry.name);
    }
  } catch {
    return dirs;
  }
  entries.sort((a, b) => a.localeCompare(b));
  return [...dirs, ...entries];
}

/** Deteksi semua runner yang mungkin; runner pertama = rekomendasi default. */
export async function detectTestRunners(workspace: string): Promise<TestRunner[]> {
  const root = (workspace ?? "").trim();
  if (!root) return [];
  const stat = await Deno.stat(root).catch(() => null);
  if (!stat?.isDirectory) return [];

  const runners: TestRunner[] = [];
  for (const cwd of await candidateDirs(root)) {
    const dir = cwd ? join(root, cwd) : root;
    for (const runner of await detectIn(dir, slash(cwd))) {
      if (runners.some((item) => item.id === runner.id)) continue;
      runners.push(runner);
    }
  }
  return runners;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

/**
 * Susun command untuk runner + daftar file test (kosong = semua test).
 * `files` relatif terhadap `runner.cwd` — frame yang sama dengan path yang
 * dikeluarkan output test, jadi "run only failed" bisa memakai path apa adanya.
 */
export function buildTestCommand(runner: TestRunner, files: string[] = []): TestCommand {
  const targets = unique(files.map((file) => slash(file).replace(/^\.\//, "")));
  const runAll = targets.length === 0;
  const prefix = runner.cwd ? ["--prefix", runner.cwd] : [];
  let bin = "";
  let args: string[] = [];

  switch (runner.kind) {
    case "deno":
      bin = "deno";
      args = runAll && runner.task ? ["task", runner.task] : ["test", "-A", ...targets];
      break;
    case "vitest":
    case "jest": {
      const name = runner.kind === "vitest" ? "vitest" : "jest";
      if (runner.script) {
        bin = "npm";
        args = [
          ...prefix,
          "run",
          runner.script,
          ...(runAll ? [] : ["--", ...targets]),
        ];
      } else {
        bin = "npx";
        args = name === "vitest" ? ["vitest", "run", ...targets] : ["jest", ...targets];
      }
      if (runner.cwd && bin === "npx") {
        // `npx` tidak punya `--prefix`; kerja di direktori runner lewat `npm exec`.
        bin = "npm";
        args = ["exec", "--prefix", runner.cwd, "--", ...args];
      }
      break;
    }
    case "pytest":
      bin = "pytest";
      args = ["-q", ...targets];
      break;
    case "go":
      bin = "go";
      args = ["test", ...(runAll ? ["./..."] : unique(targets.map(goPackageOf)))];
      break;
    case "cargo":
      bin = "cargo";
      args = ["test", ...targets.map(cargoFilterOf)];
      break;
  }

  return {
    bin,
    args,
    cwd: runner.cwd,
    command: [bin, ...args].join(" "),
  };
}

/** `src/pkg/a_test.go` → `./src/pkg` (paket Go yang harus diuji). */
export function goPackageOf(file: string): string {
  const path = slash(file).replace(/^\.\//, "");
  const index = path.lastIndexOf("/");
  return index < 0 ? "." : `./${path.slice(0, index)}`;
}

/** `tests/t_foo.rs` → `t_foo` (filter nama test cargo). */
export function cargoFilterOf(file: string): string {
  const base = slash(file).replace(/^\.\//, "").split("/").pop() ?? "";
  return base.replace(/\.rs$/i, "");
}
