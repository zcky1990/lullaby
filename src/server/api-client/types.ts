/**
 * Tipe bersama + error domain untuk Menu API.
 *
 * Bentuk serialisasi (`ApiCollection`, `ApiRequestRecord`, `ApiEnvironment`)
 * adalah kontrak yang dipakai juga oleh klien `web/src/lib/api-collections.ts`
 * dan komponen UI — jangan mengubah nama field tanpa memperbarui keduanya.
 */
import type { ApiAuthInput, ApiBodyInput, ApiKeyValueInput } from "../../config/schema-api.ts";
import type { ApiCollectionRow, ApiGitScope, ApiGitSource } from "../../db/api-client.ts";

export type { ApiGitScope, ApiGitSource };

export interface ApiCollection {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  storage: "local" | "git";
  /**
   * Sumber git untuk mode `git`:
   * - `worktree`  → worktree terpisah di luar repo (default),
   * - `workspace` → memakai git project; folder collection ada di dalam repo.
   *
   * Opsional supaya objek collection lama/uji tetap valid (dianggap `worktree`).
   */
  gitScope?: ApiGitScope;
  /**
   * Bagaimana lokasi git diisi: `existing` (default) atau `clone` (hasil
   * `git clone` remote — repo sendiri, branch mengikuti clone).
   */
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
  /** Diisi route: `ok | missing | detached | not_setup`. */
  gitHealth?: "ok" | "missing" | "detached" | "not_setup";
}

export interface ApiRequestRecord {
  slug: string;
  name: string;
  folder: string;
  method: string;
  url: string;
  headers: ApiKeyValueInput[];
  query: ApiKeyValueInput[];
  body: ApiBodyInput;
  auth: ApiAuthInput;
  docs: string;
  sortOrder: number;
  /** Mode git: hash isi file saat dibaca (deteksi konflik). */
  rev?: string;
  /** File JSON rusak / tidak bisa dibaca — ditandai, bukan menjatuhkan loader. */
  invalid?: boolean;
  error?: string;
}

export interface ApiVariable {
  key: string;
  value: string;
  enabled: boolean;
  secret: boolean;
  /** `true` bila secret tersimpan (nilai tidak pernah dikirim ke klien). */
  hasValue?: boolean;
}

export interface ApiEnvironment {
  id?: string;
  name: string;
  variables: ApiVariable[];
  isDefault: boolean;
}

export type ApiErrorCode =
  | "not_found"
  | "invalid_input"
  | "conflict"
  | "git_error"
  | "url_not_allowed"
  | "timeout"
  | "send_failed"
  | "storage_mismatch";

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export function serializeCollection(row: ApiCollectionRow): ApiCollection {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    slug: row.slug,
    storage: row.storage,
    gitScope: row.git_scope === "workspace" ? "workspace" : "worktree",
    gitSource: row.git_source === "clone" ? "clone" : "existing",
    repoRoot: row.repo_root,
    worktreePath: row.worktree_path,
    branch: row.branch,
    baseRef: row.base_ref,
    lastCommit: row.last_commit,
    remoteUrl: row.remote_url,
    allowLocalhost: row.allow_localhost === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** `true` bila collection memakai **git project** (bukan worktree terpisah). */
export function usesProjectGit(
  collection: Pick<ApiCollection, "storage" | "gitScope">,
): boolean {
  return collection.storage === "git" && collection.gitScope === "workspace";
}

/**
 * `true` bila lokasi git collection adalah **hasil `git clone`** (repo sendiri).
 * Berbeda dari worktree: repair = clone ulang, migrasi ke lokal menghapus folder.
 */
export function isCloneCollection(
  collection: Pick<ApiCollection, "storage" | "gitSource">,
): boolean {
  return collection.storage === "git" && collection.gitSource === "clone";
}

/** `true` bila variabel ini harus dienkripsi (nilai rahasia). */
export function isSecretVariable(variable: ApiVariable): boolean {
  return variable.secret === true;
}

/** Buang nilai secret sebelum data dikirim ke klien. */
export function maskEnvironment(environment: ApiEnvironment): ApiEnvironment {
  return {
    ...environment,
    variables: environment.variables.map((variable) =>
      variable.secret ? { ...variable, value: "", hasValue: variable.value.length > 0 } : variable
    ),
  };
}

/** `true` bila nilai masih berupa placeholder mask dari klien. */
export function isMaskedEnvValue(value: string, hasValue: boolean | undefined): boolean {
  return value === "" && hasValue === true;
}
