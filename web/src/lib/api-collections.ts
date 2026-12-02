/**
 * Klien HTTP Menu API (LOCAL-CE1CE6).
 *
 * Sengaja modul terpisah dari `web/src/lib/api.ts` (37 KB) dan **tanpa import
 * React/komponen berat**, supaya bisa dipakai panel/tab yang di-`lazy()` dan
 * tidak menambah chunk utama. Tipe di sini adalah cermin manual skema Zod di
 * `src/config/schema-api.ts` (satu sumber kebenaran: server).
 */
import { ApiError } from "@/lib/api-error";

export const API_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type ApiMethod = (typeof API_METHODS)[number];

export type ApiStorage = "local" | "git";
/**
 * Sumber git collection mode `git`:
 * - `worktree`  → git berbeda (worktree terpisah di luar repo),
 * - `workspace` → git sama dengan project (folder di dalam repo project).
 */
export type ApiGitScope = "worktree" | "workspace";
/**
 * Bagaimana lokasi git diisi di wizard Setup Git:
 * - `existing` → folder/worktree yang sudah ada (atau dibuat baru),
 * - `clone`    → `git clone` remote (SSH/HTTPS); branch mengikuti clone.
 */
export type ApiGitSource = "existing" | "clone";
export type ApiCloneProtocol = "ssh" | "https";
export type ApiAuthType = "none" | "bearer" | "basic" | "apiKey";
export type ApiBodyMode = "none" | "json" | "raw" | "urlencoded";

export interface ApiKeyValue {
  key: string;
  value: string;
  enabled: boolean;
  secret?: boolean;
}

export interface ApiAuth {
  type: ApiAuthType;
  token?: string;
  username?: string;
  password?: string;
  key?: string;
  value?: string;
  in: "header" | "query";
}

export interface ApiBody {
  mode: ApiBodyMode;
  raw: string;
}

export interface ApiCollection {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  storage: ApiStorage;
  /** Hanya berarti untuk `storage: "git"`; default `worktree`. */
  gitScope: ApiGitScope;
  /** `existing` (default) atau `clone` (hasil `git clone`). */
  gitSource?: ApiGitSource;
  repoRoot: string | null;
  worktreePath: string | null;
  branch: string | null;
  baseRef: string | null;
  lastCommit: string | null;
  remoteUrl: string | null;
  allowLocalhost: boolean;
  createdAt: string;
  updatedAt: string;
  gitHealth?: "ok" | "missing" | "detached" | "not_setup";
}

export interface ApiRequestRecord {
  slug: string;
  name: string;
  folder: string;
  method: string;
  url: string;
  headers: ApiKeyValue[];
  query: ApiKeyValue[];
  body: ApiBody;
  auth: ApiAuth;
  docs: string;
  sortOrder: number;
  rev?: string;
  invalid?: boolean;
  error?: string;
}

export interface ApiVariable {
  key: string;
  value: string;
  enabled: boolean;
  secret: boolean;
  hasValue?: boolean;
}

export interface ApiEnvironment {
  id?: string;
  name: string;
  variables: ApiVariable[];
  isDefault: boolean;
}

export interface ApiSendResult {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
  durationMs: number;
  size: number;
  url: string;
  redirects: number;
}

export interface ApiGitStatus {
  branch: string;
  ahead: number;
  behind: number;
  clean: boolean;
  dirtyCount: number;
  files: string[];
  worktreePath: string;
  health: "ok" | "missing" | "detached";
  /** `workspace` → status repo project (file difilter ke folder collection). */
  gitScope?: ApiGitScope;
  /** `clone` → repo sendiri hasil clone. */
  gitSource?: ApiGitSource;
}

export interface ApiPreflight {
  ok: boolean;
  /** Scope yang divalidasi server. */
  gitScope: ApiGitScope;
  /** Sumber lokasi git (`existing` | `clone`). */
  gitSource: ApiGitSource;
  workspace: string | null;
  isRepo: boolean;
  /** `false` untuk `clone`: repo project tidak dipakai. */
  repoRequired: boolean;
  worktreeExists: boolean;
  adoptable: boolean;
  /** Scope `worktree`/`clone`: path worktree/clone. Scope `workspace`: folder collection. */
  worktreePath: string;
  /** Folder relatif di dalam workspace (scope `workspace`). */
  folder: string;
  branch: string;
  /** `clone`: URL yang sudah dinormalisasi (kosong bila belum valid). */
  cloneUrl: string;
  cloneProtocol: ApiCloneProtocol;
  branchTakenBy: string | null;
  suggestedBranch: string | null;
  errors: string[];
}

export interface ApiSetupResult {
  collection: ApiCollection;
  worktreePath: string;
  branch: string;
  baseRef: string;
  /** `null` untuk scope `workspace` (commit ditangani panel Git project). */
  commit: string | null;
  adopted: boolean;
  files: string[];
  gitScope?: ApiGitScope;
  /** `existing` atau `clone`. */
  gitSource?: ApiGitSource;
  folder?: string | null;
}

export interface ApiMigrateResult {
  collection: ApiCollection;
  direction: "local_to_git" | "git_to_local";
  requests: number;
  worktreeRemoved: string | null;
  /** Scope `workspace`: folder repo project tidak dihapus. */
  preservedPath?: string | null;
  commit: string | null;
}

export interface ApiBranchList {
  current: string;
  detached: boolean;
  dirtyCount: number;
  /** `false` bila branch tidak boleh diganti dari panel API (git project / dirty). */
  canSwitch: boolean;
  reason: string | null;
  local: Array<{ name: string; current: boolean }>;
  remote: Array<{ name: string; shortName: string; remote: string }>;
  gitScope?: ApiGitScope;
  gitSource?: ApiGitSource;
}

export interface ApiCheckoutResult {
  branch: string;
  commit: string | null;
  created: boolean;
}

export interface ApiImportPreviewReport {
  collections: Array<{
    name: string;
    requests: number;
    folders: string[];
    unsupported: Array<{ path: string; reason: string }>;
  }>;
  environments: Array<{ name: string; variables: number }>;
  requestCount: number;
  folderCount: number;
  environmentCount: number;
  unsupported: Array<{ path: string; reason: string }>;
  errors: string[];
}

/** Pratinjau untuk target "collection baru": tidak membuat collection apa pun. */
export interface ApiImportNewPreview {
  preview: ApiImportPreviewReport;
  suggestedName: string;
}

export interface ApiImportApplyResult {
  requests: number;
  environments: number;
  unsupported?: Array<{ path: string; reason: string }>;
  collection?: ApiCollection;
}

export interface ApiRequestInput {
  name: string;
  slug?: string;
  folder?: string;
  method?: ApiMethod;
  url?: string;
  headers?: ApiKeyValue[];
  query?: ApiKeyValue[];
  body?: ApiBody;
  auth?: ApiAuth;
  docs?: string;
}

export interface ApiPreflightOptions {
  branch?: string;
  worktreePath?: string;
  gitScope?: ApiGitScope;
  /** Folder relatif di dalam repo project (scope `workspace`). */
  folder?: string;
  /** Sumber lokasi git (`existing` | `clone`). */
  gitSource?: ApiGitSource;
  /** `clone`: URL remote yang diketik user. */
  cloneUrl?: string;
  /** `clone`: protokol pilihan user. */
  cloneProtocol?: ApiCloneProtocol;
}

export interface ApiSetupGitInput {
  gitScope?: ApiGitScope;
  gitSource?: ApiGitSource;
  cloneUrl?: string;
  cloneProtocol?: ApiCloneProtocol;
  branch?: string;
  baseRef?: string;
  worktreePath?: string;
  folder?: string;
  initRepo?: boolean;
  initialCommit?: boolean;
  allowLocalhost?: boolean;
  adoptExisting?: boolean;
}

const BASE = (projectId: string) => `/api/projects/${projectId}/api-collections`;

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const payload = (data ?? {}) as { error?: string; message?: string; details?: unknown };
      throw new ApiError(
        res.status,
        payload.message ?? payload.error ?? `HTTP ${res.status}`,
        data,
      );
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

export const apiClientApi = {
  async listCollections(projectId: string): Promise<ApiCollection[]> {
    const data = await call<{ collections: ApiCollection[] }>(BASE(projectId));
    return data.collections;
  },

  async createCollection(
    projectId: string,
    input: { name: string; storage?: ApiStorage; allowLocalhost?: boolean },
  ): Promise<ApiCollection> {
    const data = await call<{ collection: ApiCollection }>(BASE(projectId), {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.collection;
  },

  async getCollection(
    projectId: string,
    collectionId: string,
  ): Promise<{
    collection: ApiCollection;
    requests: ApiRequestRecord[];
    environments: ApiEnvironment[];
  }> {
    return await call(`${BASE(projectId)}/${collectionId}`);
  },

  async updateCollection(
    projectId: string,
    collectionId: string,
    input: { name?: string; allowLocalhost?: boolean },
  ): Promise<ApiCollection> {
    const data = await call<{ collection: ApiCollection }>(
      `${BASE(projectId)}/${collectionId}`,
      { method: "PUT", body: JSON.stringify(input) },
    );
    return data.collection;
  },

  async deleteCollection(projectId: string, collectionId: string): Promise<void> {
    await call(`${BASE(projectId)}/${collectionId}`, { method: "DELETE" });
  },

  async preflight(
    projectId: string,
    collectionId: string,
    options: ApiPreflightOptions = {},
  ): Promise<{ preflight: ApiPreflight; workspace?: { ok: boolean; error?: string } }> {
    const params = new URLSearchParams();
    if (options.branch) params.set("branch", options.branch);
    if (options.worktreePath) params.set("worktreePath", options.worktreePath);
    if (options.gitScope) params.set("gitScope", options.gitScope);
    if (options.folder) params.set("folder", options.folder);
    if (options.gitSource) params.set("gitSource", options.gitSource);
    if (options.cloneUrl) params.set("cloneUrl", options.cloneUrl);
    if (options.cloneProtocol) params.set("cloneProtocol", options.cloneProtocol);
    const query = params.toString();
    return await call(
      `${BASE(projectId)}/${collectionId}/preflight${query ? `?${query}` : ""}`,
    );
  },

  async setupGit(
    projectId: string,
    collectionId: string,
    input: ApiSetupGitInput,
  ): Promise<ApiSetupResult> {
    return await call(`${BASE(projectId)}/${collectionId}/setup-git`, {
      method: "POST",
      body: JSON.stringify(input),
    }, 300_000);
  },

  async migrate(
    projectId: string,
    collectionId: string,
    to: ApiStorage,
    setup: ApiSetupGitInput = {},
  ): Promise<ApiMigrateResult> {
    return await call(`${BASE(projectId)}/${collectionId}/migrate`, {
      method: "POST",
      body: JSON.stringify({ to, setup }),
    }, 300_000);
  },

  async gitStatus(projectId: string, collectionId: string): Promise<ApiGitStatus> {
    const data = await call<{ status: ApiGitStatus }>(
      `${BASE(projectId)}/${collectionId}/git-status`,
    );
    return data.status;
  },

  async gitCommit(projectId: string, collectionId: string, message: string) {
    return await call<{ result: { commit: string; branch: string; files: string[] } }>(
      `${BASE(projectId)}/${collectionId}/git-commit`,
      { method: "POST", body: JSON.stringify({ message }) },
    );
  },

  async gitPush(projectId: string, collectionId: string) {
    return await call<{ result: { branch: string; output: string } }>(
      `${BASE(projectId)}/${collectionId}/git-push`,
      { method: "POST", body: JSON.stringify({}) },
      120_000,
    );
  },

  async gitRepair(projectId: string, collectionId: string) {
    return await call<{ result: { repaired: boolean; worktreePath: string | null } }>(
      `${BASE(projectId)}/${collectionId}/git-repair`,
      { method: "POST", body: JSON.stringify({}) },
      300_000,
    );
  },

  /** Daftar branch (lokal + remote) worktree/clone collection. */
  async listGitBranches(
    projectId: string,
    collectionId: string,
  ): Promise<ApiBranchList> {
    const data = await call<{ branches: ApiBranchList }>(
      `${BASE(projectId)}/${collectionId}/git-branches`,
    );
    return data.branches;
  },

  /** Pindah branch (atau buat branch baru) pada worktree/clone collection. */
  async checkoutGitBranch(
    projectId: string,
    collectionId: string,
    name: string,
    create = false,
  ): Promise<ApiCheckoutResult> {
    const data = await call<{ result: ApiCheckoutResult }>(
      `${BASE(projectId)}/${collectionId}/git-branch`,
      { method: "POST", body: JSON.stringify({ name, create }) },
      120_000,
    );
    return data.result;
  },

  async listRequests(projectId: string, collectionId: string): Promise<ApiRequestRecord[]> {
    const data = await call<{ requests: ApiRequestRecord[] }>(
      `${BASE(projectId)}/${collectionId}/requests`,
    );
    return data.requests;
  },

  async createRequest(
    projectId: string,
    collectionId: string,
    input: ApiRequestInput,
  ): Promise<ApiRequestRecord> {
    const data = await call<{ request: ApiRequestRecord }>(
      `${BASE(projectId)}/${collectionId}/requests`,
      { method: "POST", body: JSON.stringify(input) },
    );
    return data.request;
  },

  async getRequest(
    projectId: string,
    collectionId: string,
    slug: string,
  ): Promise<ApiRequestRecord> {
    const data = await call<{ request: ApiRequestRecord }>(
      `${BASE(projectId)}/${collectionId}/requests/${encodeURIComponent(slug)}`,
    );
    return data.request;
  },

  async updateRequest(
    projectId: string,
    collectionId: string,
    slug: string,
    patch: Partial<ApiRequestInput> & { rev?: string; sortOrder?: number },
  ): Promise<ApiRequestRecord> {
    const data = await call<{ request: ApiRequestRecord }>(
      `${BASE(projectId)}/${collectionId}/requests/${encodeURIComponent(slug)}`,
      { method: "PUT", body: JSON.stringify(patch) },
    );
    return data.request;
  },

  async deleteRequest(projectId: string, collectionId: string, slug: string): Promise<void> {
    await call(`${BASE(projectId)}/${collectionId}/requests/${encodeURIComponent(slug)}`, {
      method: "DELETE",
    });
  },

  async reorderRequests(
    projectId: string,
    collectionId: string,
    order: string[],
  ): Promise<void> {
    await call(`${BASE(projectId)}/${collectionId}/requests`, {
      method: "PUT",
      body: JSON.stringify({ order }),
    });
  },

  async listEnvironments(
    projectId: string,
    collectionId: string,
  ): Promise<ApiEnvironment[]> {
    const data = await call<{ environments: ApiEnvironment[] }>(
      `${BASE(projectId)}/${collectionId}/environments`,
    );
    return data.environments;
  },

  async saveEnvironments(
    projectId: string,
    collectionId: string,
    environments: ApiEnvironment[],
  ): Promise<ApiEnvironment[]> {
    const data = await call<{ environments: ApiEnvironment[] }>(
      `${BASE(projectId)}/${collectionId}/environments`,
      { method: "PUT", body: JSON.stringify({ environments }) },
    );
    return data.environments;
  },

  async send(
    projectId: string,
    collectionId: string,
    input: {
      method: string;
      url: string;
      headers: ApiKeyValue[];
      query: ApiKeyValue[];
      body: ApiBody;
      auth: ApiAuth;
      environmentId?: string;
      timeoutMs?: number;
    },
  ): Promise<ApiSendResult> {
    const data = await call<{ response: ApiSendResult }>(
      `${BASE(projectId)}/${collectionId}/send`,
      { method: "POST", body: JSON.stringify(input) },
      70_000,
    );
    return data.response;
  },

  async previewImport(
    projectId: string,
    collectionId: string,
    payloads: string[],
  ): Promise<ApiImportPreviewReport> {
    const data = await call<{ preview: ApiImportPreviewReport }>(
      `${BASE(projectId)}/${collectionId}/import/postman`,
      { method: "POST", body: JSON.stringify({ payloads, mode: "preview" }) },
    );
    return data.preview;
  },

  async applyImport(
    projectId: string,
    collectionId: string,
    payloads: string[],
  ): Promise<ApiImportApplyResult> {
    return await call(`${BASE(projectId)}/${collectionId}/import/postman`, {
      method: "POST",
      body: JSON.stringify({ payloads, mode: "apply" }),
    });
  },

  /**
   * Pratinjau import ke collection **baru** — tanpa membuat collection apa pun
   * (dulu klien membuat collection sementara lalu menghapusnya).
   */
  async previewImportNew(
    projectId: string,
    payloads: string[],
  ): Promise<ApiImportNewPreview> {
    const data = await call<{ preview: ApiImportPreviewReport; suggestedName?: string }>(
      `${BASE(projectId)}/import`,
      { method: "POST", body: JSON.stringify({ payloads, mode: "preview" }) },
    );
    return { preview: data.preview, suggestedName: data.suggestedName ?? "" };
  },

  /** Import ke collection baru (storage lokal; mode git lewat Setup Git). */
  async applyImportNew(
    projectId: string,
    input: { payloads: string[]; name?: string; storage?: ApiStorage },
  ): Promise<ApiImportApplyResult> {
    return await call(`${BASE(projectId)}/import`, {
      method: "POST",
      body: JSON.stringify({
        payloads: input.payloads,
        mode: "apply",
        name: input.name,
        storage: input.storage ?? "local",
      }),
    }, 60_000);
  },
};
