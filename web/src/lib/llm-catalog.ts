import { ApiError } from "@/lib/api-error";

/**
 * Klien katalog provider/model LLM (lewat backend: `/api/llm/catalog*`).
 *
 * **Sumber katalog bisa dipilih** (pilihan disimpan di backend):
 * - `openrouter` — `https://openrouter.ai/api/v1/models` (utama). Endpoint ini
 *   mengembalikan ratusan model dengan id `vendor/model`, sehingga **daftar
 *   provider diturunkan dari prefix id** (`Anthropic`, `OpenAI`, `Google`,
 *   `DeepSeek`, `Qwen`, …). Semua provider itu dipanggil lewat gateway
 *   OpenAI-compatible `https://openrouter.ai/api/v1` dengan satu API key, dan
 *   field `via` menandainya (`Anthropic · via OpenRouter`).
 * - `modelsdev` — `https://models.dev/api.json`: banyak provider, masing-masing
 *   dengan API key + base URL sendiri.
 *
 * Browser sengaja tidak memanggil endpoint katalog langsung: backend yang
 * menyimpan cache 24 jam + snapshot offline, jadi UI tetap terisi saat mesin
 * sedang offline (payload ditandai `stale`).
 *
 * Alur zero-config yang dilayani modul ini:
 * 1. **Tambah provider** → pilih sumber + provider + tempel API key. Model awal
 *    diambil dari `provider.defaultModel` (tidak ada pemilihan model/harga).
 * 2. **Setelah tersimpan** → model bisa diganti dari daftar katalog provider
 *    tersebut (`findProviderAcrossSources` mencocokkan id model berprefix/`baseUrl`
 *    /nama yang tersimpan, mencoba sumber yang dipilih lalu sumber lain).
 */

export type CatalogDialect = "openai" | "anthropic" | "unsupported";

/** Asal data katalog: jaringan, snapshot tersimpan, atau seed bundled. */
export type CatalogSource = "network" | "snapshot" | "seed";

/** Sumber katalog yang tersedia di backend. */
export type CatalogSourceId = "openrouter" | "modelsdev";

export interface LlmCatalogSourceInfo {
  id: CatalogSourceId;
  label: string;
  url: string;
  docs: string;
  default: boolean;
}

export interface LlmCatalogSourcesResponse {
  selected: CatalogSourceId;
  default: CatalogSourceId;
  sources: LlmCatalogSourceInfo[];
}

export interface LlmCatalogProvider {
  id: string;
  name: string;
  dialect: CatalogDialect;
  npm: string | null;
  baseUrl: string | null;
  docs: string | null;
  /** Nama variabel env (petunjuk tampilan; aplikasi tidak membacanya). */
  env: string[];
  modelCount: number;
  /** Model awal untuk provider baru; `null` bila katalog tidak memuat model. */
  defaultModel: string | null;
  /**
   * Gateway yang dipakai provider ini bila bukan endpoint vendor asli
   * (katalog OpenRouter: `"OpenRouter"`). Kosong/`null` = provider dipanggil
   * langsung ke `baseUrl`-nya.
   */
  via?: string | null;
}

export interface LlmCatalogModel {
  id: string;
  name: string;
  contextLimit: number | null;
  outputLimit: number | null;
  toolCall: boolean;
  reasoning: boolean;
  cost: { input: number; output: number } | null;
}

export interface LlmCatalogMeta {
  fetchedAt: string;
  /** Asal data: `network` | `snapshot` | `seed`. */
  source: CatalogSource;
  stale: boolean;
  /** Sumber katalog yang dipakai untuk respons ini. */
  sourceId: CatalogSourceId;
  sourceLabel: string;
  sourceUrl: string;
  cacheHours: number;
}

export interface LlmCatalogResponse extends LlmCatalogMeta {
  providers: LlmCatalogProvider[];
}

export interface LlmCatalogModelsResponse extends LlmCatalogMeta {
  provider: LlmCatalogProvider;
  models: LlmCatalogModel[];
}

/** Payload `POST /api/llm` yang dihasilkan dari pilihan katalog. */
export interface CatalogPayload {
  name: string;
  provider: string;
  model: string;
  baseUrl?: string;
  mode: string;
}

/** Batas baris model yang dirender (provider seperti OpenRouter punya ratusan). */
export const MAX_MODEL_ROWS = 50;

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const { signal: externalSignal, ...rest } = init;
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(path, {
      ...rest,
      headers: {
        accept: "application/json",
        ...(rest.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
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
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onAbort);
  }
}

function sourceQuery(source?: CatalogSourceId | null, extra?: string): string {
  const params: string[] = [];
  if (source) params.push(`source=${encodeURIComponent(source)}`);
  if (extra) params.push(extra);
  return params.length ? `?${params.join("&")}` : "";
}

/** `refresh: true` memaksa backend mengambil ulang dari sumber katalog. */
export function fetchLlmCatalog(
  options: { refresh?: boolean; source?: CatalogSourceId | null; signal?: AbortSignal } = {},
) {
  const extra = options.refresh ? "refresh=1" : "";
  return requestJson<LlmCatalogResponse>(
    `/api/llm/catalog${sourceQuery(options.source, extra)}`,
    { signal: options.signal },
  );
}

export function fetchLlmCatalogModels(
  providerId: string,
  options: { source?: CatalogSourceId | null; signal?: AbortSignal } = {},
) {
  return requestJson<LlmCatalogModelsResponse>(
    `/api/llm/catalog/${encodeURIComponent(providerId)}${sourceQuery(options.source)}`,
    { signal: options.signal },
  );
}

export function fetchCatalogSources(signal?: AbortSignal) {
  return requestJson<LlmCatalogSourcesResponse>("/api/llm/catalog/sources", { signal });
}

/** Cache daftar sumber (stabil per sesi UI; pilihan user diubah lewat `saveCatalogSource`). */
let sourcesPromise: Promise<LlmCatalogSourcesResponse> | null = null;

export function getCatalogSources() {
  if (!sourcesPromise) {
    const promise = fetchCatalogSources();
    sourcesPromise = promise;
    promise.catch(() => {
      if (sourcesPromise === promise) sourcesPromise = null;
    });
  }
  return sourcesPromise;
}

/**
 * Simpan sumber katalog pilihan user (dipakai request berikutnya tanpa `?source=`).
 *
 * Cache `selected` di sesi UI ikut diperbarui supaya form yang dibuka ulang tidak
 * menampilkan sumber lama padahal preferensi backend sudah berubah.
 */
export async function saveCatalogSource(source: CatalogSourceId) {
  const result = await requestJson<{ selected: CatalogSourceId }>("/api/llm/catalog/source", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source }),
  });
  if (sourcesPromise) {
    const fresh = sourcesPromise
      .then((data) => ({ ...data, selected: result.selected }))
      .catch(() => fetchCatalogSources());
    sourcesPromise = fresh;
    fresh.catch(() => {
      if (sourcesPromise === fresh) sourcesPromise = null;
    });
  }
  return result;
}

/** Index katalog per sumber, di-cache per sesi UI. */
const indexes = new Map<string, Promise<LlmCatalogResponse>>();

export interface CatalogIndexOptions {
  source?: CatalogSourceId | null;
  refresh?: boolean;
}

/**
 * Index katalog untuk satu sumber (default: sumber pilihan backend).
 *
 * Form tambah provider dan picker model memakai ini supaya membuka beberapa
 * provider tidak memicu request berulang (backend tetap punya cache sendiri; ini
 * hanya menghemat round-trip). Cache dipisah **per sumber**.
 */
export function getCatalogIndex(options: CatalogIndexOptions = {}) {
  const key = options.source ?? "auto";
  if (options.refresh || !indexes.has(key)) {
    const promise = fetchLlmCatalog({ source: options.source, refresh: options.refresh });
    indexes.set(key, promise);
    // Jangan simpan promise yang gagal (bisa retry), dan jangan hapus promise
    // yang lebih baru bila kegagalan datang dari request lama.
    promise.catch(() => {
      if (indexes.get(key) === promise) indexes.delete(key);
    });
  }
  return indexes.get(key)!;
}

/** Dipakai test agar cache modul tidak bocor antar kasus. */
export function resetCatalogIndexCache(): void {
  indexes.clear();
  sourcesPromise = null;
}

function haystack(values: Array<string | null | undefined>): string {
  return values.filter((value): value is string => Boolean(value)).join(" ").toLowerCase();
}

/** Filter provider: cocok pada id, nama, nama env, dan nama npm. */
export function filterProviders(
  providers: LlmCatalogProvider[],
  query: string,
): LlmCatalogProvider[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return providers;
  return providers.filter((provider) => {
    const hay = haystack([provider.id, provider.name, provider.npm, ...provider.env]);
    return terms.every((term) => hay.includes(term));
  });
}

/** Filter model: cocok pada id dan nama. */
export function filterModels(models: LlmCatalogModel[], query: string): LlmCatalogModel[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return models;
  return models.filter((model) => {
    const hay = haystack([model.id, model.name]);
    return terms.every((term) => hay.includes(term));
  });
}

/** `200000` → `200K`, `1048576` → `1M`, kosong → `—`. */
export function formatContext(limit: number | null | undefined): string {
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) return "—";
  if (limit >= 1_000_000) return `${Number((limit / 1_000_000).toFixed(1))}M`;
  if (limit >= 1_000) return `${Number((limit / 1_000).toFixed(1))}K`;
  return String(limit);
}

/**
 * `{ input: 3, output: 15 }` → `$3 / $15 per 1M`.
 *
 * @deprecated UI zero-config sengaja tidak menampilkan harga; helper tetap ada
 * untuk pemakaian lain (dokumentasi/diagnostik).
 */
export function formatCost(cost: { input: number; output: number } | null | undefined): string {
  if (!cost) return "—";
  return `$${cost.input} / $${cost.output} per 1M`;
}

/**
 * Ringkasan satu baris (`200K · $3 / $15 per 1M · tools`).
 *
 * @deprecated Tidak dipakai UI lagi — daftar model hanya menampilkan nama + id
 * agar form tetap ringkas. Helper tetap diekspor untuk diagnostik.
 */
export function modelSummary(model: LlmCatalogModel): string {
  const parts = [formatContext(model.contextLimit), formatCost(model.cost)];
  if (model.toolCall) parts.push("tools");
  if (model.reasoning) parts.push("reasoning");
  return parts.join(" · ");
}

/** Label dialek untuk badge di UI. */
export function dialectLabel(dialect: CatalogDialect): string {
  if (dialect === "anthropic") return "Anthropic API";
  if (dialect === "openai") return "OpenAI-compatible";
  return "Belum didukung";
}

/** Provider yang wire format-nya belum didukung aplikasi tidak bisa dipilih. */
export function isSelectable(provider: LlmCatalogProvider): boolean {
  return provider.dialect !== "unsupported" && Boolean(provider.baseUrl);
}

/** Dialek → nilai kolom `llm_providers.provider` (yang dipakai `chat/llm.ts`). */
export function dialectToProvider(dialect: CatalogDialect): "openai" | "anthropic" | null {
  if (dialect === "anthropic") return "anthropic";
  if (dialect === "openai") return "openai";
  return null;
}

/** Samakan base URL untuk perbandingan (`.../v1/` vs `.../v1`). */
export function normalizeBaseUrl(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\/+$/, "");
}

/** Prefix vendor dari id model `vendor/model`; `null` bila id tanpa `/`. */
export function vendorPrefix(model: string | null | undefined): string | null {
  const value = (model ?? "").trim().toLowerCase();
  const slash = value.indexOf("/");
  if (slash <= 0) return null;
  return value.slice(0, slash) || null;
}

/**
 * Cocokkan provider tersimpan (`llm_providers`) dengan entri katalog.
 *
 * Urutan (paling akurat dulu):
 * 1. **prefix id model** — katalog gateway (OpenRouter) memecah provider dari
 *    `vendor/model`, jadi `anthropic/claude-sonnet-4.5` + baseUrl gateway harus
 *    memilih provider `anthropic`, bukan provider pertama yang berbagi base URL;
 * 2. **baseUrl + nama** — membedakan beberapa provider yang memakai gateway sama;
 * 3. **baseUrl unik** — snapshot lama yang hanya punya satu provider per gateway;
 * 4. **nama** — provider dipindah/di-proxy tapi namanya tetap.
 *
 * `null` = provider custom (tidak ada di katalog) → jangan tampilkan model picker.
 */
export function findCatalogProvider(
  providers: LlmCatalogProvider[],
  target: { baseUrl?: string | null; name?: string | null; model?: string | null },
): LlmCatalogProvider | null {
  const baseUrl = normalizeBaseUrl(target.baseUrl);
  const name = (target.name ?? "").trim().toLowerCase();

  const prefix = vendorPrefix(target.model);
  if (prefix) {
    const byPrefix = providers.find((provider) =>
      provider.id.trim().toLowerCase() === prefix &&
      (!baseUrl || normalizeBaseUrl(provider.baseUrl) === baseUrl)
    );
    if (byPrefix) return byPrefix;
  }

  if (baseUrl && name) {
    const byUrlAndName = providers.find((provider) =>
      normalizeBaseUrl(provider.baseUrl) === baseUrl &&
      provider.name.trim().toLowerCase() === name
    );
    if (byUrlAndName) return byUrlAndName;
  }

  if (baseUrl) {
    const byUrl = providers.filter((provider) => normalizeBaseUrl(provider.baseUrl) === baseUrl);
    // Beberapa provider bisa berbagi gateway (OpenRouter) → jangan menebak.
    if (byUrl.length === 1) return byUrl[0];
  }

  if (!name) return null;
  return providers.find((provider) => provider.name.trim().toLowerCase() === name) ?? null;
}

/**
 * Cari provider tersimpan di **semua sumber katalog**, mulai dari sumber yang
 * dipilih (lalu sumber lain). Dipakai `ProviderModelPicker` karena provider hasil
 * derivasi OpenRouter (`Anthropic`, `OpenAI`, …) dan provider models.dev bisa
 * hidup berdampingan.
 *
 * Kegagalan satu sumber tidak menggagalkan pencarian (lanjut ke sumber lain).
 */
export async function findProviderAcrossSources(
  target: { baseUrl?: string | null; name?: string | null; model?: string | null },
  options: { source?: CatalogSourceId | null } = {},
): Promise<{ provider: LlmCatalogProvider; sourceId: CatalogSourceId } | null> {
  let order: CatalogSourceId[] = [];
  try {
    const sources = await getCatalogSources();
    const preferred = options.source ?? sources.selected ?? sources.default;
    order = [preferred, ...sources.sources.map((source) => source.id)]
      .filter((id, index, all) => all.indexOf(id) === index);
  } catch {
    if (options.source) order = [options.source];
  }

  for (const sourceId of order) {
    try {
      const index = await getCatalogIndex({ source: sourceId });
      const found = findCatalogProvider(index.providers, target);
      if (found) return { provider: found, sourceId };
    } catch {
      // Sumber ini tidak tersedia sekarang — coba berikutnya.
    }
  }
  return null;
}

/**
 * Susun payload `POST /api/llm` dari pilihan katalog.
 *
 * Model tidak lagi dipilih di form: dipakai `provider.defaultModel` (urutan
 * tampilan katalog). `options.model` hanya untuk override (picker model).
 * Mengembalikan `null` bila provider belum didukung / tanpa base URL / tanpa
 * model — supaya UI tidak pernah menyimpan provider yang pasti gagal dipakai.
 */
export function catalogToPayload(
  provider: LlmCatalogProvider,
  options: { model?: string | null; name?: string } = {},
): CatalogPayload | null {
  const dialect = dialectToProvider(provider.dialect);
  if (!dialect) return null;
  const baseUrl = provider.baseUrl?.trim();
  if (!baseUrl) return null;
  const model = (options.model ?? provider.defaultModel ?? "").trim();
  if (!model) return null;
  const name = (options.name ?? provider.name).trim() || provider.name;
  return { name, provider: dialect, model, baseUrl, mode: "api" };
}

/** Tanggal `fetchedAt` → label lokal singkat; nilai rusak/epoch → `—`. */
export function formatFetchedAt(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time <= 0) return "—";
  return new Date(time).toLocaleString();
}
