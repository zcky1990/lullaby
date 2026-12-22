/**
 * Snapshot & capture perubahan workspace setelah run CLI-native (Cursor /
 * Antigravity). Dipakai chat Build, workflow agent, dan spawn_agent.
 */
import { checkGitRepository, getStatus, runGit } from "../../integrations/git.ts";
import { readWorkspaceFile } from "../../fs/workspace.ts";
import { diffHunks } from "../diff.ts";
import { recordAppliedWrite } from "./review.ts";
import type { ChangeAction, PendingChange, Run } from "./types.ts";

export interface CliWorkspaceSnapshot {
  git: boolean;
  files: Map<string, string | null>;
}

async function readOrNull(workspace: string, path: string): Promise<string | null> {
  try {
    const file = await readWorkspaceFile(workspace, path);
    if (file.binary) return null;
    return file.content;
  } catch {
    return null;
  }
}

async function headContent(workspace: string, path: string): Promise<string | null> {
  const result = await runGit(workspace, ["show", `HEAD:${path}`]);
  if (result.code !== 0) return null;
  return result.stdout;
}

function statusPaths(status: Awaited<ReturnType<typeof getStatus>>): string[] {
  const paths = new Set<string>();
  for (const file of [...status.staged, ...status.unstaged, ...status.untracked]) {
    if (file.path) paths.add(file.path);
  }
  return [...paths];
}

export async function snapshotCliWorkspace(
  workspace: string | null,
): Promise<CliWorkspaceSnapshot> {
  const files = new Map<string, string | null>();
  if (!workspace) return { git: false, files };
  const check = await checkGitRepository(workspace);
  if (!check.ok) return { git: false, files };
  try {
    const status = await getStatus(check.cwd);
    for (const path of statusPaths(status)) {
      files.set(path, await readOrNull(workspace, path));
    }
    return { git: true, files };
  } catch {
    return { git: true, files };
  }
}

export async function collectCliWorkspaceChanges(
  workspace: string,
  snapshot: CliWorkspaceSnapshot,
): Promise<Array<{ path: string; before: string; after: string; action: ChangeAction }>> {
  if (!snapshot.git) return [];
  const check = await checkGitRepository(workspace);
  if (!check.ok) return [];
  let afterPaths: string[] = [];
  try {
    afterPaths = statusPaths(await getStatus(check.cwd));
  } catch {
    afterPaths = [];
  }
  const paths = new Set([...snapshot.files.keys(), ...afterPaths]);
  const out: Array<{ path: string; before: string; after: string; action: ChangeAction }> = [];
  for (const path of paths) {
    const after = await readOrNull(workspace, path);
    let before: string | null;
    if (snapshot.files.has(path)) before = snapshot.files.get(path) ?? null;
    else before = await headContent(workspace, path);
    const beforeText = before ?? "";
    const afterText = after ?? "";
    if (beforeText === afterText) continue;
    const action: ChangeAction = before == null ? "create" : after == null ? "delete" : "update";
    out.push({ path, before: beforeText, after: afterText, action });
  }
  return out;
}

export async function applyCliWorkspaceChanges(
  run: Run,
  snapshot: CliWorkspaceSnapshot,
  deferReview: boolean,
): Promise<string[]> {
  if (!run.workspace) return [];
  const changes = await collectCliWorkspaceChanges(run.workspace, snapshot);
  const touched: string[] = [];
  for (const item of changes) {
    const result = diffHunks(item.before, item.after);
    const change: PendingChange = {
      call: {
        id: `cli-${crypto.randomUUID()}`,
        name: "cli_edit",
        arguments: JSON.stringify({ path: item.path }),
      },
      path: item.path,
      action: item.action,
      before: item.before,
      after: item.after,
      hunks: result.hunks,
      added: result.added,
      removed: result.removed,
      decisions: new Map(),
    };
    await recordAppliedWrite(run, change, deferReview);
    touched.push(item.path);
  }
  return touched;
}
