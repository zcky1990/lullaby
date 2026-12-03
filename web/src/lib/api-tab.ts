/**
 * Helper murni Menu API (LOCAL-CE1CE6 / LOCAL-C2E9B7).
 *
 * Tanpa import React supaya bisa diuji vitest dan dipakai baik oleh panel
 * maupun tab request.
 */
import type { ApiKeyValue } from "@/lib/api-collections";

/** Kunci tab request: `api:${projectId}:${collectionId}:${slug}`. */
export function apiTabKey(projectId: string, collectionId: string, slug: string): string {
  return ["api", projectId, collectionId, slug].join(":");
}

/** Baca kembali kunci tab (dipakai saat restore session / context menu). */
export function parseApiTabKey(
  key: string,
): { projectId: string; collectionId: string; slug: string } | null {
  const parts = key.split(":");
  if (parts.length < 4 || parts[0] !== "api") return null;
  const [, projectId, collectionId, ...rest] = parts;
  const slug = rest.join(":");
  if (!projectId || !collectionId || !slug) return null;
  return { projectId, collectionId, slug };
}

/** Slug aman untuk nama file / kunci unik (selaras dengan server). */
export function slugify(value: string, fallback = "item"): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return slug || fallback;
}

/** `1024 → "1.0 KB"`, `1536 → "1.5 KB"`, `900 → "900 B"`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`;
}

/** `12 → "12 ms"`, `1500 → "1.50 s"`. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export type ParsedJson =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/** Parse body JSON dengan pesan error yang bisa ditampilkan (bukan throw). */
export function parseJsonBody(raw: string): ParsedJson {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

/** Beautify JSON; kembalikan input apa adanya bila tidak valid. */
export function formatJsonBody(raw: string): { text: string; formatted: boolean } {
  const parsed = parseJsonBody(raw);
  if (!parsed.ok || parsed.value === null) return { text: raw, formatted: false };
  return { text: JSON.stringify(parsed.value, null, 2), formatted: true };
}

const METHOD_TONE: Record<string, string> = {
  GET: "text-emerald-500",
  POST: "text-blue-500",
  PUT: "text-amber-500",
  PATCH: "text-violet-500",
  DELETE: "text-red-500",
  HEAD: "text-muted-foreground",
  OPTIONS: "text-muted-foreground",
};

export function methodTone(method: string): string {
  return METHOD_TONE[method.toUpperCase()] ?? "text-muted-foreground";
}

/** Kelas warna chip status (2xx/3xx/4xx/5xx). */
export function statusTone(status: number): string {
  if (status >= 200 && status < 300) {
    return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";
  }
  if (status >= 300 && status < 400) return "bg-sky-500/15 text-sky-600 dark:text-sky-400";
  if (status >= 400 && status < 500) return "bg-amber-500/15 text-amber-600 dark:text-amber-400";
  if (status >= 500) return "bg-red-500/15 text-red-600 dark:text-red-400";
  return "bg-muted text-muted-foreground";
}

/** Judul tab dari URL + nama request (fallback slug). */
export function apiTabTitle(name: string | undefined, slug: string): string {
  const trimmed = (name ?? "").trim();
  return trimmed || slug.split("/").pop() || slug;
}

/** Serialize params/headers ke teks bulk (`key: value`, disabled diawali `#`). */
export function serializeKeyValues(items: ApiKeyValue[]): string {
  return items
    .filter((item) => item.key.trim() || item.value.trim())
    .map((item) => {
      const line = `${item.key}: ${item.value}`;
      return item.enabled ? line : `# ${line}`;
    })
    .join("\n");
}

/**
 * Parse teks bulk menjadi baris key/value.
 * Baris kosong diabaikan; `# …` = disabled. Pemisah: `:` atau `=`.
 * Flag `secret` dipertahankan dari `previous` bila key sama.
 */
export function parseKeyValues(
  text: string,
  previous: ApiKeyValue[] = [],
): ApiKeyValue[] {
  const secretByKey = new Map(
    previous
      .filter((item) => item.secret && item.key.trim())
      .map((item) => [item.key, true as const]),
  );
  const rows: ApiKeyValue[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let enabled = true;
    let body = trimmed;
    if (body.startsWith("#")) {
      enabled = false;
      body = body.slice(1).trim();
      if (!body) continue;
    }
    const colon = body.indexOf(":");
    const eq = body.indexOf("=");
    let sep = -1;
    if (colon >= 0 && (eq < 0 || colon <= eq)) sep = colon;
    else if (eq >= 0) sep = eq;
    const key = (sep >= 0 ? body.slice(0, sep) : body).trim();
    const value = sep >= 0 ? body.slice(sep + 1).trim() : "";
    if (!key && !value) continue;
    rows.push({
      key,
      value,
      enabled,
      secret: secretByKey.get(key) === true,
    });
  }
  return rows;
}
