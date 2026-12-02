/**
 * Import **Postman Collection v2.1** + Environment (LOCAL-0FD230).
 *
 * Sintaks variabel `{{var}}` Postman identik dengan pilihan kita, jadi `url.raw`
 * dipakai apa adanya (mapping hampir 1:1).
 *
 * Best-effort: item yang tidak didukung (`formdata`, `file`, auth OAuth2/AWSv4)
 * **tidak** menggagalkan import — request tetap dibuat tanpa bagian tersebut dan
 * dilaporkan di `unsupported`. Mode `preview` tidak menulis apa pun ke storage.
 */
import type { ApiRequestInput, ApiVariableInput } from "../../config/schema-api.ts";
import { API_SECRET_KEYWORDS } from "../../config/schema-api.ts";
import * as local from "./store-local.ts";
import type { ApiCollection } from "./types.ts";

export interface UnsupportedItem {
  path: string;
  reason: string;
}

export interface ParsedCollection {
  name: string;
  requests: ApiRequestInput[];
  folders: string[];
  unsupported: UnsupportedItem[];
}

export interface ParsedEnvironment {
  name: string;
  variables: ApiVariableInput[];
}

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isCollection(raw: Json): boolean {
  const info = asObject(raw.info);
  const schema = str(info?.schema);
  return Array.isArray(raw.item) || schema.includes("collection");
}

function detectKind(raw: Json): "collection" | "environment" | "unknown" {
  if (isCollection(raw)) return "collection";
  if (Array.isArray(raw.values) && (raw.name !== undefined || raw._postman_variable_scope)) {
    return "environment";
  }
  return "unknown";
}

function flattenUrl(url: unknown): string {
  if (typeof url === "string") return url;
  const obj = asObject(url);
  if (!obj) return "";
  const raw = str(obj.raw);
  if (raw) return raw;
  const host = Array.isArray(obj.host) ? obj.host.map(str).join(".") : str(obj.host);
  const segments = asArray(obj.path).map(str).join("/");
  return `${host}${segments ? `/${segments}` : ""}`;
}

function mapAuth(
  auth: unknown,
  path: string,
  unsupported: UnsupportedItem[],
): ApiRequestInput["auth"] {
  const obj = asObject(auth);
  const type = str(obj?.type);
  if (!obj || !type || type === "noauth") return { type: "none", in: "header" };
  const params = obj[type];
  const pick = (key: string): string => {
    if (Array.isArray(params)) {
      const found = params
        .map((item) => asObject(item))
        .find((item) => str(item?.key) === key);
      return str(found?.value);
    }
    const record = asObject(params) ?? {};
    const entry = asObject(record[key]);
    return str(entry?.value) || str(record[key]);
  };
  if (type === "bearer") {
    return { type: "bearer", token: pick("token"), in: "header" };
  }
  if (type === "basic") {
    return {
      type: "basic",
      username: pick("username"),
      password: pick("password"),
      in: "header",
    };
  }
  if (type === "apikey") {
    return {
      type: "apiKey",
      key: pick("key"),
      value: pick("value"),
      in: pick("in") === "query" ? "query" : "header",
    };
  }
  unsupported.push({ path, reason: `auth \`${type}\` belum didukung (v1: bearer/basic/apiKey)` });
  return { type: "none", in: "header" };
}

function mapHeaders(value: unknown): ApiRequestInput["headers"] {
  return asArray(value).slice(0, 100).map((item) => {
    const entry = asObject(item) ?? {};
    return {
      key: str(entry.key),
      value: str(entry.value),
      enabled: entry.disabled !== true,
      secret: false,
    };
  }).filter((header) => header.key.length > 0);
}

function mapQuery(url: unknown): ApiRequestInput["query"] {
  const obj = asObject(url);
  return asArray(obj?.query).slice(0, 100).map((item) => {
    const entry = asObject(item) ?? {};
    return {
      key: str(entry.key),
      value: str(entry.value),
      enabled: entry.disabled !== true,
      secret: false,
    };
  }).filter((entry) => entry.key.length > 0);
}

function mapBody(
  body: unknown,
  path: string,
  unsupported: UnsupportedItem[],
): ApiRequestInput["body"] {
  const obj = asObject(body);
  if (!obj) return { mode: "none", raw: "" };
  const mode = str(obj.mode);
  if (mode === "raw") {
    const options = asObject(obj.options);
    const rawLanguage = str(asObject(options?.raw)?.language);
    const raw = str(obj.raw);
    const looksJson = rawLanguage === "json" || /^[\s]*[[{]/.test(raw);
    return { mode: looksJson ? "json" : "raw", raw };
  }
  if (mode === "urlencoded") {
    const pairs = asArray(obj.urlencoded)
      .map((item) => asObject(item) ?? {})
      .filter((entry) => entry.disabled !== true)
      .map((entry) =>
        `${encodeURIComponent(str(entry.key))}=${encodeURIComponent(str(entry.value))}`
      );
    return { mode: "urlencoded", raw: pairs.join("&") };
  }
  if (mode === "formdata" || mode === "file" || mode === "graphql") {
    unsupported.push({
      path,
      reason: `body mode \`${mode}\` belum didukung (v1: none/json/raw/urlencoded)`,
    });
    return { mode: "none", raw: "" };
  }
  return { mode: "none", raw: "" };
}

function uniqueSlug(base: string, taken: Set<string>): string {
  let slug = local.slugify(base, "request");
  let index = 2;
  while (taken.has(slug)) slug = `${base}-${index++}`;
  taken.add(slug);
  return slug;
}

/** Parse collection v2.1 → daftar request siap disimpan. */
export function parsePostmanCollection(raw: string): ParsedCollection {
  let parsed: Json;
  try {
    parsed = JSON.parse(raw) as Json;
  } catch (error) {
    throw new Error(`JSON tidak valid: ${(error as Error).message}`);
  }
  if (detectKind(parsed) !== "collection") {
    throw new Error("Berkas bukan Postman Collection v2.1 (field `info`/`item` tidak ada).");
  }

  const info = asObject(parsed.info) ?? {};
  const name = str(info.name) || "Imported collection";
  const requests: ApiRequestInput[] = [];
  const folders = new Set<string>();
  const unsupported: UnsupportedItem[] = [];
  const taken = new Set<string>();
  const folderSlugs = new Map<string, string>();

  const walk = (items: unknown[], path: string[]): void => {
    for (const item of asArray(items)) {
      const entry = asObject(item) ?? {};
      const itemName = str(entry.name) || "Untitled";
      const currentPath = [...path, itemName];
      const nested = asArray(entry.item);
      if (nested.length > 0) {
        const folderKey = currentPath.join("/");
        if (!folderSlugs.has(folderKey)) {
          folderSlugs.set(folderKey, local.slugify(itemName, "folder"));
        }
        folders.add(folderKey);
        walk(nested, currentPath);
        continue;
      }
      const request = asObject(entry.request);
      if (!request) {
        unsupported.push({ path: currentPath.join(" / "), reason: "item tanpa `request`" });
        continue;
      }
      const slug = uniqueSlug(itemName, taken);
      const folder = path
        .map((segment) =>
          folderSlugs.get(
            [...path.slice(0, path.indexOf(segment) + 1), segment].join("/"),
          ) ?? local.slugify(segment, "folder")
        )
        .join("/");
      const docs = [
        str(request.description),
        str(entry.description),
        unsupported.some((item) => item.path === currentPath.join(" / ")) ? "" : "",
      ].filter(Boolean).join("\n\n");
      requests.push({
        name: itemName,
        slug,
        folder,
        method: (str(request.method).toUpperCase() || "GET") as ApiRequestInput["method"],
        url: flattenUrl(request.url),
        headers: mapHeaders(request.header),
        query: mapQuery(request.url),
        body: mapBody(request.body, currentPath.join(" / "), unsupported),
        auth: mapAuth(request.auth, currentPath.join(" / "), unsupported),
        docs,
      });
    }
  };

  walk(asArray(parsed.item), []);
  return { name, requests, folders: [...folders], unsupported };
}

const SECRET_HINT = new RegExp(`(${API_SECRET_KEYWORDS.join("|")})`, "i");

/** Parse Postman Environment export → variabel (nilai sensitif ditandai `secret`). */
export function parsePostmanEnvironment(raw: string): ParsedEnvironment {
  let parsed: Json;
  try {
    parsed = JSON.parse(raw) as Json;
  } catch (error) {
    throw new Error(`JSON environment tidak valid: ${(error as Error).message}`);
  }
  if (detectKind(parsed) !== "environment") {
    throw new Error("Berkas bukan Postman Environment (field `values` tidak ada).");
  }
  const name = local.slugify(str(parsed.name) || "dev", "dev");
  const variables: ApiVariableInput[] = asArray(parsed.values).slice(0, 200).map((item) => {
    const entry = asObject(item) ?? {};
    const key = str(entry.key);
    const value = str(entry.value);
    return {
      key,
      value,
      enabled: entry.enabled !== false,
      secret: SECRET_HINT.test(key) || entry.type === "secret",
    };
  }).filter((variable) => variable.key.length > 0);
  return { name, variables };
}

export interface ImportPreview {
  collections: ParsedCollection[];
  environments: ParsedEnvironment[];
  requestCount: number;
  folderCount: number;
  environmentCount: number;
  unsupported: UnsupportedItem[];
  errors: string[];
}

/** Pratinjau murni: tidak menyentuh storage (dipakai tombol Pratinjau). */
export function previewPostman(payloads: string[]): ImportPreview {
  const collections: ParsedCollection[] = [];
  const environments: ParsedEnvironment[] = [];
  const errors: string[] = [];
  for (const payload of payloads) {
    if (!payload.trim()) continue;
    let kind: "collection" | "environment" | "unknown" = "unknown";
    try {
      kind = detectKind(JSON.parse(payload) as Json);
    } catch (error) {
      errors.push((error as Error).message);
      continue;
    }
    try {
      if (kind === "collection") collections.push(parsePostmanCollection(payload));
      else if (kind === "environment") environments.push(parsePostmanEnvironment(payload));
      else errors.push("Berkas tidak dikenali sebagai Postman collection/environment.");
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  return {
    collections,
    environments,
    requestCount: collections.reduce((total, item) => total + item.requests.length, 0),
    folderCount: collections.reduce((total, item) => total + item.folders.length, 0),
    environmentCount: environments.length,
    unsupported: collections.flatMap((item) => item.unsupported),
    errors,
  };
}

export interface ImportApplyResult {
  collection: ApiCollection;
  requests: number;
  environments: number;
  unsupported: UnsupportedItem[];
}

/** Terapkan hasil parse ke collection yang sudah ada. */
export async function applyPostman(
  projectId: string,
  collectionId: string,
  preview: ImportPreview,
): Promise<ImportApplyResult> {
  const collection = await local.requireCollection(projectId, collectionId);
  if (collection.storage !== "local") {
    throw new Error(
      "Import Postman ke collection git belum didukung langsung; " +
        "import ke collection lokal lalu migrasi ke git.",
    );
  }
  let requests = 0;
  for (const parsed of preview.collections) {
    for (const request of parsed.requests) {
      await local.createRequest(collectionId, request);
      requests += 1;
    }
  }
  if (preview.environments.length > 0) {
    const existing = await local.getEnvironments(collectionId);
    const byName = new Map(existing.map((environment) => [environment.name, environment]));
    for (const environment of preview.environments) {
      const previous = byName.get(environment.name);
      byName.set(environment.name, {
        name: environment.name,
        isDefault: previous?.isDefault ?? existing.length === 0,
        variables: [
          ...(previous?.variables ?? []).map((variable) => ({
            key: variable.key,
            value: variable.value,
            enabled: variable.enabled,
            secret: variable.secret,
          })),
          ...environment.variables.filter((incoming) =>
            !previous?.variables.some((variable) => variable.key === incoming.key)
          ),
        ],
      });
    }
    await local.saveEnvironments(collectionId, [...byName.values()]);
  }
  return {
    collection: await local.requireCollection(projectId, collectionId),
    requests,
    environments: preview.environments.length,
    unsupported: preview.unsupported,
  };
}
