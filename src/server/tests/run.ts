/**
 * NEXT-14 (LOCAL-94755A) — menjalankan test workspace + streaming output.
 *
 * Proses test di-spawn sekali per project (menjalankan yang kedua saat masih
 * ada yang aktif ditolak). Output di-stream lewat SSE yang sudah ada:
 *
 * - `tests.output`   `{ projectId, runId, chunk }` — potongan stdout/stderr.
 * - `tests.finished` `{ projectId, runId, status, exitCode, durationMs }`.
 *
 * State run terakhir disimpan di memori per project supaya panel Tests yang
 * baru dibuka (atau setelah reconnect SSE) bisa menyusul output yang sudah
 * lewat lewat `GET /api/projects/:id/tests` — parsing hasil tetap di klien
 * (`web/src/lib/tests-parse.ts`) supaya panel bisa menguji parser-nya sendiri.
 */
import { publish } from "../bus.ts";
import { buildTestCommand, type TestRunner, type TestRunnerKind } from "./detect.ts";

const MAX_OUTPUT_CHARS = 400_000;
const MAX_RUN_MS = 15 * 60_000;
const KILL_GRACE_MS = 2_000;

export type TestRunStatus = "running" | "passed" | "failed" | "canceled" | "error";

export interface TestRunState {
  id: string;
  projectId: string;
  runnerId: string;
  runnerLabel: string;
  kind: TestRunnerKind;
  /** Command line yang dijalankan (ditampilkan di panel). */
  command: string;
  /** File yang diminta (kosong = semua test). */
  files: string[];
  status: TestRunStatus;
  exitCode: number | null;
  startedAt: string;
  finishedAt?: string;
  durationMs: number;
  output: string;
  error?: string;
}

interface ActiveRun {
  state: TestRunState;
  child: Deno.ChildProcess;
  killed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const latestByProject = new Map<string, TestRunState>();
const activeByRun = new Map<string, ActiveRun>();
const activeByProject = new Map<string, string>();

function appendOutput(state: TestRunState, chunk: string): void {
  if (!chunk) return;
  const next = state.output + chunk;
  state.output = next.length > MAX_OUTPUT_CHARS ? next.slice(-MAX_OUTPUT_CHARS) : next;
}

export function getTestRunState(projectId: string): TestRunState | null {
  const state = latestByProject.get(projectId);
  return state ? { ...state } : null;
}

export function isTestRunActive(projectId: string): boolean {
  return activeByProject.has(projectId);
}

/** Hentikan run yang sedang berjalan (SIGTERM lalu SIGKILL setelah grace). */
export function cancelTestRun(projectId: string): boolean {
  const runId = activeByProject.get(projectId);
  if (!runId) return false;
  const active = activeByRun.get(runId);
  if (!active) return false;
  active.killed = true;
  try {
    active.child.kill("SIGTERM");
  } catch {
    // proses sudah keluar
  }
  setTimeout(() => {
    try {
      active.child.kill("SIGKILL");
    } catch {
      // proses sudah keluar
    }
  }, KILL_GRACE_MS);
  return true;
}

function finishRun(runId: string, status: TestRunStatus, exitCode: number | null, error?: string) {
  const active = activeByRun.get(runId);
  if (!active) return;
  activeByRun.delete(runId);
  if (active.timer) clearTimeout(active.timer);
  const { state } = active;
  if (activeByProject.get(state.projectId) === runId) {
    activeByProject.delete(state.projectId);
  }
  const now = Date.now();
  state.status = status;
  state.exitCode = exitCode;
  state.finishedAt = new Date(now).toISOString();
  state.durationMs = Math.max(0, now - Date.parse(state.startedAt));
  if (error) state.error = error;
  latestByProject.set(state.projectId, state);
  publish({
    type: "tests.finished",
    payload: {
      projectId: state.projectId,
      runId,
      status,
      exitCode,
      durationMs: state.durationMs,
      error: state.error,
    },
  });
}

export interface StartTestRunInput {
  projectId: string;
  workspace: string;
  runner: TestRunner;
  files?: string[];
}

/**
 * Mulai satu run test. Melempar error bila masih ada run aktif untuk project
 * ini atau workspace/proses tidak bisa dijalankan (dikembalikan sebagai 409/400
 * oleh route).
 */
export function startTestRun(input: StartTestRunInput): TestRunState {
  const projectId = input.projectId.trim();
  if (isTestRunActive(projectId)) {
    throw new Error("Test masih berjalan. Tunggu atau tekan Stop dulu.");
  }
  const workspace = input.workspace.trim();
  if (!workspace) throw new Error("Workspace project belum diatur.");

  const command = buildTestCommand(input.runner, input.files ?? []);
  const cwd = input.runner.cwd ? `${workspace}/${input.runner.cwd}` : workspace;
  const runId = crypto.randomUUID();
  const state: TestRunState = {
    id: runId,
    projectId,
    runnerId: input.runner.id,
    runnerLabel: input.runner.label,
    kind: input.runner.kind,
    command: command.command,
    files: [...(input.files ?? [])],
    status: "running",
    exitCode: null,
    startedAt: new Date().toISOString(),
    durationMs: 0,
    output: "",
  };

  const child = new Deno.Command(command.bin, {
    args: command.args,
    cwd,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    env: { ...Deno.env.toObject(), NO_COLOR: "1", FORCE_COLOR: "0", CI: "1" },
  }).spawn();

  const active: ActiveRun = { state, child, killed: false, timer: null };
  active.timer = setTimeout(() => {
    active.killed = true;
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
  }, MAX_RUN_MS);

  activeByRun.set(runId, active);
  activeByProject.set(projectId, runId);
  latestByProject.set(projectId, state);

  const decoder = new TextDecoder();
  const pump = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        const chunk = decoder.decode(value, { stream: true });
        if (!chunk) continue;
        appendOutput(state, chunk);
        publish({ type: "tests.output", payload: { projectId, runId, chunk } });
      }
    } catch {
      // stream ditutup saat proses dibunuh
    } finally {
      reader.releaseLock();
    }
  };

  void (async () => {
    try {
      const [status] = await Promise.all([child.status, pump(child.stdout), pump(child.stderr)]);
      const code = status.code ?? null;
      if (active.killed) {
        appendOutput(state, "\n[test dihentikan]\n");
        finishRun(runId, "canceled", code);
        return;
      }
      finishRun(runId, code === 0 ? "passed" : "failed", code);
    } catch (error) {
      finishRun(runId, "error", null, (error as Error).message);
    }
  })();

  publish({
    type: "tests.started",
    payload: { projectId, runId, runnerId: state.runnerId, command: state.command },
  });
  return { ...state };
}
