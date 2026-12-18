import { ApiError } from "@/lib/api-error";

/**
 * NEXT-4: klien pemakaian token/biaya chat + indikator context window.
 *
 * Semua angka berasal dari backend (`GET …/chat/sessions/:id/usage` dan
 * `GET /api/reports/usage`), jadi tidak ada penghitungan ulang yang bisa
 * berbeda dengan SQLite.
 */

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** Akumulasi biaya panggilan yang harga modelnya diketahui (USD). */
  costUsd: number;
  /** Jumlah panggilan yang modelnya tanpa metadata harga. */
  unknownPriceCalls: number;
  priceKnown?: boolean;
}

export interface ContextUsage {
  tokens: number;
  limit: number | null;
  percent: number | null;
  model: string | null;
}

export interface CompactionInfo {
  id: string;
  createdAt: string;
  trigger: "manual" | "auto";
  messagesCompacted: number;
  tokensBefore: number;
  tokensAfter: number;
  summary: string;
}

export interface SessionUsageResponse {
  sessionId: string;
  usage: UsageTotals;
  context: ContextUsage;
  compactions: CompactionInfo[];
}

export interface CompactSessionResponse extends SessionUsageResponse {
  ok: boolean;
  compacted: boolean;
  reason?: string;
  message?: string;
  compaction?: CompactionInfo;
}

export interface UsageReportSession extends UsageTotals {
  sessionId: string;
  sessionTitle: string;
  projectId: string;
  projectName: string;
  lastUsedAt: string | null;
}

export interface UsageReport {
  totals: UsageTotals;
  sessions: UsageReportSession[];
  currency: string;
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

export async function fetchSessionUsage(
  projectId: string,
  sessionId: string,
): Promise<SessionUsageResponse> {
  return await requestJson<SessionUsageResponse>(
    `/api/projects/${projectId}/chat/sessions/${encodeURIComponent(sessionId)}/usage`,
  );
}

/** Tombol **Compact session**: ringkas turn lama jadi ringkasan terstruktur. */
export async function compactSession(
  projectId: string,
  sessionId: string,
): Promise<CompactSessionResponse> {
  return await requestJson<CompactSessionResponse>(
    `/api/projects/${projectId}/chat/sessions/${encodeURIComponent(sessionId)}/compact`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
}

export async function fetchUsageReport(limit?: number): Promise<UsageReport> {
  const suffix = limit ? `?limit=${limit}` : "";
  return await requestJson<UsageReport>(`/api/reports/usage${suffix}`);
}

/** `54000` → `54k`, `128000` → `128k`, `999` → `999`. */
export function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens < 1000) return String(Math.round(tokens));
  const k = tokens / 1000;
  return k >= 100 ? `${Math.round(k)}k` : `${Math.round(k * 10) / 10}k`;
}

/** Persentase keterisian context window; `null` bila limit model tidak diketahui. */
export function contextPercent(tokens: number, limit: number | null | undefined): number | null {
  if (!limit || limit <= 0) return null;
  if (!Number.isFinite(tokens) || tokens <= 0) return 0;
  return Math.min(999, Math.round((tokens / limit) * 1000) / 10);
}

/** `42% · 54k / 128k` (atau `54k` bila limit model tidak diketahui). */
export function formatContextIndicator(
  tokens: number,
  limit: number | null | undefined,
): string {
  const percent = contextPercent(tokens, limit);
  const used = formatTokens(tokens);
  if (percent === null || !limit) return used;
  return `${percent}% · ${used} / ${formatTokens(limit)}`;
}

/**
 * `$0.0123`; `null` → "harga tidak diketahui" (model tanpa metadata harga tidak
 * boleh tampil sebagai `$0`).
 */
export function formatUsd(costUsd: number | null | undefined): string {
  if (costUsd === null || costUsd === undefined || !Number.isFinite(costUsd)) {
    return "harga tidak diketahui";
  }
  if (costUsd > 0 && costUsd < 0.0001) return `$${costUsd.toFixed(6)}`;
  return `$${costUsd.toFixed(4)}`;
}

/** Biaya satu sesi: "harga tidak diketahui" bila ada panggilan tanpa harga. */
export function formatSessionCost(usage: UsageTotals): string {
  if (usage.calls > 0 && usage.unknownPriceCalls > 0) {
    return usage.costUsd > 0
      ? `${formatUsd(usage.costUsd)} + harga tidak diketahui`
      : "harga tidak diketahui";
  }
  if (usage.calls === 0) return formatUsd(null);
  return formatUsd(usage.costUsd);
}
