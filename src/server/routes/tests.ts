/**
 * Route Test Explorer (NEXT-14 · LOCAL-94755A).
 *
 * Modul mandiri (pola `routes/terminal.ts`): mengembalikan `null` bila path
 * bukan milik modul ini, lalu dirangkai di `main.ts` — `router.ts` tidak perlu
 * disentuh.
 *
 * Endpoint:
 * - `GET  /api/projects/:id/tests`        runner terdeteksi + state run terakhir
 * - `POST /api/projects/:id/tests/run`    mulai run (`runnerId`, `files?`)
 * - `POST /api/projects/:id/tests/cancel` hentikan run yang sedang berjalan
 */
import { getProject } from "../../db/db.ts";
import { isAuthorized, json, readJson, record } from "../http.ts";
import { detectTestRunners } from "../tests/detect.ts";
import { cancelTestRun, getTestRunState, isTestRunActive, startTestRun } from "../tests/run.ts";

const TESTS_PATTERN = /^\/api\/projects\/([^/]+)\/tests$/;
const RUN_PATTERN = /^\/api\/projects\/([^/]+)\/tests\/run$/;
const CANCEL_PATTERN = /^\/api\/projects\/([^/]+)\/tests\/cancel$/;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type TestsRoute =
  | { kind: "state"; projectId: string }
  | { kind: "run"; projectId: string }
  | { kind: "cancel"; projectId: string };

export function matchTestsRoute(pathname: string): TestsRoute | null {
  const state = TESTS_PATTERN.exec(pathname);
  if (state) return { kind: "state", projectId: safeDecode(state[1]) };
  const run = RUN_PATTERN.exec(pathname);
  if (run) return { kind: "run", projectId: safeDecode(run[1]) };
  const cancel = CANCEL_PATTERN.exec(pathname);
  if (cancel) return { kind: "cancel", projectId: safeDecode(cancel[1]) };
  return null;
}

async function workspaceOf(
  projectId: string,
): Promise<{ workspace: string } | { error: Response }> {
  const project = await getProject(projectId);
  if (!project) return { error: json({ error: "project_not_found" }, 404) };
  const workspace = project.workspace_path?.trim();
  if (!workspace) return { error: json({ error: "workspace_required" }, 400) };
  return { workspace };
}

async function handleState(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const resolved = await workspaceOf(projectId);
  if ("error" in resolved) return resolved.error;
  const runners = await detectTestRunners(resolved.workspace);
  return json({
    workspace: resolved.workspace,
    runners,
    run: getTestRunState(projectId),
    running: isTestRunActive(projectId),
  });
}

async function handleRun(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const resolved = await workspaceOf(projectId);
  if ("error" in resolved) return resolved.error;

  const body = await readJson(req).catch(() => ({}));
  const data = (body ?? {}) as Record<string, unknown>;
  const runnerId = typeof data.runnerId === "string" ? data.runnerId : "";
  const files = Array.isArray(data.files)
    ? data.files.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

  const runners = await detectTestRunners(resolved.workspace);
  if (runners.length === 0) {
    return json({ error: "no_test_runner" }, 400);
  }
  const runner = runners.find((item) => item.id === runnerId) ?? runners[0];

  try {
    const run = startTestRun({
      projectId,
      workspace: resolved.workspace,
      runner,
      files,
    });
    await record("tests.run.started", {
      projectId,
      runId: run.id,
      runner: runner.id,
      files: files.length,
    });
    return json({ run, runners });
  } catch (error) {
    const message = (error as Error).message;
    if (isTestRunActive(projectId)) {
      return json({ error: "test_run_active", message }, 409);
    }
    return json({ error: "test_run_failed", message }, 400);
  }
}

async function handleCancel(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const cancelled = cancelTestRun(projectId);
  if (cancelled) {
    await record("tests.run.canceled", { projectId });
  }
  return json({ ok: true, cancelled });
}

/** Handler modul Tests; `null` = path bukan milik modul ini. */
export async function handleTestsRequest(req: Request): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const route = matchTestsRoute(pathname);
  if (!route) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  try {
    if (route.kind === "state") return await handleState(route.projectId, req);
    if (route.kind === "run") return await handleRun(route.projectId, req);
    return await handleCancel(route.projectId, req);
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
