import { ApiError } from "@/lib/api-error";

/** Klien laporan: timeline aktivitas, ringkasan harian, dan file backup. */

export interface TimelineEntry {
  id: number;
  type: string;
  ts: string;
  projectId: string | null;
  projectName?: string | null;
  label: string | null;
}

export interface TimelineResponse {
  events: TimelineEntry[];
  total: number;
  limit: number;
}

export interface DailyTotals {
  events: number;
  ticketsDone: number;
  ticketsTouched: number;
  workflowRuns: number;
  workflowFailed: number;
}

export interface DailyProjectSummary extends DailyTotals {
  id: string;
  name: string;
}

export interface DailyHighlight {
  type: string;
  ts: string;
  label: string | null;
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

export interface BackupFileInfo {
  name: string;
  bytes: number;
  modifiedAt: string;
}

export interface BackupFilesResponse {
  dir: string;
  files: BackupFileInfo[];
}

export interface BackupRotateResult {
  ok: boolean;
  dir: string;
  keep: number;
  saved: { name: string; path: string; bytes: number };
  pruned: string[];
  files: BackupFileInfo[];
}

const TIMEOUT_MS = 30_000;

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, { ...init, signal: controller.signal });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const payload = data as { error?: string; message?: string } | null;
      throw new ApiError(
        res.status,
        payload?.message ?? payload?.error ?? `HTTP ${res.status}`,
        data,
      );
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if ((error as Error).name === "AbortError") {
      throw new ApiError(408, "Request timeout");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTimeline(
  params: { limit?: number; type?: string; projectId?: string; since?: string } = {},
): Promise<TimelineResponse> {
  const query = new URLSearchParams();
  if (params.limit) query.set("limit", String(params.limit));
  if (params.type) query.set("type", params.type);
  if (params.projectId) query.set("project", params.projectId);
  if (params.since) query.set("since", params.since);
  const suffix = query.toString();
  return await requestJson<TimelineResponse>(
    `/api/reports/timeline${suffix ? `?${suffix}` : ""}`,
  );
}

export async function fetchDailyReport(date?: string): Promise<DailyReport> {
  const suffix = date ? `?date=${encodeURIComponent(date)}` : "";
  return await requestJson<DailyReport>(`/api/reports/daily${suffix}`);
}

export async function fetchBackupFiles(): Promise<BackupFilesResponse> {
  return await requestJson<BackupFilesResponse>("/api/backup/files");
}

/** Simpan backup global lalu sisakan `keep` file terbaru. */
export async function rotateBackup(
  keep = 7,
  includeSecrets = false,
): Promise<BackupRotateResult> {
  return await requestJson<BackupRotateResult>("/api/backup/global/rotate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ keep, includeSecrets }),
  });
}

/** `512 B`, `2.0 KB`, `7.3 MB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.trunc(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** Jam lokal `HH:MM` (bukan tanggal) untuk feed aktivitas. */
export function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";
  return `${String(date.getHours()).padStart(2, "0")}:${
    String(date.getMinutes()).padStart(2, "0")
  }`;
}

/** Tanggal hari ini menurut UTC — sama dengan batas hari yang dipakai server. */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** `ticket.transitioned` → `ticket` (dipakai untuk badge + filter). */
export function eventNamespace(type: string): string {
  const index = type.indexOf(".");
  return index === -1 ? type : type.slice(0, index);
}
