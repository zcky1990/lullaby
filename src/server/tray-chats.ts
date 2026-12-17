/**
 * Susun daftar chat per project (untuk menu tray) dari DB + run aktif.
 *
 * Aktif = ada run chat yang masih berjalan di memori (`listActiveRuns()` dari
 * `chat/state.ts`), sama dengan definisi "Running sessions" di menu tray.
 */
import { listChatSessions, listProjects, type ProjectRow } from "../db/db.ts";
import { listActiveRuns } from "./chat/state.ts";
import type { TrayChatItem, TrayProjectGroup } from "./chat/tray-snapshot.ts";

export interface TrayChatSessionRow {
  id: string;
  title: string;
}

/** Builder murni supaya bisa diuji tanpa DB. */
export function buildTrayChatGroups(
  projects: readonly Pick<ProjectRow, "id" | "name">[],
  sessionsByProject: ReadonlyMap<string, readonly TrayChatSessionRow[]>,
  activeSessionIds: ReadonlySet<string>,
): TrayProjectGroup[] {
  return projects.map((project) => {
    const sessions = sessionsByProject.get(project.id) ?? [];
    return {
      projectId: project.id,
      name: project.name,
      chats: sessions.map((session): TrayChatItem => ({
        sessionId: session.id,
        title: session.title,
        active: activeSessionIds.has(session.id),
      })),
    };
  });
}

export async function loadTrayChatGroups(): Promise<TrayProjectGroup[]> {
  const projects = await listProjects();
  const activeSessionIds = new Set(listActiveRuns().map((run) => run.sessionId));
  const sessionsByProject = new Map<string, TrayChatSessionRow[]>();
  for (const project of projects) {
    const sessions = await listChatSessions(project.id);
    sessionsByProject.set(
      project.id,
      sessions.map((session) => ({ id: session.id, title: session.title })),
    );
  }
  return buildTrayChatGroups(projects, sessionsByProject, activeSessionIds);
}
