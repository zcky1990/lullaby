/**
 * Klien HTTP untuk sesi terminal (list/kill/detail).
 *
 * Dipisah dari `lib/api.ts` (berkas besar) tetapi memakai pola `request` yang
 * sama supaya `ApiError` konsisten dengan fitur lain.
 */
import { ApiError } from "@/lib/api";

export interface TerminalSessionSummary {
  id: string;
  workspace: string;
  shell: string;
  shellKind: string;
  status: "starting" | "ready" | "exited" | "error";
  cols: number;
  rows: number;
  createdAt: number;
  updatedAt: number;
  exitCode: number | null;
  error: string | null;
  subscribers: number;
  buffered: number;
  preview: string;
}

export interface TerminalSessionsResponse {
  workspace: string;
  sessions: TerminalSessionSummary[];
}

export interface TerminalSnapshotResponse {
  session: TerminalSessionSummary;
  output: string;
  offset: number;
  total: number;
  truncated: boolean;
}

async function request<T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const timeoutMs = init?.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { timeoutMs: _timeout, ...rest } = init ?? {};
    const res = await fetch(path, { ...rest, signal: controller.signal });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const error = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
      throw new ApiError(res.status, error, data);
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if ((error as Error).name === "AbortError") throw new ApiError(408, "Request timeout");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const base = (projectId: string) => `/api/projects/${projectId}/terminals`;

export const terminalApi = {
  list: (projectId: string) => request<TerminalSessionsResponse>(base(projectId)),
  snapshot: (projectId: string, sessionId: string, options: { since?: number; tailLines?: number } = {}) => {
    const search = new URLSearchParams();
    if (options.since !== undefined) search.set("since", String(options.since));
    if (options.tailLines !== undefined) search.set("tailLines", String(options.tailLines));
    const query = search.toString();
    return request<TerminalSnapshotResponse>(
      `${base(projectId)}/${encodeURIComponent(sessionId)}${query ? `?${query}` : ""}`,
    );
  },
  kill: (projectId: string, sessionId: string) =>
    request<{ ok: boolean; id: string }>(
      `${base(projectId)}/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
    ),
};
