/**
 * Store mode `local` — collection Menu API tersimpan di SQLite (LOCAL-9223A1).
 *
 * Tanggung jawab lapisan ini:
 * - CRUD collection/request/environment lewat `src/db/api-client.ts`,
 * - slug unik per collection (suffix `-2`, `-3`, …),
 * - nilai variabel `secret` dienkripsi `enc:v1:` dan **tidak pernah** dikirim
 *   balik ke klien (dimask; hanya `hasValue` yang diekspos),
 * - `resolveVariables()` (internal) mendekripsi in-memory untuk `send.ts` —
 *   hasilnya tidak boleh dipakai sebagai body response.
 */
import {
  type ApiCollectionInput,
  type ApiEnvironmentInput,
  type ApiRequestInput,
  ApiRequestUpdateInput,
} from "../../config/schema-api.ts";
import {
  type ApiEnvironmentRow,
  type ApiRequestRow,
  deleteCollectionRow,
  deleteEnvironmentRow,
  deleteRequestRow,
  getCollectionRow,
  getRequestRow,
  insertCollectionRow,
  insertRequestRow,
  listCollectionRows,
  listEnvironmentRows,
  listRequestRows,
  updateCollectionRow,
  updateRequestRow,
  upsertEnvironmentRow,
} from "../../db/api-client.ts";
import { decryptSecretValue, encryptSecretValue } from "../../secrets/fields.ts";
import {
  ApiClientError,
  type ApiCollection,
  type ApiEnvironment,
  type ApiRequestRecord,
  type ApiVariable,
  maskEnvironment,
  serializeCollection,
} from "./types.ts";
import { DEFAULT_GIT_SCOPE, type ApiGitScope } from "./git-scope.ts";

const SLUG_PATTERN = /^[a-zA-Z0-9_.-]+$/;
const REQUEST_FIELDS = [
  "folder",
  "name",
  "method",
  "url",
  "headers",
  "query",
  "body",
  "auth",
  "docs",
] as const;

export function slugify(value: string, fallback = "item"): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return slug || fallback;
}

export function assertSlug(slug: string): string {
  const value = slug.trim();
  if (!SLUG_PATTERN.test(value)) {
    throw new ApiClientError(
      400,
      "invalid_input",
      "Slug hanya boleh huruf, angka, titik, underscore, minus.",
    );
  }
  return value;
}

export async function contentRev(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeRequest(row: ApiRequestRow): ApiRequestRecord {
  return {
    slug: row.slug,
    name: row.name,
    folder: row.folder_path,
    method: row.method,
    url: row.url,
    headers: parseJson(row.headers, []),
    query: parseJson(row.query, []),
    body: parseJson(row.body, { mode: "none", raw: "" }),
    auth: parseJson(row.auth, { type: "none", in: "header" }),
    docs: row.docs,
    sortOrder: row.sort_order,
    rev: row.rev ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export async function listCollections(projectId: string): Promise<ApiCollection[]> {
  return (await listCollectionRows(projectId)).map(serializeCollection);
}

export async function findCollection(projectId: string, id: string): Promise<ApiCollection | null> {
  const row = await getCollectionRow(id);
  if (!row || row.project_id !== projectId) return null;
  return serializeCollection(row);
}

export async function requireCollection(projectId: string, id: string): Promise<ApiCollection> {
  const collection = await findCollection(projectId, id);
  if (!collection) {
    throw new ApiClientError(404, "not_found", "Collection API tidak ditemukan.");
  }
  return collection;
}

async function uniqueCollectionSlug(projectId: string, base: string): Promise<string> {
  const existing = await listCollectionRows(projectId);
  const taken = new Set(existing.map((row) => row.slug));
  let candidate = assertSlug(base);
  let index = 2;
  while (taken.has(candidate)) {
    candidate = `${base}-${index++}`;
    if (index > 500) throw new ApiClientError(409, "conflict", "Terlalu banyak slug serupa.");
  }
  return candidate;
}

export async function createCollection(
  projectId: string,
  input: ApiCollectionInput,
): Promise<ApiCollection> {
  const slug = await uniqueCollectionSlug(projectId, input.slug ?? slugify(input.name, "api"));
  const now = new Date().toISOString();
  const row = {
    id: crypto.randomUUID(),
    project_id: projectId,
    name: input.name,
    slug,
    storage: input.storage,
    git_scope: DEFAULT_GIT_SCOPE as ApiGitScope,
    repo_root: null,
    worktree_path: null,
    branch: null,
    base_ref: null,
    last_commit: null,
    remote_url: null,
    allow_localhost: input.allowLocalhost ? 1 : 0,
    created_at: now,
    updated_at: now,
  };
  await insertCollectionRow(row);
  return serializeCollection((await getCollectionRow(row.id))!);
}

export async function updateCollection(
  projectId: string,
  id: string,
  input: { name?: string; slug?: string; allowLocalhost?: boolean },
): Promise<ApiCollection> {
  const collection = await requireCollection(projectId, id);
  const patch: Parameters<typeof updateCollectionRow>[1] = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.allowLocalhost !== undefined) patch.allow_localhost = input.allowLocalhost ? 1 : 0;
  if (input.slug !== undefined && input.slug !== collection.slug) {
    const rows = await listCollectionRows(projectId);
    if (rows.some((row) => row.slug === input.slug && row.id !== id)) {
      throw new ApiClientError(409, "conflict", `Slug collection sudah dipakai: ${input.slug}`);
    }
    patch.slug = assertSlug(input.slug);
  }
  await updateCollectionRow(id, patch);
  return (await findCollection(projectId, id))!;
}

export async function deleteCollection(projectId: string, id: string): Promise<void> {
  await requireCollection(projectId, id);
  await deleteCollectionRow(id);
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export async function listRequests(collectionId: string): Promise<ApiRequestRecord[]> {
  return (await listRequestRows(collectionId)).map(serializeRequest);
}

export async function getRequest(
  collectionId: string,
  slug: string,
): Promise<ApiRequestRecord> {
  const row = await getRequestRow(collectionId, slug);
  if (!row) throw new ApiClientError(404, "not_found", `Request tidak ditemukan: ${slug}`);
  return serializeRequest(row);
}

async function uniqueRequestSlug(
  collectionId: string,
  base: string,
  ignoreSlug?: string,
): Promise<string> {
  const rows = await listRequestRows(collectionId);
  const taken = new Set(rows.map((row) => row.slug));
  if (ignoreSlug) taken.delete(ignoreSlug);
  let candidate = assertSlug(base);
  let index = 2;
  while (taken.has(candidate)) {
    candidate = `${base}-${index++}`;
    if (index > 500) throw new ApiClientError(409, "conflict", "Terlalu banyak slug serupa.");
  }
  return candidate;
}

export async function createRequest(
  collectionId: string,
  input: ApiRequestInput,
): Promise<ApiRequestRecord> {
  const folder = (input.folder ?? "").replace(/^\/+|\/+$/g, "");
  const slug = await uniqueRequestSlug(collectionId, input.slug ?? slugify(input.name, "request"));
  const rows = await listRequestRows(collectionId);
  const sortOrder = rows.length === 0
    ? 0
    : Math.max(...rows.filter((row) => row.folder_path === folder).map((row) => row.sort_order)) +
      1;
  const now = new Date().toISOString();
  const row: ApiRequestRow = {
    id: crypto.randomUUID(),
    collection_id: collectionId,
    folder_path: folder,
    slug,
    name: input.name,
    method: input.method,
    url: input.url,
    headers: JSON.stringify(input.headers),
    query: JSON.stringify(input.query),
    body: JSON.stringify(input.body),
    auth: JSON.stringify(input.auth),
    docs: input.docs,
    sort_order: Number.isFinite(sortOrder) ? sortOrder : 0,
    rev: null,
    created_at: now,
    updated_at: now,
  };
  row.rev = await contentRev(JSON.stringify({ ...input, slug }));
  await insertRequestRow(row);
  return serializeRequest((await getRequestRow(collectionId, slug))!);
}

export async function updateRequest(
  collectionId: string,
  slug: string,
  input: unknown,
): Promise<ApiRequestRecord> {
  const existing = await getRequestRow(collectionId, slug);
  if (!existing) throw new ApiClientError(404, "not_found", `Request tidak ditemukan: ${slug}`);
  const parsed = ApiRequestUpdateInput.safeParse(input);
  if (!parsed.success) {
    throw new ApiClientError(
      400,
      "invalid_input",
      "Input request tidak valid.",
      parsed.error.issues,
    );
  }
  const data = parsed.data;
  const patch: Partial<ApiRequestRow> = { updated_at: new Date().toISOString() };
  if (data.name !== undefined) patch.name = data.name;
  if (data.method !== undefined) patch.method = data.method;
  if (data.url !== undefined) patch.url = data.url;
  if (data.folder !== undefined) patch.folder_path = data.folder.replace(/^\/+|\/+$/g, "");
  if (data.headers !== undefined) patch.headers = JSON.stringify(data.headers);
  if (data.query !== undefined) patch.query = JSON.stringify(data.query);
  if (data.body !== undefined) patch.body = JSON.stringify(data.body);
  if (data.auth !== undefined) patch.auth = JSON.stringify(data.auth);
  if (data.docs !== undefined) patch.docs = data.docs;
  if (data.sortOrder !== undefined) patch.sort_order = data.sortOrder;
  if (data.slug !== undefined && data.slug !== slug) {
    patch.slug = await uniqueRequestSlug(collectionId, data.slug, slug);
  }
  const merged = { ...existing, ...patch };
  patch.rev = await contentRev(
    JSON.stringify(REQUEST_FIELDS.map((field) => {
      switch (field) {
        case "folder":
          return merged.folder_path;
        case "headers":
          return parseJson(merged.headers, []);
        case "query":
          return parseJson(merged.query, []);
        case "body":
          return parseJson(merged.body, {});
        case "auth":
          return parseJson(merged.auth, {});
        default:
          return merged[field as "name" | "method" | "url" | "docs"];
      }
    })),
  );
  await updateRequestRow(existing.id, patch);
  const nextSlug = patch.slug ?? slug;
  return serializeRequest((await getRequestRow(collectionId, nextSlug))!);
}

export async function deleteRequest(collectionId: string, slug: string): Promise<void> {
  const row = await getRequestRow(collectionId, slug);
  if (!row) throw new ApiClientError(404, "not_found", `Request tidak ditemukan: ${slug}`);
  await deleteRequestRow(row.id);
}

export async function reorderRequests(collectionId: string, order: string[]): Promise<void> {
  let index = 0;
  for (const slug of order) {
    const row = await getRequestRow(collectionId, slug);
    if (!row) continue;
    await updateRequestRow(row.id, {
      sort_order: index++,
      updated_at: new Date().toISOString(),
    });
  }
}

// ---------------------------------------------------------------------------
// Environments (secret hanya di SQLite)
// ---------------------------------------------------------------------------

function parseVariables(raw: string): ApiVariable[] {
  const parsed = parseJson<ApiVariable[]>(raw, []);
  return Array.isArray(parsed)
    ? parsed.map((variable) => ({
      key: String(variable.key ?? ""),
      value: String(variable.value ?? ""),
      enabled: variable.enabled !== false,
      secret: variable.secret === true,
    }))
    : [];
}

function serializeEnvironment(row: ApiEnvironmentRow): ApiEnvironment {
  return maskEnvironment({
    id: row.id,
    name: row.name,
    variables: parseVariables(row.variables),
    isDefault: row.is_default === 1,
  });
}

export async function getEnvironments(collectionId: string): Promise<ApiEnvironment[]> {
  return (await listEnvironmentRows(collectionId)).map(serializeEnvironment);
}

/**
 * Simpan seluruh environment collection. Nilai secret:
 * - `value` kosong + `hasValue` → pertahankan ciphertext lama (klien tidak
 *   pernah menerima nilai asli, jadi tidak mungkin mengirim balik),
 * - selain itu → enkripsi `enc:v1:`.
 */
export async function saveEnvironments(
  collectionId: string,
  environments: ApiEnvironmentInput[],
): Promise<ApiEnvironment[]> {
  if (environments.length > 20) {
    throw new ApiClientError(400, "invalid_input", "Maksimal 20 environment.");
  }
  const existing = await listEnvironmentRows(collectionId);
  const byName = new Map(existing.map((row) => [row.name, row]));

  for (const environment of environments) {
    const previous = byName.get(environment.name);
    const previousVars = previous ? parseVariables(previous.variables) : [];
    const variables: ApiVariable[] = [];
    for (const variable of environment.variables) {
      if (variable.secret) {
        const before = previousVars.find((item) => item.key === variable.key);
        const keep = variable.value === "" && before?.value;
        const value = keep ? before!.value : (await encryptSecretValue(variable.value)) ?? "";
        variables.push({
          key: variable.key,
          value,
          enabled: variable.enabled,
          secret: true,
        });
        continue;
      }
      variables.push({
        key: variable.key,
        value: variable.value,
        enabled: variable.enabled,
        secret: false,
      });
    }
    const now = new Date().toISOString();
    await upsertEnvironmentRow({
      id: previous?.id ?? crypto.randomUUID(),
      collection_id: collectionId,
      name: environment.name,
      variables: JSON.stringify(variables),
      is_default: environment.isDefault ? 1 : 0,
      created_at: previous?.created_at ?? now,
      updated_at: now,
    });
  }

  const names = new Set(environments.map((environment) => environment.name));
  for (const row of existing) {
    if (!names.has(row.name)) await deleteEnvironmentRow(collectionId, row.name);
  }

  if (environments.some((environment) => environment.isDefault)) {
    const first = environments.find((environment) => environment.isDefault)!;
    for (const environment of environments) {
      if (environment === first) continue;
      const row = (await listEnvironmentRows(collectionId))
        .find((item) => item.name === environment.name);
      if (row && row.is_default === 1) {
        await upsertEnvironmentRow({ ...row, is_default: 0, updated_at: new Date().toISOString() });
      }
    }
  }

  return await getEnvironments(collectionId);
}

/**
 * Variabel siap pakai untuk `send.ts` (secret didekripsi in-memory).
 * Jangan pernah mengembalikan hasil fungsi ini ke klien.
 */
export async function resolveVariables(
  collectionId: string,
  environmentName?: string,
): Promise<Record<string, string>> {
  const rows = await listEnvironmentRows(collectionId);
  const chosen = environmentName
    ? rows.find((row) => row.name === environmentName)
    : rows.find((row) => row.is_default === 1) ?? rows[0];
  if (!chosen) return {};
  const variables = parseVariables(chosen.variables);
  const map: Record<string, string> = {};
  for (const variable of variables) {
    if (!variable.enabled) continue;
    if (!variable.key) continue;
    map[variable.key] = variable.secret
      ? (await decryptSecretValue(variable.value)) ?? ""
      : variable.value;
  }
  return map;
}

/** Export variabel apa adanya (dipakai migrasi `local → git`; secret tetap di SQLite). */
export async function exportEnvironmentVariables(
  collectionId: string,
): Promise<Array<{ name: string; variables: ApiVariable[]; isDefault: boolean }>> {
  const rows = await listEnvironmentRows(collectionId);
  return rows.map((row) => ({
    name: row.name,
    variables: parseVariables(row.variables).map((variable) => ({
      ...variable,
      // Nilai secret tidak pernah keluar dari SQLite; file git hanya placeholder.
      value: variable.secret ? "" : variable.value,
    })),
    isDefault: row.is_default === 1,
  }));
}
