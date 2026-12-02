/**
 * Tool chat untuk **Menu API** (tab API collection).
 *
 * Tujuan: agent bisa membaca collection yang sedang dikembangkan dan langsung
 * menambahkan **sample request** tanpa membuka tab API.
 *
 * Aturan penting:
 * - dispatch mengikuti `collection.storage` (`local` → SQLite, `git` → file JSON
 *   di worktree/folder git) supaya sample tetap bisa ditambah walau pilihan API
 *   **bukan** storage local,
 * - nilai bertanda `secret` + token/password auth **tidak** dikirim ke LLM
 *   (dimask `••••••`); saat update, nilai mask dikembalikan dari data lama
 *   sehingga rahasia tidak tertimpa placeholder,
 * - slug/nama collection boleh dipakai sebagai alamat (model tidak perlu hafal id).
 */
import {
  ApiRequestInput,
  ApiRequestUpdateInput,
  type ApiKeyValueInput,
} from "../../config/schema-api.ts";
import * as gitStore from "../api-client/store-git.ts";
import * as local from "../api-client/store-local.ts";
import type {
  ApiCollection,
  ApiEnvironment,
  ApiRequestRecord,
} from "../api-client/types.ts";
import type { ToolDef } from "./types.ts";

const MAX_RESULT = 60_000;
const MASK = "••••••";
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const AUTH_KEYS = ["token", "password", "value"] as const;

function clip(value: unknown): string {
  return JSON.stringify(value).slice(0, MAX_RESULT);
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `Error: ${message || "gagal mengakses API collection"}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function collectionSummary(collection: ApiCollection): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: collection.id,
    name: collection.name,
    slug: collection.slug,
    storage: collection.storage,
    allowLocalhost: collection.allowLocalhost,
  };
  if (collection.storage === "git") {
    base.gitScope = collection.gitScope ?? "worktree";
    base.gitSource = collection.gitSource ?? "existing";
    base.branch = collection.branch ?? undefined;
    base.worktreeReady = Boolean(collection.worktreePath);
    base.worktreePath = collection.worktreePath ?? undefined;
  }
  return base;
}

function maskKeyValues(values: ApiKeyValueInput[]): ApiKeyValueInput[] {
  return values.map((entry) => entry.secret && entry.value
    ? { ...entry, value: MASK }
    : { ...entry });
}

function maskAuth(auth: ApiRequestRecord["auth"]): ApiRequestRecord["auth"] {
  const next = { ...auth };
  for (const key of AUTH_KEYS) {
    if (next[key]) next[key] = MASK;
  }
  return next;
}

function requestSummary(request: ApiRequestRecord): Record<string, unknown> {
  return {
    slug: request.slug,
    name: request.name,
    folder: request.folder,
    method: request.method,
    url: request.url,
    invalid: request.invalid || undefined,
    error: request.error,
  };
}

function requestDetail(request: ApiRequestRecord): Record<string, unknown> {
  const docs = request.docs.length > 4000
    ? `${request.docs.slice(0, 4000)}\n…(dipotong)`
    : request.docs;
  return {
    ...requestSummary(request),
    headers: maskKeyValues(request.headers),
    query: maskKeyValues(request.query),
    body: request.body,
    auth: maskAuth(request.auth),
    docs,
  };
}

async function requireCollection(
  projectId: string,
  raw: unknown,
): Promise<ApiCollection> {
  const wanted = typeof raw === "string" ? raw.trim() : "";
  const collections = await local.listCollections(projectId);
  const available = collections.map((collection) =>
    `${collection.name} (${collection.slug} · ${collection.id})`
  ).join(", ") || "(belum ada)";
  if (!wanted) {
    throw new Error(`collection wajib diisi. Tersedia: ${available}.`);
  }
  const lower = wanted.toLowerCase();
  const byId = collections.find((collection) => collection.id === wanted);
  if (byId) return byId;
  const bySlug = collections.find((collection) => collection.slug.toLowerCase() === lower);
  if (bySlug) return bySlug;
  const byName = collections.filter((collection) => collection.name.toLowerCase() === lower);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new Error(`Nama collection "${wanted}" ambigu; pakai id atau slug.`);
  }
  const byPrefix = collections.filter((collection) =>
    collection.id.toLowerCase().startsWith(lower)
  );
  if (byPrefix.length === 1) return byPrefix[0];
  throw new Error(`Collection API "${wanted}" tidak ditemukan. Tersedia: ${available}.`);
}

function isGitCollection(collection: ApiCollection): boolean {
  return collection.storage === "git";
}

function assertGitReady(collection: ApiCollection): void {
  if (isGitCollection(collection) && !collection.worktreePath) {
    throw new Error(
      "Collection git ini belum punya worktree/folder. Jalankan Setup Git di panel API dulu.",
    );
  }
}

async function listRequestsFor(collection: ApiCollection): Promise<ApiRequestRecord[]> {
  assertGitReady(collection);
  return isGitCollection(collection)
    ? await gitStore.listRequests(collection)
    : await local.listRequests(collection.id);
}

async function getRequestFor(
  collection: ApiCollection,
  slug: string,
): Promise<ApiRequestRecord> {
  assertGitReady(collection);
  return isGitCollection(collection)
    ? await gitStore.getRequest(collection, slug)
    : await local.getRequest(collection.id, slug);
}

async function createRequestFor(
  collection: ApiCollection,
  input: ApiRequestInput,
): Promise<ApiRequestRecord> {
  assertGitReady(collection);
  return isGitCollection(collection)
    ? await gitStore.createRequest(collection, input)
    : await local.createRequest(collection.id, input);
}

async function updateRequestFor(
  collection: ApiCollection,
  slug: string,
  patch: unknown,
): Promise<ApiRequestRecord> {
  assertGitReady(collection);
  return isGitCollection(collection)
    ? await gitStore.updateRequest(collection, slug, patch)
    : await local.updateRequest(collection.id, slug, patch);
}

async function listEnvironmentsFor(collection: ApiCollection): Promise<ApiEnvironment[]> {
  assertGitReady(collection);
  return isGitCollection(collection)
    ? await gitStore.getEnvironments(collection)
    : await local.getEnvironments(collection.id);
}

function normalizeKeyValues(value: unknown): ApiKeyValueInput[] | null {
  if (!Array.isArray(value)) return null;
  return value.slice(0, 100).map((item) => {
    const entry = isRecord(item) ? item : {};
    return {
      key: typeof entry.key === "string" ? entry.key : "",
      value: typeof entry.value === "string" ? entry.value : "",
      enabled: entry.enabled !== false,
      secret: entry.secret === true,
    };
  });
}

function pickBody(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const body: Record<string, unknown> = {};
  if (typeof value.mode === "string") body.mode = value.mode;
  if (typeof value.raw === "string") body.raw = value.raw;
  return body;
}

function pickAuth(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const auth: Record<string, unknown> = {};
  for (const key of ["type", "token", "username", "password", "key", "value", "in"] as const) {
    if (typeof value[key] === "string") auth[key] = value[key];
  }
  return auth;
}

function requestInputFromArgs(
  args: Record<string, unknown>,
  withSlug = false,
): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  if (typeof args.name === "string") input.name = args.name.trim();
  if (withSlug && typeof args.slug === "string") input.slug = args.slug.trim();
  if (typeof args.folder === "string") input.folder = args.folder.trim();
  if (typeof args.method === "string") input.method = args.method.trim().toUpperCase();
  if (typeof args.url === "string") input.url = args.url.trim();
  if (typeof args.docs === "string") input.docs = args.docs;
  const headers = normalizeKeyValues(args.headers);
  if (headers) input.headers = headers;
  const query = normalizeKeyValues(args.query);
  if (query) input.query = query;
  const body = pickBody(args.body);
  if (body) input.body = body;
  const auth = pickAuth(args.auth);
  if (auth) input.auth = auth;
  return input;
}

function restoreMaskedValues(
  incoming: ApiKeyValueInput[],
  current: ApiKeyValueInput[],
): ApiKeyValueInput[] {
  const byKey = new Map(current.map((entry) => [entry.key, entry]));
  return incoming.map((entry, index) => {
    if (entry.value !== MASK) return entry;
    const previous = byKey.get(entry.key) ?? current[index];
    return { ...entry, value: previous?.value ?? "" };
  });
}

function requestPatchFromArgs(
  args: Record<string, unknown>,
  current: ApiRequestRecord,
): Record<string, unknown> {
  // `slug` argumen adalah alamat request, bukan permintaan rename.
  const patch = requestInputFromArgs(args);
  if (Array.isArray(patch.headers)) {
    patch.headers = restoreMaskedValues(
      patch.headers as ApiKeyValueInput[],
      current.headers,
    );
  }
  if (Array.isArray(patch.query)) {
    patch.query = restoreMaskedValues(patch.query as ApiKeyValueInput[], current.query);
  }
  if (patch.body) {
    patch.body = { ...current.body, ...(patch.body as Record<string, unknown>) };
  }
  if (patch.auth) {
    const merged = {
      ...current.auth,
      ...(patch.auth as Record<string, unknown>),
    } as ApiRequestRecord["auth"];
    for (const key of AUTH_KEYS) {
      if (merged[key] === MASK) merged[key] = current.auth[key];
    }
    patch.auth = merged;
  }
  return patch;
}

function invalidInput(error: {
  issues: Array<{ path: Array<string | number>; message: string }>;
}): string {
  const issue = error.issues[0];
  const at = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
  return `Error: input request tidak valid (${at}${issue?.message ?? "invalid"}).`;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export async function listApiCollectionsTool(projectId: string): Promise<string> {
  try {
    const collections = await local.listCollections(projectId);
    if (collections.length === 0) {
      return clip({
        collections: [],
        note: "Belum ada collection API di project ini. Buat collection dulu di tab API " +
          "(Menu API), lalu panggil tool ini lagi.",
      });
    }
    const rows = await Promise.all(collections.map(async (collection) => {
      let requestCount: number | null = null;
      try {
        requestCount = (await listRequestsFor(collection)).length;
      } catch {
        requestCount = null;
      }
      return { ...collectionSummary(collection), requestCount };
    }));
    return clip({
      collections: rows,
      note: "Panggil get_api_collection (id/slug/nama) untuk melihat sample, lalu " +
        "create_api_request untuk menambah sample baru.",
    });
  } catch (error) {
    return errorText(error);
  }
}

export async function getApiCollectionTool(
  projectId: string,
  args: Record<string, unknown>,
): Promise<string> {
  try {
    const collection = await requireCollection(projectId, args.collection);
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    if (slug) {
      return clip({
        collection: collectionSummary(collection),
        request: requestDetail(await getRequestFor(collection, slug)),
      });
    }
    const requests = await listRequestsFor(collection);
    const environments = await listEnvironmentsFor(collection).catch((): ApiEnvironment[] => []);
    return clip({
      collection: collectionSummary(collection),
      requests: requests.map(requestSummary),
      environments: environments.map((environment) => ({
        name: environment.name,
        isDefault: environment.isDefault,
        variables: environment.variables.map((variable) => ({
          key: variable.key,
          enabled: variable.enabled,
          secret: variable.secret || undefined,
          value: variable.secret ? MASK : variable.value,
        })),
      })),
      note: requests.length
        ? "Nilai secret dimask. Kirim `slug` untuk detail satu request."
        : "Collection ini belum punya sample request.",
    });
  } catch (error) {
    return errorText(error);
  }
}

export async function createApiRequestTool(
  projectId: string,
  args: Record<string, unknown>,
): Promise<string> {
  try {
    const collection = await requireCollection(projectId, args.collection);
    const input = requestInputFromArgs(args, true);
    if (typeof input.name !== "string" || !input.name.trim()) {
      return "Error: name request wajib diisi.";
    }
    const parsed = ApiRequestInput.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    const created = await createRequestFor(collection, parsed.data);
    return clip({
      ok: true,
      collection: collectionSummary(collection),
      request: requestDetail(created),
      note: isGitCollection(collection)
        ? "Sample ditulis sebagai file JSON di collection git; commit/push lewat panel API " +
          "atau panel Git project."
        : "Sample tersimpan di SQLite (storage local) dan langsung tampil di tab API.",
    });
  } catch (error) {
    return errorText(error);
  }
}

export async function updateApiRequestTool(
  projectId: string,
  args: Record<string, unknown>,
): Promise<string> {
  try {
    const collection = await requireCollection(projectId, args.collection);
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!slug) return "Error: slug request wajib diisi.";
    const current = await getRequestFor(collection, slug);
    const patch = requestPatchFromArgs(args, current);
    if (Object.keys(patch).length === 0) {
      return "Error: tidak ada field yang diubah (kirim name/url/method/headers/query/body/auth/docs).";
    }
    const parsed = ApiRequestUpdateInput.safeParse(patch);
    if (!parsed.success) return invalidInput(parsed.error);
    const updated = await updateRequestFor(collection, slug, parsed.data);
    return clip({
      ok: true,
      collection: collectionSummary(collection),
      request: requestDetail(updated),
    });
  } catch (error) {
    return errorText(error);
  }
}

export async function executeApiTool(
  projectId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  switch (name) {
    case "list_api_collections":
      return await listApiCollectionsTool(projectId);
    case "get_api_collection":
      return await getApiCollectionTool(projectId, args);
    case "create_api_request":
      return await createApiRequestTool(projectId, args);
    case "update_api_request":
      return await updateApiRequestTool(projectId, args);
    default:
      return `Unknown tool: ${name}`;
  }
}

const KEY_VALUE_SCHEMA = {
  type: "array",
  description: "Rows { key, value, enabled?, secret? }.",
  items: {
    type: "object",
    properties: {
      key: { type: "string" },
      value: { type: "string" },
      enabled: { type: "boolean" },
      secret: { type: "boolean" },
    },
    required: ["key", "value"],
  },
};

const BODY_SCHEMA = {
  type: "object",
  properties: {
    mode: { type: "string", enum: ["none", "json", "raw", "urlencoded"] },
    raw: { type: "string", description: "Raw body; JSON string when mode=json." },
  },
};

const AUTH_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string", enum: ["none", "bearer", "basic", "apiKey"] },
    token: { type: "string" },
    username: { type: "string" },
    password: { type: "string" },
    key: { type: "string" },
    value: { type: "string" },
    in: { type: "string", enum: ["header", "query"] },
  },
};

const REQUEST_FIELDS = {
  collection: {
    type: "string",
    description: "Collection id, slug, or name (from list_api_collections).",
  },
  name: { type: "string", description: "Request name, e.g. \"Get user\"." },
  slug: { type: "string", description: "Optional key/file slug (default from name)." },
  folder: { type: "string", description: "Optional folder inside the collection." },
  method: { type: "string", enum: METHODS },
  url: { type: "string", description: "URL or template, e.g. {{baseUrl}}/users/1." },
  headers: KEY_VALUE_SCHEMA,
  query: KEY_VALUE_SCHEMA,
  body: BODY_SCHEMA,
  auth: AUTH_SCHEMA,
  docs: { type: "string", description: "Markdown documentation for the sample." },
};

export const API_READ_TOOLS: ToolDef[] = [
  {
    name: "list_api_collections",
    description:
      "List the project's API collections (Menu API tab): storage local|git, branch, and request " +
      "count. Call this first when working on an API collection.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_api_collection",
    description:
      "Read one API collection by id, slug, or name. Without `slug` it lists saved sample requests " +
      "and environments; with `slug` it returns that request in detail. Secret values are masked. " +
      "Works for local SQLite and git collections.",
    parameters: {
      type: "object",
      properties: {
        collection: REQUEST_FIELDS.collection,
        slug: { type: "string", description: "Optional request slug for full detail." },
      },
      required: ["collection"],
    },
  },
];

export const API_WRITE_TOOLS: ToolDef[] = [
  {
    name: "create_api_request",
    description:
      "Add a sample request to an API collection (local SQLite or git/worktree collection). " +
      "Use it when developing or documenting an API so the sample appears immediately in the API " +
      "tab. Mutations apply immediately (no Review needed).",
    parameters: {
      type: "object",
      properties: REQUEST_FIELDS,
      required: ["collection", "name"],
    },
  },
  {
    name: "update_api_request",
    description:
      "Update an existing sample request by slug (partial patch). Masked secret values sent back " +
      "are restored from stored data. Works for local SQLite and git collections.",
    parameters: {
      type: "object",
      properties: {
        collection: REQUEST_FIELDS.collection,
        slug: { type: "string", description: "Slug of the request to update." },
        name: REQUEST_FIELDS.name,
        folder: REQUEST_FIELDS.folder,
        method: REQUEST_FIELDS.method,
        url: REQUEST_FIELDS.url,
        headers: REQUEST_FIELDS.headers,
        query: REQUEST_FIELDS.query,
        body: REQUEST_FIELDS.body,
        auth: REQUEST_FIELDS.auth,
        docs: REQUEST_FIELDS.docs,
      },
      required: ["collection", "slug"],
    },
  },
];
