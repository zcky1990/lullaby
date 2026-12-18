/**
 * Klien HTTP menu Doc Studio.
 *
 * Dipisah dari `lib/api.ts` (berkas besar) dan memakai pola `request` yang sama
 * supaya pesan error (`ApiError`) konsisten dengan fitur lain.
 */
import { ApiError, type LlmProvider, type Role } from "@/lib/api";
import {
  deltaFromSse,
  errorFromSse,
  readDocStudioSse,
  type DocStudioSseMessage,
} from "@/lib/doc-studio-stream";

export interface DocTemplate {
  id: string;
  label: string;
  description: string;
  outline: string[];
  interviewTopics: string[];
}

export interface DocStudioTypeConfig {
  roleId: string | null;
  prompt: string;
}

export type DocStudioLanguage = "auto" | "id" | "en";

export interface DocStudioConfig {
  defaultRoleId: string | null;
  defaultProviderId: string | null;
  language: DocStudioLanguage;
  types: Record<string, DocStudioTypeConfig>;
  customTypes: DocTemplate[];
}

export interface DocStudioTemplatesResponse {
  templates: DocTemplate[];
  language: DocStudioLanguage;
  defaultRoleId: string | null;
  types: Record<string, DocStudioTypeConfig>;
}

export interface DocStudioSettingsResponse {
  config: DocStudioConfig;
  roles: Array<Pick<Role, "id" | "name">>;
  templates: DocTemplate[];
  customized: boolean;
  defaultPrompt: string;
}

export interface DocStudioDraft {
  id: string;
  projectId: string;
  typeId: string;
  roleId: string | null;
  title: string;
  status: "interviewing" | "ready" | "saved";
  documentPath: string | null;
  transcript: Array<{ role: "user" | "assistant"; content: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface DocStudioDraftResponse {
  draft: DocStudioDraft;
  reply: string;
  ready: boolean;
  template?: DocTemplate;
  roleName?: string | null;
}

export interface DocStudioFinalizeResponse {
  draft: DocStudioDraft;
  document: { path: string; title: string };
}

export interface DocStudioConfigPayload {
  defaultRoleId?: string | null;
  defaultProviderId?: string | null;
  language?: DocStudioLanguage;
  types?: Record<string, DocStudioTypeConfig>;
  customTypes?: DocTemplate[];
}

/** NEXT-18: opsi "Izinkan baca kode workspace" (read-only) untuk satu request. */
export interface DocStudioAskOptions {
  useWorkspace?: boolean;
}

export interface DocStudioStreamHandlers {
  /** Dipanggil untuk setiap potongan teks dari server. */
  onDelta?: (delta: string) => void;
  /** Batalkan stream (tombol "Hentikan"). */
  signal?: AbortSignal;
}

async function request<T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const timeoutMs = init?.timeoutMs ?? 60_000;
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

const jsonInit = (method: string, body: unknown, timeoutMs?: number): RequestInit & {
  timeoutMs?: number;
} => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
  ...(timeoutMs ? { timeoutMs } : {}),
});

const base = (projectId: string) => `/api/projects/${projectId}/doc-studio/drafts`;

/**
 * NEXT-18: kirim jawaban interview lewat SSE (`turns/stream`).
 *
 * Event `delta` → `onDelta`, `done` → draft terbaru, `error` → `ApiError`.
 * `signal` membatalkan fetch (server menutup stream tanpa menyimpan transkrip).
 */
async function streamTurn(
  projectId: string,
  draftId: string,
  payload: { message: string } & DocStudioAskOptions,
  handlers: DocStudioStreamHandlers = {},
): Promise<DocStudioDraftResponse> {
  const res = await fetch(`${base(projectId)}/${draftId}/turns/stream`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });
  if (!res.ok || !res.body) {
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const error = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    throw new ApiError(res.status, error, data);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done: DocStudioDraftResponse | null = null;

  const handle = (message: DocStudioSseMessage) => {
    const delta = deltaFromSse(message);
    if (delta !== null) {
      handlers.onDelta?.(delta);
      return;
    }
    const failure = errorFromSse(message);
    if (failure) throw new ApiError(500, failure, null);
    if (message.event === "done") {
      done = message.data as DocStudioDraftResponse;
    }
  };

  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const parsed = readDocStudioSse(buffer);
    buffer = parsed.rest;
    for (const message of parsed.messages) handle(message);
  }
  if (buffer.trim()) {
    for (const message of readDocStudioSse(`${buffer}\n\n`).messages) handle(message);
  }
  if (!done) throw new ApiError(500, "doc_studio_stream_incomplete", null);
  return done;
}

export const docStudioApi = {
  templates: () => request<DocStudioTemplatesResponse>("/api/doc-studio/templates"),
  getSettings: () => request<DocStudioSettingsResponse>("/api/settings/doc-studio"),
  saveSettings: (payload: DocStudioConfigPayload) =>
    request<DocStudioSettingsResponse>("/api/settings/doc-studio", jsonInit("PUT", payload)),
  listDrafts: (projectId: string) =>
    request<{ drafts: DocStudioDraft[] }>(base(projectId)),
  createDraft: (
    projectId: string,
    payload: { typeId: string; roleId?: string | null } & DocStudioAskOptions,
  ) =>
    // Interview pertama memanggil LLM: butuh waktu lebih dari default 60s.
    request<DocStudioDraftResponse>(base(projectId), jsonInit("POST", payload, 180_000)),
  getDraft: (projectId: string, draftId: string) =>
    request<{ draft: DocStudioDraft }>(`${base(projectId)}/${draftId}`),
  sendTurn: (
    projectId: string,
    draftId: string,
    message: string,
    options: DocStudioAskOptions = {},
  ) =>
    request<DocStudioDraftResponse>(
      `${base(projectId)}/${draftId}/turns`,
      jsonInit("POST", { message, ...options }, 180_000),
    ),
  sendTurnStream: streamTurn,
  finalize: (
    projectId: string,
    draftId: string,
    title?: string,
    options: DocStudioAskOptions = {},
  ) =>
    request<DocStudioFinalizeResponse>(
      `${base(projectId)}/${draftId}/finalize`,
      jsonInit("POST", { ...(title ? { title } : {}), ...options }, 300_000),
    ),
  deleteDraft: (projectId: string, draftId: string) =>
    request<{ ok: boolean }>(`${base(projectId)}/${draftId}`, { method: "DELETE" }),
};

export type { LlmProvider, Role };
