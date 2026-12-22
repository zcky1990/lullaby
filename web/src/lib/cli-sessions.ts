export type CliSessionAgent = "cursor" | "antigravity";
export type CliSessionScope = "workspace" | "project" | "all";

export interface CliSessionSummary {
  id: string;
  agent: CliSessionAgent;
  store: string;
  title: string;
  preview: string;
  workspacePath: string | null;
  updatedAt: string;
  createdAt: string | null;
  resumeId: string;
  canResume: boolean;
}

export interface CliSessionGroup {
  workspacePath: string;
  sessions: CliSessionSummary[];
}

export const CLI_SESSION_SCOPES: CliSessionScope[] = ["workspace", "project", "all"];

export function isCliSessionScope(value: string): value is CliSessionScope {
  return value === "workspace" || value === "project" || value === "all";
}

export function filterCliSessions(
  sessions: readonly CliSessionSummary[],
  query: string,
): CliSessionSummary[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...sessions];
  return sessions.filter((session) =>
    session.title.toLowerCase().includes(needle) ||
    session.preview.toLowerCase().includes(needle) ||
    session.id.toLowerCase().includes(needle) ||
    (session.workspacePath ?? "").toLowerCase().includes(needle)
  );
}

export function groupCliSessions(
  sessions: readonly CliSessionSummary[],
  unknownLabel: string,
): CliSessionGroup[] {
  const groups = new Map<string, CliSessionSummary[]>();
  for (const session of sessions) {
    const key = session.workspacePath?.trim() || unknownLabel;
    const list = groups.get(key);
    if (list) list.push(session);
    else groups.set(key, [session]);
  }
  return [...groups.entries()].map(([workspacePath, items]) => ({
    workspacePath,
    sessions: items,
  }));
}

export function formatCliSessionWhen(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleString();
  } catch {
    return "";
  }
}

type Listener = () => void;

export interface CliSessionSelection {
  agent: CliSessionAgent;
  id: string;
}

let selected: CliSessionSelection | null = null;
const listeners = new Set<Listener>();

export function getSelectedCliSession(): CliSessionSelection | null {
  return selected;
}

export function selectCliSession(next: CliSessionSelection | null): void {
  selected = next;
  for (const listener of listeners) listener();
}

export function subscribeCliSessionSelection(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
