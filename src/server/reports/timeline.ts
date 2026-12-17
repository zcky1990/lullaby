/**
 * Logika timeline aktivitas (murni, tanpa DB) untuk `GET /api/reports/timeline`.
 *
 * Sumber data: tabel `events` yang sudah dipakai SSE. Modul ini sengaja tidak
 * menyentuh SQLite supaya bisa dites tanpa `RND_APP_DATA_DIR`.
 */

export interface RawEventRow {
  id: number;
  type: string;
  payload: string | null;
  created_at: string;
}

export interface TimelineEntry {
  id: number;
  type: string;
  /** ISO-8601 UTC, mis. `2025-01-31T09:12:03.000Z`. */
  ts: string;
  projectId: string | null;
  /** Ringkasan dari payload (`judul · status`), bukan teks UI. */
  label: string | null;
}

export interface TimelineQuery {
  limit?: number;
  /** Prefix tipe: `["ticket"]` cocok dengan `ticket.*`. */
  types?: string[];
  projectId?: string;
  /** Batas bawah (ISO-8601). */
  since?: string;
  /** Sertakan event per-step (`workflow.step.*`, `chat.step`) — default tidak. */
  includeNoise?: boolean;
}

export const TIMELINE_DEFAULT_LIMIT = 100;
export const TIMELINE_MAX_LIMIT = 500;

/**
 * Event internal per step terlalu ramai untuk feed (satu run bisa ratusan baris).
 * SSE tetap memakainya; timeline menyembunyikannya kecuali diminta eksplisit.
 */
export function isNoiseEvent(type: string): boolean {
  return type.startsWith("workflow.step.") || type === "chat.step";
}

/**
 * Heartbeat koneksi SSE (`hello`) — bukan aktivitas pengguna, jadi **tidak
 * pernah** masuk timeline (maupun ringkasan harian), bahkan saat
 * `includeNoise` diminta: hanya event per-step yang bisa dibuka kembali.
 */
export function isHeartbeatEvent(type: string): boolean {
  return type === "hello";
}

/**
 * SQLite `datetime('now')` → `"YYYY-MM-DD HH:MM:SS"` (UTC). Nilai yang sudah
 * ISO dibiarkan, lalu semuanya dinormalkan ke ISO-8601 UTC.
 */
export function toIsoTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const clean = value.trim();
  if (!clean) return null;
  const sqlite = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(clean);
  const normalized = sqlite ? `${sqlite[1]}T${sqlite[2]}${sqlite[3] ?? ""}Z` : clean;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function parseEventPayload(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringValue(payload: Record<string, unknown> | null, key: string): string | null {
  if (!payload) return null;
  const value = payload[key];
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/** Ringkasan satu baris dari payload event (data mentah, i18n diurus UI). */
export function describeEvent(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null;
  const primary = stringValue(payload, "title") ??
    stringValue(payload, "name") ??
    stringValue(payload, "workflowName") ??
    stringValue(payload, "workflow_name") ??
    stringValue(payload, "workflow") ??
    stringValue(payload, "slug") ??
    stringValue(payload, "file") ??
    stringValue(payload, "path") ??
    stringValue(payload, "channel");
  const secondary = stringValue(payload, "status") ??
    stringValue(payload, "scope") ??
    stringValue(payload, "provider");
  const parts = [primary, secondary].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function eventProjectId(payload: Record<string, unknown> | null): string | null {
  return stringValue(payload, "projectId") ?? stringValue(payload, "project_id");
}

export function clampTimelineLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return TIMELINE_DEFAULT_LIMIT;
  return Math.min(TIMELINE_MAX_LIMIT, Math.max(1, Math.trunc(parsed)));
}

export function buildTimeline(
  rows: RawEventRow[],
  query: TimelineQuery = {},
): { entries: TimelineEntry[]; total: number } {
  const limit = clampTimelineLimit(query.limit);
  const types = query.types && query.types.length > 0 ? query.types : null;
  const sinceMs = query.since ? Date.parse(query.since) : Number.NaN;
  const since = Number.isFinite(sinceMs) ? sinceMs : null;
  const entries: TimelineEntry[] = [];
  let total = 0;

  for (const row of rows) {
    // Heartbeat koneksi bukan aktivitas: tidak ikut walau `includeNoise` diminta.
    if (isHeartbeatEvent(row.type)) continue;
    if (!query.includeNoise && isNoiseEvent(row.type)) continue;
    if (types && !types.some((want) => row.type === want || row.type.startsWith(`${want}.`))) {
      continue;
    }
    const ts = toIsoTimestamp(row.created_at);
    if (!ts) continue;
    const ms = Date.parse(ts);
    if (since !== null && ms < since) continue;

    const payload = parseEventPayload(row.payload);
    const projectId = eventProjectId(payload);
    if (query.projectId && projectId !== query.projectId) continue;

    total += 1;
    entries.push({
      id: row.id,
      type: row.type,
      ts,
      projectId,
      label: describeEvent(payload),
    });
  }

  entries.sort((a, b) => (a.ts === b.ts ? b.id - a.id : Date.parse(b.ts) - Date.parse(a.ts)));
  return { entries: entries.slice(0, limit), total };
}
