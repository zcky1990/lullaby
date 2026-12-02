/**
 * Skema Zod untuk fitur **Menu API** (HTTP client lokal + git worktree).
 *
 * Sengaja dipisah dari `schema.ts` (yang sudah ±20 KB) lalu di-*re-export*
 * lewat baris `export * from "./schema-api.ts";` di sana, supaya diff kecil dan
 * satu sumber kebenaran tetap `src/config/schema.ts`.
 *
 * Keputusan terkunci yang tercermin di sini:
 * - storage `local | git` (collection tak terbatas per project),
 * - **scope git** `worktree | workspace` + **sumber git** `existing | clone`,
 * - auth v1: `none | bearer | basic | apiKey(header|query)` — tanpa OAuth2,
 * - sintaks variabel `{{var}}` (kompatibel Postman v2.1),
 * - response/history **tidak** disimpan (tidak ada skema untuk itu),
 * - commit & push = dua aksi terpisah.
 */
import { z } from "zod";

export const ApiStorage = z.enum(["local", "git"]);
export type ApiStorage = z.infer<typeof ApiStorage>;

/**
 * Sumber git untuk collection mode `git`:
 * - `worktree`  → git **berbeda** dari project: worktree terpisah di luar repo
 *   (branch `api/<slug>`), commit/push dari panel API.
 * - `workspace` → git **sama** dengan project: file collection hidup di folder
 *   `api-collections/<slug>` di dalam repo project dan ikut commit/push project
 *   (panel API menyembunyikan tombol commit/push).
 */
export const ApiGitScope = z.enum(["worktree", "workspace"]);
export type ApiGitScope = z.infer<typeof ApiGitScope>;

/**
 * Bagaimana lokasi git diisi di wizard Setup Git:
 * - `existing` → pakai folder/worktree yang sudah ada (atau dibuat baru),
 * - `clone`    → `git clone` repository API dari remote (SSH/HTTPS) ke folder
 *   baru; branch **mengikuti hasil clone** (bisa diganti setelah setup).
 *
 * Opsional (default `existing`) supaya call site lama tetap valid.
 */
export const ApiGitSource = z.enum(["existing", "clone"]);
export type ApiGitSource = z.infer<typeof ApiGitSource>;

/** Protokol clone: `ssh` (`git@host:path`) atau `https` (`https://host/path`). */
export const ApiCloneProtocol = z.enum(["ssh", "https"]);
export type ApiCloneProtocol = z.infer<typeof ApiCloneProtocol>;

export const ApiMethod = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
export type ApiMethod = z.infer<typeof ApiMethod>;

/** Slug dipakai sebagai nama file (mode git) dan kunci unik request (mode local). */
export const API_SLUG_PATTERN = /^[a-zA-Z0-9_.-]+$/;
export const apiSlug = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(API_SLUG_PATTERN, { message: "Slug hanya boleh huruf, angka, titik, underscore, minus" });

export const ApiAuthType = z.enum(["none", "bearer", "basic", "apiKey"]);
export type ApiAuthType = z.infer<typeof ApiAuthType>;

export const ApiAuthInput = z.object({
  type: ApiAuthType.default("none"),
  token: z.string().max(8000).optional(),
  username: z.string().max(500).optional(),
  password: z.string().max(8000).optional(),
  /** `apiKey`: nama header/query, nilai, dan lokasi. */
  key: z.string().max(200).optional(),
  value: z.string().max(8000).optional(),
  in: z.enum(["header", "query"]).default("header"),
});
export type ApiAuthInput = z.infer<typeof ApiAuthInput>;

export const ApiKeyValueInput = z.object({
  key: z.string().max(300).default(""),
  value: z.string().max(20000).default(""),
  enabled: z.boolean().default(true),
  /** `true` → nilai dienkripsi di SQLite dan tidak pernah ditulis ke file git. */
  secret: z.boolean().default(false),
});
export type ApiKeyValueInput = z.infer<typeof ApiKeyValueInput>;

export const ApiBodyMode = z.enum(["none", "json", "raw", "urlencoded"]);
export type ApiBodyMode = z.infer<typeof ApiBodyMode>;

export const ApiBodyInput = z.object({
  mode: ApiBodyMode.default("none"),
  raw: z.string().max(200_000).default(""),
});
export type ApiBodyInput = z.infer<typeof ApiBodyInput>;

export const ApiRequestInput = z.object({
  name: z.string().trim().min(1).max(200),
  slug: apiSlug.optional(),
  /** Path folder relatif di dalam collection (`""` = root, `"users/admin"`). */
  folder: z.string().trim().max(500).optional().default(""),
  method: ApiMethod.default("GET"),
  url: z.string().trim().max(4000).default(""),
  headers: z.array(ApiKeyValueInput).max(100).default([]),
  query: z.array(ApiKeyValueInput).max(100).default([]),
  body: ApiBodyInput.default({ mode: "none", raw: "" }),
  auth: ApiAuthInput.default({ type: "none", in: "header" }),
  docs: z.string().max(50_000).default(""),
});
export type ApiRequestInput = z.infer<typeof ApiRequestInput>;

export const ApiRequestUpdateInput = ApiRequestInput.partial().extend({
  /** Mode git: revisi file terakhir yang dibaca klien (deteksi konflik). */
  rev: z.string().trim().max(200).optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});
export type ApiRequestUpdateInput = z.infer<typeof ApiRequestUpdateInput>;

export const ApiReorderInput = z.object({
  order: z.array(apiSlug).max(500),
});
export type ApiReorderInput = z.infer<typeof ApiReorderInput>;

export const ApiCollectionInput = z.object({
  name: z.string().trim().min(1).max(200),
  slug: apiSlug.optional(),
  storage: ApiStorage.default("local"),
  allowLocalhost: z.boolean().default(false),
});
export type ApiCollectionInput = z.infer<typeof ApiCollectionInput>;

export const ApiCollectionUpdateInput = ApiCollectionInput.partial();
export type ApiCollectionUpdateInput = z.infer<typeof ApiCollectionUpdateInput>;

export const ApiCollectionSetupInput = z.object({
  /**
   * Sumber git: `worktree` (default, git berbeda) atau `workspace` (pakai repo
   * project). Opsional supaya call site lama tidak perlu diubah.
   */
  gitScope: ApiGitScope.optional(),
  /**
   * Bagaimana lokasi git diisi: `existing` (default) atau `clone`.
   * `clone` selalu memakai repo sendiri di luar repo project.
   */
  gitSource: ApiGitSource.optional(),
  /** `clone`: URL remote (`git@host:path.git` untuk ssh, `https://…` untuk https). */
  cloneUrl: z.string().trim().max(2000).optional(),
  /** `clone`: protokol clone (default `https`). */
  cloneProtocol: ApiCloneProtocol.optional(),
  /** Branch di worktree terpisah; default `api/<slug>`. Diabaikan untuk `clone`. */
  branch: z.string().trim().min(1).max(200).optional(),
  /** Ref dasar; default HEAD project. Diabaikan untuk `clone`. */
  baseRef: z.string().trim().min(1).max(200).optional(),
  /** Default `{appDataDir}/worktrees/<projectId>/<slug>` (clone: `…/clones/<projectId>/<slug>`). */
  worktreePath: z.string().trim().min(1).max(1000).optional(),
  /**
   * Hanya untuk `gitScope: "workspace"`: folder relatif di dalam repo project.
   * Default `api-collections/<slug>`.
   */
  folder: z.string().trim().max(500).optional(),
  /** Bila workspace belum repo git: `git init` + commit awal. */
  initRepo: z.boolean().default(false),
  /** Commit scaffold setelah setup (bukan push). Diabaikan untuk `workspace`/`clone`. */
  initialCommit: z.boolean().default(true),
  allowLocalhost: z.boolean().default(false),
  /** Pakai worktree/branch/folder yang sudah ada (divalidasi `api-collection.json`). */
  adoptExisting: z.boolean().default(false),
});
export type ApiCollectionSetupInput = z.infer<typeof ApiCollectionSetupInput>;

export const ApiMigrateInput = z.object({
  to: ApiStorage,
  setup: ApiCollectionSetupInput.optional(),
});
export type ApiMigrateInput = z.infer<typeof ApiMigrateInput>;

/** Ganti/pindah branch worktree/clone collection setelah setup. */
export const ApiGitBranchInput = z.object({
  name: z.string().trim().min(1).max(200),
  /** `true` → buat branch lokal baru lalu pindah. */
  create: z.boolean().default(false),
});
export type ApiGitBranchInput = z.infer<typeof ApiGitBranchInput>;

export const ApiVariableInput = z.object({
  key: z.string().trim().min(1).max(200),
  value: z.string().max(20000).default(""),
  enabled: z.boolean().default(true),
  secret: z.boolean().default(false),
});
export type ApiVariableInput = z.infer<typeof ApiVariableInput>;

export const ApiEnvironmentInput = z.object({
  name: apiSlug,
  variables: z.array(ApiVariableInput).max(200).default([]),
  isDefault: z.boolean().default(false),
});
export type ApiEnvironmentInput = z.infer<typeof ApiEnvironmentInput>;

export const ApiEnvironmentsInput = z.object({
  environments: z.array(ApiEnvironmentInput).max(20).default([]),
});
export type ApiEnvironmentsInput = z.infer<typeof ApiEnvironmentsInput>;

export const ApiSendInput = z.object({
  method: ApiMethod.default("GET"),
  url: z.string().trim().min(1).max(4000),
  headers: z.array(ApiKeyValueInput).max(100).default([]),
  query: z.array(ApiKeyValueInput).max(100).default([]),
  body: ApiBodyInput.default({ mode: "none", raw: "" }),
  auth: ApiAuthInput.default({ type: "none", in: "header" }),
  environmentId: z.string().trim().max(200).optional(),
  timeoutMs: z.number().int().min(1000).max(60_000).default(15_000),
});
export type ApiSendInput = z.infer<typeof ApiSendInput>;

export const ApiGitCommitInput = z.object({
  message: z.string().trim().min(1).max(2000),
});
export type ApiGitCommitInput = z.infer<typeof ApiGitCommitInput>;

export const ApiImportMode = z.enum(["preview", "apply"]);
export const ApiImportPostmanInput = z.object({
  /** JSON Postman v2.1 (collection) atau environment — ditempel atau dibaca dari file. */
  payload: z.string().max(8_000_000).optional(),
  /** Beberapa berkas sekaligus (collection + environment). */
  payloads: z.array(z.string().max(8_000_000)).max(10).optional(),
  mode: ApiImportMode.default("preview"),
  /** Target: collection baru (`name`/`storage`) atau collection yang ada. */
  collectionId: z.string().trim().max(80).optional(),
  name: z.string().trim().max(200).optional(),
  storage: ApiStorage.default("local"),
});
export type ApiImportPostmanInput = z.infer<typeof ApiImportPostmanInput>;

/** Header nama-nama variabel yang dianggap sensitif saat import environment. */
export const API_SECRET_KEYWORDS = [
  "token",
  "secret",
  "password",
  "passwd",
  "apikey",
  "api_key",
  "access_key",
  "private",
  "credential",
  "session",
  "cookie",
  "bearer",
];
