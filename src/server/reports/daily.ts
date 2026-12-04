/**
 * Agregasi "sleep report" harian (murni, tanpa DB).
 *
 * Dipanggil `GET /api/reports/daily`; semua input sudah dinormalkan route
 * (timestamp ISO-8601 UTC), jadi fungsi ini mudah dites.
 */

export interface DailyEventInput {
  type: string;
  ts: string;
  projectId?: string | null;
}

export interface DailyProjectInput {
  id: string;
  name: string;
}

export interface DailyTicketInput {
  projectId: string;
  id: string;
  title: string;
  status: string;
  updatedAt: string | null;
}

export interface DailyRunInput {
  projectId: string;
  workflowName: string;
  status: string;
  startedAt: string | null;
}

export interface DailyHighlight {
  type: string;
  ts: string;
  label: string | null;
}

export interface DailyProjectSummary {
  id: string;
  name: string;
  events: number;
  ticketsDone: number;
  ticketsTouched: number;
  workflowRuns: number;
  workflowFailed: number;
}

export interface DailyTotals {
  events: number;
  ticketsDone: number;
  ticketsTouched: number;
  workflowRuns: number;
  workflowFailed: number;
}

export interface DailyReport {
  date: string;
  start: string;
  end: string;
  totals: DailyTotals;
  byType: Array<{ type: string; count: number }>;
  projects: DailyProjectSummary[];
  highlights: DailyHighlight[];
}

export const MAX_HIGHLIGHTS = 20;
export const MAX_TYPES = 8;
const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` (UTC) → rentang `[start, end)`. `null` bila tanggal tidak valid. */
export function parseDay(date: string): { start: number; end: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const start = Date.UTC(year, month - 1, day);
  const check = new Date(start);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { start, end: start + DAY_MS };
}

export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function isDoneStatus(status: string): boolean {
  return status.trim().toLowerCase() === "done";
}

function inRange(ts: string | null | undefined, range: { start: number; end: number }): boolean {
  if (!ts) return false;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) && ms >= range.start && ms < range.end;
}

export function buildDailyReport(input: {
  date: string;
  events: DailyEventInput[];
  projects: DailyProjectInput[];
  tickets: DailyTicketInput[];
  runs: DailyRunInput[];
  highlights?: DailyHighlight[];
}): DailyReport {
  const range = parseDay(input.date) ?? parseDay(todayUtc())!;
  const date = new Date(range.start).toISOString().slice(0, 10);

  const projects = new Map<string, DailyProjectSummary>();
  for (const project of input.projects) {
    projects.set(project.id, {
      id: project.id,
      name: project.name,
      events: 0,
      ticketsDone: 0,
      ticketsTouched: 0,
      workflowRuns: 0,
      workflowFailed: 0,
    });
  }
  const bucket = (projectId: string | null | undefined): DailyProjectSummary | null =>
    projectId ? projects.get(projectId) ?? null : null;

  const typeCount = new Map<string, number>();
  let events = 0;
  for (const event of input.events) {
    if (!inRange(event.ts, range)) continue;
    events += 1;
    typeCount.set(event.type, (typeCount.get(event.type) ?? 0) + 1);
    const summary = bucket(event.projectId);
    if (summary) summary.events += 1;
  }

  const totals: DailyTotals = {
    events,
    ticketsDone: 0,
    ticketsTouched: 0,
    workflowRuns: 0,
    workflowFailed: 0,
  };

  for (const ticket of input.tickets) {
    if (!inRange(ticket.updatedAt, range)) continue;
    totals.ticketsTouched += 1;
    const summary = bucket(ticket.projectId);
    if (summary) summary.ticketsTouched += 1;
    if (!isDoneStatus(ticket.status)) continue;
    totals.ticketsDone += 1;
    if (summary) summary.ticketsDone += 1;
  }

  for (const run of input.runs) {
    if (!inRange(run.startedAt, range)) continue;
    totals.workflowRuns += 1;
    const summary = bucket(run.projectId);
    if (summary) summary.workflowRuns += 1;
    if (run.status === "failed") {
      totals.workflowFailed += 1;
      if (summary) summary.workflowFailed += 1;
    }
  }

  const byType = [...typeCount.entries()]
    .sort((a, b) => (b[1] === a[1] ? a[0].localeCompare(b[0]) : b[1] - a[1]))
    .slice(0, MAX_TYPES)
    .map(([type, count]) => ({ type, count }));

  const highlights = (input.highlights ?? [])
    .filter((item) => inRange(item.ts, range))
    .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))
    .slice(0, MAX_HIGHLIGHTS);

  return {
    date,
    start: new Date(range.start).toISOString(),
    end: new Date(range.end).toISOString(),
    totals,
    byType,
    projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    highlights,
  };
}
