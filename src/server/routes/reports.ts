import {
  listChatUsageSummary,
  listLocalTickets,
  listProjects,
  listWorkflowRuns,
  recentEvents,
} from "../../db/db.ts";
import { isAuthorized, json } from "../http.ts";
import {
  buildDailyReport,
  type DailyEventInput,
  type DailyHighlight,
  type DailyRunInput,
  type DailyTicketInput,
  MAX_HIGHLIGHTS,
  parseDay,
  todayUtc,
} from "../reports/daily.ts";
import {
  buildTimeline,
  clampTimelineLimit,
  describeEvent,
  eventProjectId,
  isHeartbeatEvent,
  isNoiseEvent,
  parseEventPayload,
  type RawEventRow,
  type TimelineQuery,
  toIsoTimestamp,
} from "../reports/timeline.ts";

const TIMELINE_PATH = "/api/reports/timeline";
const DAILY_PATH = "/api/reports/daily";
/** NEXT-4: ringkasan pemakaian token + estimasi biaya chat (per sesi). */
const USAGE_PATH = "/api/reports/usage";

/** `events` dipangkas ke 1000 baris (`pruneEvents(1000)`), jadi ini seluruh riwayat. */
const EVENT_SCAN_LIMIT = 1000;
const RUN_SCAN_LIMIT = 200;

/**
 * Route laporan read-only: timeline aktivitas + ringkasan harian.
 *
 * Didaftarkan dari `main.ts` (seperti backup & katalog LLM) supaya
 * `src/server/router.ts` tidak perlu diubah. Mengembalikan `null` bila path
 * bukan milik modul ini.
 */
export async function handleReportsRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const { pathname } = url;
  if (pathname !== TIMELINE_PATH && pathname !== DAILY_PATH && pathname !== USAGE_PATH) {
    return null;
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  if (pathname === USAGE_PATH) return await usageResponse(url);
  return pathname === TIMELINE_PATH ? await timelineResponse(url) : await dailyResponse(url);
}

async function timelineResponse(url: URL): Promise<Response> {
  const types = (url.searchParams.get("type") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const limitParam = url.searchParams.get("limit");
  const query: TimelineQuery = {
    limit: limitParam === null ? undefined : clampTimelineLimit(limitParam),
    types: types.length > 0 ? types : undefined,
    projectId: url.searchParams.get("project")?.trim() || undefined,
    since: url.searchParams.get("since")?.trim() || undefined,
    includeNoise: url.searchParams.get("noise") === "1",
  };

  const rows = await recentEvents(EVENT_SCAN_LIMIT);
  const { entries, total } = buildTimeline(rows as RawEventRow[], query);

  const projects = await listProjects();
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const events = entries.map((entry) => ({
    ...entry,
    projectName: entry.projectId ? names.get(entry.projectId) ?? null : null,
  }));

  return json({ events, total, limit: clampTimelineLimit(query.limit) });
}

/**
 * NEXT-4: pemakaian token + estimasi biaya seluruh sesi chat.
 *
 * `costUsd` adalah akumulasi sesi yang **harga modelnya diketahui**;
 * `unknownPriceCalls` > 0 berarti ada panggilan yang modelnya tanpa metadata
 * harga (UI menandainya "harga tidak diketahui", bukan $0).
 */
async function usageResponse(url: URL): Promise<Response> {
  const rawLimit = Number(url.searchParams.get("limit") ?? "");
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(500, Math.floor(rawLimit))
    : 100;
  const sessions = await listChatUsageSummary(limit);
  const totals = sessions.reduce(
    (acc, row) => ({
      calls: acc.calls + row.calls,
      inputTokens: acc.inputTokens + row.inputTokens,
      outputTokens: acc.outputTokens + row.outputTokens,
      cachedTokens: acc.cachedTokens + row.cachedTokens,
      costUsd: Math.round((acc.costUsd + row.costUsd) * 1e8) / 1e8,
      unknownPriceCalls: acc.unknownPriceCalls + row.unknownPriceCalls,
    }),
    {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      costUsd: 0,
      unknownPriceCalls: 0,
    },
  );
  return json({ totals, sessions, currency: "USD" });
}

async function dailyResponse(url: URL): Promise<Response> {
  const date = url.searchParams.get("date")?.trim() || todayUtc();
  if (!parseDay(date)) {
    return json({ error: "invalid_date", message: "Format tanggal harus YYYY-MM-DD." }, 400);
  }

  const rows = await recentEvents(EVENT_SCAN_LIMIT);
  const events: DailyEventInput[] = [];
  const highlights: DailyHighlight[] = [];
  for (const row of rows as RawEventRow[]) {
    // Heartbeat + event per-step bukan aktivitas harian.
    if (isHeartbeatEvent(row.type) || isNoiseEvent(row.type)) continue;
    const ts = toIsoTimestamp(row.created_at);
    if (!ts) continue;
    const payload = parseEventPayload(row.payload);
    events.push({ type: row.type, ts, projectId: eventProjectId(payload) });
    if (highlights.length < MAX_HIGHLIGHTS * 4) {
      highlights.push({ type: row.type, ts, label: describeEvent(payload) });
    }
  }

  const projects = await listProjects();
  const tickets: DailyTicketInput[] = [];
  const runs: DailyRunInput[] = [];
  for (const project of projects) {
    for (const ticket of await listLocalTickets(project.id)) {
      tickets.push({
        projectId: project.id,
        id: ticket.id,
        title: ticket.title,
        status: ticket.status,
        updatedAt: toIsoTimestamp(ticket.updated_at),
      });
    }
    for (const run of await listWorkflowRuns(project.id, undefined, RUN_SCAN_LIMIT)) {
      runs.push({
        projectId: project.id,
        workflowName: run.workflow_name,
        status: run.status,
        startedAt: toIsoTimestamp(run.started_at ?? run.created_at),
      });
    }
  }

  const report = buildDailyReport({
    date,
    events,
    projects: projects.map((project) => ({ id: project.id, name: project.name })),
    tickets,
    runs,
    highlights,
  });
  return json(report);
}
