import {
  catalogSourceList,
  DEFAULT_CATALOG_SOURCE,
  loadCatalogSource,
  normalizeSourceId,
  readPreferredSource,
  writePreferredSource,
} from "../../llm/catalog.ts";
import { findProvider } from "../../llm/models-dev.ts";
import { isAuthorized, json } from "../http.ts";

const INDEX_PATH = "/api/llm/catalog";
const SOURCES_PATH = "/api/llm/catalog/sources";
const SOURCE_PATH = "/api/llm/catalog/source";
const PROVIDER_PATTERN = /^\/api\/llm\/catalog\/([^/]+)$/;

/**
 * Katalog provider/model LLM (read-only) dengan **sumber yang bisa dipilih**.
 *
 * - `GET  /api/llm/catalog/sources` → daftar sumber + pilihan tersimpan.
 * - `POST /api/llm/catalog/source`  → `{ source }` simpan pilihan user.
 * - `GET  /api/llm/catalog[?source=&refresh=1]` → index provider (tanpa model).
 * - `GET  /api/llm/catalog/:providerId[?source=]` → provider + daftar model-nya.
 *
 * `source` yang tidak dikirim memakai pilihan tersimpan
 * (`app_settings.llm_catalog_source`, default `openrouter`).
 *
 * Didaftarkan dari `main.ts` **sebelum** router inti (pola backup/preview) supaya
 * `src/server/router.ts` (±78 KB) tidak perlu disentuh. Katalog tidak pernah
 * berisi secret; nilai `api_key` tetap hanya di `llm_providers`.
 */
export async function handleLlmCatalogRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const { pathname } = url;
  const providerMatch = PROVIDER_PATTERN.exec(pathname);
  const isIndex = pathname === INDEX_PATH;
  const isSources = pathname === SOURCES_PATH;
  const isSourceWrite = pathname === SOURCE_PATH;
  if (!isIndex && !isSources && !isSourceWrite && !providerMatch) return null;

  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const method = req.method.toUpperCase();

  // Simpan pilihan sumber katalog (dipakai permintaan berikutnya yang tanpa `?source=`).
  if (isSourceWrite) {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    let body: unknown = null;
    try {
      body = await req.json();
    } catch {
      body = null;
    }
    const selected = await writePreferredSource((body as { source?: unknown } | null)?.source);
    return json({ selected });
  }

  if (method !== "GET") return json({ error: "method_not_allowed" }, 405);

  if (isSources) {
    return json({
      selected: await readPreferredSource(),
      default: DEFAULT_CATALOG_SOURCE,
      sources: catalogSourceList(),
    });
  }

  const requested = url.searchParams.get("source");
  const sourceId = requested && requested.trim()
    ? normalizeSourceId(requested)
    : await readPreferredSource();

  const raw = (url.searchParams.get("refresh") ?? "").toLowerCase();
  const refresh = raw === "1" || raw === "true";

  try {
    const snapshot = await loadCatalogSource(sourceId, { refresh });
    const meta = {
      fetchedAt: snapshot.fetchedAt,
      source: snapshot.source,
      stale: snapshot.stale,
      sourceId: snapshot.sourceId,
      sourceLabel: snapshot.sourceLabel,
      sourceUrl: snapshot.sourceUrl,
      cacheHours: snapshot.cacheHours,
    };

    if (!providerMatch) {
      return json({ ...meta, providers: snapshot.providers });
    }

    const providerId = decodeURIComponent(providerMatch[1]);
    const found = findProvider(snapshot, providerId);
    if (!found) return json({ error: "provider_not_found" }, 404);
    return json({ ...meta, provider: found.provider, models: found.models });
  } catch (error) {
    // `loadCatalogSource` sudah punya fallback; ini hanya jaring untuk kegagalan DB.
    return json({ error: "catalog_unavailable", message: (error as Error).message }, 502);
  }
}
