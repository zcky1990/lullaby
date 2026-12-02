/**
 * Store mode `git` — satu file JSON per request di dalam **worktree terpisah**
 * (LOCAL-5C4DDE).
 *
 * Layout (di `api_collections.worktree_path`, di luar repo project):
 * ```
 * api-collection.json          # meta: name, version, auth default, urutan folder
 * environments/dev.json        # variabel non-secret
 * environments/dev.local.json  # GITIGNORED — override mesin (non-secret)
 * users/get-user.json          # 1 request = 1 file; subfolder = folder tree
 * .gitignore                   # *.local.json
 * ```
 *
 * Aturan keras:
 * - semua path lewat `resolveWithinRoot` (tolak `..` dan symlink escape),
 * - `SLUG_PATTERN` untuk nama file,
 * - **nilai secret tidak pernah ditulis**: secret tetap di SQLite terenkripsi,
 *   file git hanya berisi placeholder `{{var}}` yang dibuat user sendiri,
 * - loader defect-tolerant: JSON rusak ditandai `invalid`, tidak melempar.
 */
import {
  type ApiAuthInput,
  type ApiBodyInput,
  type ApiEnvironmentInput,
  type ApiKeyValueInput,
  type ApiRequestInput,
  ApiRequestUpdateInput,
} from "../../config/schema-api.ts";
import {
  isSafeRelPath,
  listFilesWithinRoot,
  readWithinRoot,
  removeWithinRoot,
  resolveWithinRoot,
  writeWithinRoot,
} from "../../fs/paths-root.ts";
import {
  ApiClientError,
  type ApiCollection,
  type ApiEnvironment,
  type ApiRequestRecord,
  type ApiVariable,
} from "./types.ts";
import { contentRev, slugify } from "./store-local.ts";

export const META_FILE = "api-collection.json";
export const GITIGNORE = "*.local.json\n";
const ENV_DIR = "environments";
const SLUG_PATTERN = /^[a-zA-Z0-9_.-]+$/;

export interface ApiCollectionMeta {
  name: string;
  version: number;
  auth?: ApiAuthInput;
  /** Urutan folder tampilan (opsional, deterministik). */
  folders: string[];
}

function root(collection: ApiCollection): string {
  const path = collection.worktreePath?.trim();
  if (!path) {
    throw new ApiClientError(
      400,
      "git_error",
      "Collection ini belum punya worktree. Jalankan Setup Git dulu.",
    );
  }
  return path;
}

function assertSlug(value: string): string {
  if (!SLUG_PATTERN.test(value)) {
    throw new ApiClientError(
      400,
      "invalid_input",
      `Slug tidak valid: ${value} (hanya huruf, angka, titik, underscore, minus).`,
    );
  }
  return value;
}

function normalizeFolder(folder: string): string {
  const value = folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!value) return "";
  if (!isSafeRelPath(value)) {
    throw new ApiClientError(400, "invalid_input", `Folder tidak valid: ${folder}`);
  }
  return value;
}

/** JSON deterministik (key terurut) supaya diff git stabil. */
export function stableJson(value: unknown): string {
  const sort = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sort);
    if (input && typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(input as Record<string, unknown>).sort()) {
        out[key] = sort((input as Record<string, unknown>)[key]);
      }
      return out;
    }
    return input;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

function requestRelPath(slug: string): string {
  const clean = slug.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean) throw new ApiClientError(400, "invalid_input", "Slug request wajib diisi.");
  if (!isSafeRelPath(clean)) {
    throw new ApiClientError(400, "invalid_input", `Slug request tidak valid: ${slug}`);
  }
  for (const part of clean.split("/")) assertSlug(part);
  return `${clean}.json`;
}

function isRequestFile(rel: string): boolean {
  if (rel === META_FILE) return false;
  if (!rel.endsWith(".json")) return false;
  if (rel.startsWith(`${ENV_DIR}/`)) return false;
  return true;
}

function relToSlug(rel: string): string {
  return rel.replace(/\.json$/, "");
}

// ---------------------------------------------------------------------------
// Meta
// ---------------------------------------------------------------------------

export async function readMeta(collection: ApiCollection): Promise<ApiCollectionMeta> {
  const base = root(collection);
  const file = resolveWithinRoot(base, META_FILE);
  if (!file) throw new ApiClientError(400, "git_error", "Worktree tidak dapat diakses.");
  const raw = await readWithinRoot(base, META_FILE).catch(() => null);
  if (!raw) {
    throw new ApiClientError(
      400,
      "git_error",
      "api-collection.json tidak ditemukan di worktree. Jalankan Setup Git / Repair.",
    );
  }
  try {
    const parsed = JSON.parse(raw.content) as Record<string, unknown>;
    if (typeof parsed.name !== "string" || !parsed.name.trim()) {
      throw new Error("field name wajib");
    }
    return {
      name: parsed.name,
      version: typeof parsed.version === "number" ? parsed.version : 1,
      auth: parsed.auth as ApiAuthInput | undefined,
      folders: Array.isArray(parsed.folders) ? parsed.folders.map(String) : [],
    };
  } catch (error) {
    throw new ApiClientError(
      400,
      "git_error",
      `api-collection.json tidak valid: ${(error as Error).message}`,
    );
  }
}

export async function writeMeta(
  collection: ApiCollection,
  meta: ApiCollectionMeta,
): Promise<void> {
  await writeWithinRoot(root(collection), META_FILE, stableJson(meta));
}

export async function isValidCollectionDir(path: string): Promise<boolean> {
  const file = resolveWithinRoot(path, META_FILE);
  if (!file) return false;
  const raw = await readWithinRoot(path, META_FILE).catch(() => null);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw.content) as Record<string, unknown>;
    return typeof parsed.name === "string" && parsed.name.trim().length > 0;
  } catch {
    return false;
  }
}

/** Scaffold collection baru (dipakai Setup Git). */
export async function writeScaffold(
  path: string,
  meta: ApiCollectionMeta,
): Promise<{ files: string[] }> {
  const files: string[] = [];
  const put = async (rel: string, content: string) => {
    await writeWithinRoot(path, rel, content);
    files.push(rel);
  };
  await put(META_FILE, stableJson(meta));
  await put(".gitignore", GITIGNORE);
  await put(
    `${ENV_DIR}/dev.json`,
    stableJson({ name: "dev", variables: [], isDefault: true }),
  );
  await put(
    `${ENV_DIR}/dev.local.json`,
    stableJson({ name: "dev", variables: [], isDefault: false }),
  );
  await put(
    "users/get-user.json",
    stableJson({
      name: "Get user",
      method: "GET",
      url: "{{baseUrl}}/users/1",
      headers: [],
      query: [],
      body: { mode: "none", raw: "" },
      auth: { type: "none", in: "header" },
      docs: "Contoh request. Ubah `baseUrl` di environment dev.",
    }),
  );
  return { files };
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

interface RequestFile {
  name: string;
  method: string;
  url: string;
  headers: ApiKeyValueInput[];
  query: ApiKeyValueInput[];
  body: ApiBodyInput;
  auth: ApiAuthInput;
  docs: string;
}

const BODY_MODES = new Set(["none", "json", "raw", "urlencoded"]);
const AUTH_TYPES = new Set(["none", "bearer", "basic", "apiKey"]);

function parseKeyValues(value: unknown): ApiKeyValueInput[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).map((item) => {
    const entry = (item ?? {}) as Record<string, unknown>;
    return {
      key: String(entry.key ?? ""),
      value: String(entry.value ?? ""),
      enabled: entry.enabled !== false,
      secret: entry.secret === true,
    };
  });
}

/** Normalisasi file request yang mungkin rusak/tidak lengkap (defect-tolerant). */
function normalizeRequest(parsed: Record<string, unknown>): RequestFile {
  const mode = String((parsed.body as Record<string, unknown> | undefined)?.mode ?? "none");
  const authType = String((parsed.auth as Record<string, unknown> | undefined)?.type ?? "none");
  return {
    name: String(parsed.name ?? "Untitled"),
    method: String(parsed.method ?? "GET").toUpperCase(),
    url: String(parsed.url ?? ""),
    headers: parseKeyValues(parsed.headers),
    query: parseKeyValues(parsed.query),
    body: {
      mode: (BODY_MODES.has(mode) ? mode : "raw") as ApiBodyInput["mode"],
      raw: String((parsed.body as Record<string, unknown> | undefined)?.raw ?? ""),
    },
    auth: {
      type: (AUTH_TYPES.has(authType) ? authType : "none") as ApiAuthInput["type"],
      ...((parsed.auth as Record<string, unknown> | undefined) ?? {}),
      in: (parsed.auth as Record<string, unknown> | undefined)?.in === "query" ? "query" : "header",
    } as ApiAuthInput,
    docs: String(parsed.docs ?? ""),
  };
}

export async function listRequests(collection: ApiCollection): Promise<ApiRequestRecord[]> {
  const base = root(collection);
  const files = (await listFilesWithinRoot(base)).filter(isRequestFile).sort();
  const out: ApiRequestRecord[] = [];
  for (const rel of files) {
    const slug = relToSlug(rel);
    const raw = await readWithinRoot(base, rel).catch(() => null);
    if (!raw) {
      out.push(invalidRecord(slug, "File tidak dapat dibaca."));
      continue;
    }
    try {
      const parsed = JSON.parse(raw.content) as Record<string, unknown>;
      const request = normalizeRequest(parsed);
      out.push({
        slug,
        name: request.name,
        folder: slug.includes("/") ? slug.slice(0, slug.lastIndexOf("/")) : "",
        method: request.method,
        url: request.url,
        headers: request.headers,
        query: request.query,
        body: request.body,
        auth: request.auth,
        docs: request.docs,
        sortOrder: out.length,
        rev: await contentRev(raw.content),
      });
    } catch (error) {
      out.push(invalidRecord(slug, (error as Error).message));
    }
  }
  return out;
}

function invalidRecord(slug: string, error: string): ApiRequestRecord {
  return {
    slug,
    name: slug,
    folder: slug.includes("/") ? slug.slice(0, slug.lastIndexOf("/")) : "",
    method: "GET",
    url: "",
    headers: [],
    query: [],
    body: { mode: "none", raw: "" },
    auth: { type: "none", in: "header" },
    docs: "",
    sortOrder: 0,
    invalid: true,
    error,
  };
}

export async function getRequest(
  collection: ApiCollection,
  slug: string,
): Promise<ApiRequestRecord> {
  const base = root(collection);
  const rel = requestRelPath(slug);
  const raw = await readWithinRoot(base, rel).catch(() => null);
  if (!raw) {
    throw new ApiClientError(404, "not_found", `Request tidak ditemukan: ${slug}`);
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw.content) as Record<string, unknown>;
  } catch (error) {
    throw new ApiClientError(
      400,
      "invalid_input",
      `File request rusak (${slug}): ${(error as Error).message}`,
    );
  }
  const request = normalizeRequest(parsed);
  return {
    slug,
    name: request.name,
    folder: slug.includes("/") ? slug.slice(0, slug.lastIndexOf("/")) : "",
    method: request.method,
    url: request.url,
    headers: request.headers,
    query: request.query,
    body: request.body,
    auth: request.auth,
    docs: request.docs,
    sortOrder: 0,
    rev: await contentRev(raw.content),
  };
}

function filePayload(input: ApiRequestInput | RequestFile): RequestFile {
  return {
    name: input.name,
    method: input.method,
    url: input.url,
    headers: input.headers,
    query: input.query,
    body: input.body,
    auth: input.auth,
    docs: input.docs,
  };
}

export async function createRequest(
  collection: ApiCollection,
  input: ApiRequestInput,
): Promise<ApiRequestRecord> {
  const base = root(collection);
  const folder = normalizeFolder(input.folder ?? "");
  const fileSlug = assertSlug(input.slug ?? slugify(input.name, "request"));
  const existing = new Set(
    (await listFilesWithinRoot(base)).filter(isRequestFile).map(relToSlug),
  );
  let slug = folder ? `${folder}/${fileSlug}` : fileSlug;
  let index = 2;
  while (existing.has(slug)) {
    slug = folder ? `${folder}/${fileSlug}-${index++}` : `${fileSlug}-${index++}`;
  }
  await writeWithinRoot(base, requestRelPath(slug), stableJson(filePayload(input)));
  const meta = await readMeta(collection).catch(() => null);
  if (meta && folder && !meta.folders.includes(folder)) {
    await writeMeta(collection, { ...meta, folders: [...meta.folders, folder].sort() });
  }
  return await getRequest(collection, slug);
}

export async function updateRequest(
  collection: ApiCollection,
  slug: string,
  input: unknown,
): Promise<ApiRequestRecord> {
  const base = root(collection);
  const parsed = ApiRequestUpdateInput.safeParse(input);
  if (!parsed.success) {
    throw new ApiClientError(
      400,
      "invalid_input",
      "Input request tidak valid.",
      parsed.error.issues,
    );
  }
  const current = await getRequest(collection, slug);
  if (parsed.data.rev && current.rev && parsed.data.rev !== current.rev) {
    throw new ApiClientError(
      409,
      "conflict",
      "File request berubah di disk. Muat ulang lalu terapkan perubahan lagi.",
      { latest: current },
    );
  }
  const merged: ApiRequestInput = {
    name: parsed.data.name ?? current.name,
    folder: parsed.data.folder ?? current.folder,
    method: (parsed.data.method ?? current.method) as ApiRequestInput["method"],
    url: parsed.data.url ?? current.url,
    headers: parsed.data.headers ?? current.headers,
    query: parsed.data.query ?? current.query,
    body: parsed.data.body ?? current.body,
    auth: parsed.data.auth ?? current.auth,
    docs: parsed.data.docs ?? current.docs,
  };
  const nextSlug = parsed.data.slug && parsed.data.slug !== slug
    ? (mergeFolder(merged.folder, parsed.data.slug))
    : (parsed.data.folder
      ? mergeFolder(parsed.data.folder, slug.includes("/") ? slug.split("/").pop()! : slug)
      : slug);

  await writeWithinRoot(base, requestRelPath(nextSlug), stableJson(filePayload(merged)));
  if (nextSlug !== slug) await removeWithinRoot(base, requestRelPath(slug));
  return await getRequest(collection, nextSlug);
}

function mergeFolder(folder: string, slug: string): string {
  const cleanFolder = normalizeFolder(folder);
  const cleanSlug = slug.replace(/^\/+/, "");
  return cleanFolder ? `${cleanFolder}/${cleanSlug}` : cleanSlug;
}

export async function deleteRequest(collection: ApiCollection, slug: string): Promise<void> {
  const removed = await removeWithinRoot(root(collection), requestRelPath(slug));
  if (!removed) {
    throw new ApiClientError(404, "not_found", `Request tidak ditemukan: ${slug}`);
  }
}

export async function reorderRequests(
  collection: ApiCollection,
  order: string[],
): Promise<void> {
  const meta = await readMeta(collection).catch(() => null);
  const folders = new Set<string>();
  for (const slug of order) {
    const folder = slug.includes("/") ? slug.slice(0, slug.lastIndexOf("/")) : "";
    if (folder) folders.add(folder);
  }
  await writeMeta(collection, {
    name: meta?.name ?? collection.name,
    version: meta?.version ?? 1,
    auth: meta?.auth,
    folders: [...folders].sort(),
  });
}

// ---------------------------------------------------------------------------
// Environments (file git tidak pernah memuat nilai secret)
// ---------------------------------------------------------------------------

function envRelPath(name: string, local = false): string {
  const clean = assertSlug(name);
  return `${ENV_DIR}/${clean}${local ? ".local" : ""}.json`;
}

export async function getEnvironments(collection: ApiCollection): Promise<ApiEnvironment[]> {
  const base = root(collection);
  const files = (await listFilesWithinRoot(base))
    .filter((rel) => rel.startsWith(`${ENV_DIR}/`) && rel.endsWith(".json"))
    .filter((rel) => !rel.endsWith(".local.json"))
    .sort();
  const out: ApiEnvironment[] = [];
  for (const rel of files) {
    const name = rel.slice(ENV_DIR.length + 1).replace(/\.json$/, "");
    const raw = await readWithinRoot(base, rel).catch(() => null);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw.content) as Record<string, unknown>;
      const variables = Array.isArray(parsed.variables)
        ? parsed.variables.map((item) => {
          const entry = (item ?? {}) as Record<string, unknown>;
          return {
            key: String(entry.key ?? ""),
            value: String(entry.value ?? ""),
            enabled: entry.enabled !== false,
            secret: entry.secret === true,
          } satisfies ApiVariable;
        })
        : [];
      out.push({
        name,
        variables,
        isDefault: parsed.isDefault === true,
      });
    } catch {
      // file rusak diabaikan; collection tetap bisa dipakai
    }
  }
  return out;
}

export async function saveEnvironments(
  collection: ApiCollection,
  environments: ApiEnvironmentInput[],
): Promise<ApiEnvironment[]> {
  const base = root(collection);
  for (const environment of environments) {
    // Nilai secret tidak pernah ditulis ke file git — hanya variabel non-secret.
    const variables = environment.variables
      .filter((variable) => !variable.secret)
      .map((variable) => ({
        key: variable.key,
        value: variable.value,
        enabled: variable.enabled,
        secret: false,
      }));
    await writeWithinRoot(
      base,
      envRelPath(environment.name),
      stableJson({ name: environment.name, variables, isDefault: environment.isDefault }),
    );
    const local = resolveWithinRoot(base, envRelPath(environment.name, true));
    if (local && !(await Deno.stat(local).then(() => true).catch(() => false))) {
      await writeWithinRoot(
        base,
        envRelPath(environment.name, true),
        stableJson({ name: environment.name, variables: [], isDefault: false }),
      );
    }
  }
  return await getEnvironments(collection);
}

export async function resolveVariables(
  collection: ApiCollection,
  environmentName?: string,
): Promise<Record<string, string>> {
  const environments = await getEnvironments(collection);
  const chosen = environmentName
    ? environments.find((environment) => environment.name === environmentName)
    : environments.find((environment) => environment.isDefault) ?? environments[0];
  if (!chosen) return {};
  const map: Record<string, string> = {};
  for (const variable of chosen.variables) {
    if (!variable.enabled || !variable.key) continue;
    map[variable.key] = variable.value;
  }
  return map;
}
