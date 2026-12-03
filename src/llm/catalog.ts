/**
 * Registry **sumber katalog** LLM: `openrouter` (utama) dan `modelsdev`.
 *
 * Semua logika cache/offline ada di `src/llm/models-dev.ts` (`loadCatalog`);
 * modul ini hanya mendaftarkan perbedaan antar sumber (URL, normalizer, kunci
 * snapshot) plus preferensi user yang disimpan di `app_settings`
 * (`llm_catalog_source`), sehingga pilihan "sumber katalog" bertahan setelah
 * aplikasi ditutup.
 *
 * Kenapa OpenRouter jadi sumber utama:
 * - daftar model publik (`/api/v1/models`) bisa dibaca **tanpa API key**;
 * - id modelnya berformat `vendor/model`, jadi **daftar provider diturunkan dari
 *   prefix id** (`anthropic`, `openai`, `google`, `deepseek`, `qwen`, …) dan
 *   selalu mengikuti katalog terbaru tanpa hardcode;
 * - satu API key gateway (`OPENROUTER_API_KEY`) dipakai untuk semua vendor itu.
 *
 * models.dev tetap tersedia karena di sana **setiap vendor punya API key
 * sendiri** (Anthropic langsung, Groq, DeepSeek, Ollama lokal, …) dengan base URL
 * masing-masing — sesuatu yang tidak bisa diberikan OpenRouter.
 */
import { getAppSetting, setAppSetting } from "../db/db.ts";
import {
  CACHE_TTL_MS,
  type CatalogSnapshot,
  type CatalogStore,
  CATALOG_URL,
  loadCatalog,
  normalizeCatalog,
  type NormalizedCatalog,
} from "./models-dev.ts";
import { normalizeOpenRouterCatalog, OPENROUTER_MODELS_URL } from "./openrouter.ts";

export type CatalogSourceId = "openrouter" | "modelsdev";

export interface CatalogSourceDefinition {
  id: CatalogSourceId;
  label: string;
  /** Endpoint katalog yang di-fetch backend. */
  url: string;
  docs: string;
  /** `app_settings` key untuk snapshot offline sumber ini. */
  storeKey: string;
  normalize: (raw: unknown) => NormalizedCatalog;
}

/**
 * Urutan array = urutan tampil di UI. `openrouter` sengaja pertama (default).
 *
 * `storeKey` models.dev memakai key lama (`llm_catalog_snapshot`) supaya snapshot
 * yang sudah ada di mesin user tidak hilang setelah fitur sumber katalog datang.
 *
 * `storeKey` OpenRouter memakai suffix `_v2`: snapshot v1 berbentuk **satu**
 * provider gateway (`openrouter`), sedangkan sekarang katalog dipecah per vendor.
 * Key baru membuat snapshot bentuk lama otomatis diabaikan (sekali fetch ulang)
 * tanpa perlu logika migrasi khusus.
 */
export const CATALOG_SOURCES: readonly CatalogSourceDefinition[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    url: OPENROUTER_MODELS_URL,
    docs: "https://openrouter.ai/docs",
    storeKey: "llm_catalog_snapshot_openrouter_v2",
    normalize: normalizeOpenRouterCatalog,
  },
  {
    id: "modelsdev",
    label: "models.dev",
    url: CATALOG_URL,
    docs: "https://models.dev",
    storeKey: "llm_catalog_snapshot",
    normalize: normalizeCatalog,
  },
];

export const DEFAULT_CATALOG_SOURCE: CatalogSourceId = "openrouter";
/** `app_settings` key untuk pilihan sumber katalog user. */
export const PREFERRED_SOURCE_KEY = "llm_catalog_source";

const SOURCE_ALIASES: Record<string, CatalogSourceId> = {
  openrouter: "openrouter",
  openrouterai: "openrouter",
  router: "openrouter",
  modelsdev: "modelsdev",
  models: "modelsdev",
  dev: "modelsdev",
};

/**
 * Normalisasi id sumber dari input apa pun (query string, body, `app_settings`).
 * Toleran: `models.dev`, `models-dev`, `Models.Dev` → `modelsdev`; nilai tak
 * dikenal → sumber default.
 */
export function normalizeSourceId(value: unknown): CatalogSourceId {
  const raw = typeof value === "string"
    ? value.trim().toLowerCase().replace(/[._\s-]+/g, "")
    : "";
  return SOURCE_ALIASES[raw] ?? DEFAULT_CATALOG_SOURCE;
}

export function catalogSource(value: unknown): CatalogSourceDefinition {
  const id = normalizeSourceId(value);
  return CATALOG_SOURCES.find((source) => source.id === id) ?? CATALOG_SOURCES[0];
}

/** Daftar sumber untuk UI (`GET /api/llm/catalog/sources`). */
export function catalogSourceList(): Array<{
  id: CatalogSourceId;
  label: string;
  url: string;
  docs: string;
  default: boolean;
}> {
  return CATALOG_SOURCES.map((source) => ({
    id: source.id,
    label: source.label,
    url: source.url,
    docs: source.docs,
    default: source.id === DEFAULT_CATALOG_SOURCE,
  }));
}

/** Sumber pilihan user (default: OpenRouter). Tidak pernah melempar. */
export async function readPreferredSource(): Promise<CatalogSourceId> {
  try {
    return normalizeSourceId(await getAppSetting(PREFERRED_SOURCE_KEY));
  } catch {
    return DEFAULT_CATALOG_SOURCE;
  }
}

export async function writePreferredSource(value: unknown): Promise<CatalogSourceId> {
  const id = normalizeSourceId(value);
  try {
    await setAppSetting(PREFERRED_SOURCE_KEY, id);
  } catch {
    // DB terkunci: pilihan tetap dipakai untuk request ini.
  }
  return id;
}

export interface SourcedSnapshot extends CatalogSnapshot {
  sourceId: CatalogSourceId;
  sourceLabel: string;
  sourceUrl: string;
  /** TTL cache dalam jam (ditampilkan di UI sebagai info). */
  cacheHours: number;
}

/**
 * Seed OpenRouter: **kosong** dengan sengaja.
 *
 * Daftar model OpenRouter berubah tiap hari, jadi snapshot statis bawaan cepat
 * menyesatkan. Bila jaringan gagal dan belum ada snapshot, UI menampilkan pesan
 * + tombol muat ulang/pindah sumber (models.dev punya seed bundled sendiri).
 */
export function emptySeedSnapshot(): CatalogSnapshot {
  return {
    providers: [],
    models: {},
    fetchedAt: new Date(0).toISOString(),
    source: "seed",
    stale: true,
  };
}

function storeFor(key: string): CatalogStore {
  return {
    read: () => getAppSetting(key),
    write: (value) => setAppSetting(key, value),
  };
}

export interface LoadCatalogSourceOptions {
  refresh?: boolean;
  now?: () => number;
  /** Override jaringan per sumber (test / diagnostik). */
  fetcher?: (source: CatalogSourceDefinition) => Promise<{ text: string; fetchedAt?: string }>;
  /** Override penyimpanan snapshot per sumber (test). */
  storeFactory?: (source: CatalogSourceDefinition) => CatalogStore;
}

/**
 * Ambil katalog satu sumber. Semua fallback (snapshot → jaringan → snapshot basi
 * → seed) ditangani `loadCatalog`; fungsi ini hanya menyuntikkan konfigurasi
 * sumber dan metadata untuk UI.
 */
export async function loadCatalogSource(
  value: unknown,
  options: LoadCatalogSourceOptions = {},
): Promise<SourcedSnapshot> {
  const source = catalogSource(value);
  const store = options.storeFactory ? options.storeFactory(source) : storeFor(source.storeKey);
  const snapshot = await loadCatalog({
    refresh: options.refresh,
    now: options.now,
    url: source.url,
    store,
    normalize: source.normalize,
    cacheKey: source.id,
    seed: source.id === "openrouter" ? emptySeedSnapshot : undefined,
    fetcher: options.fetcher ? () => options.fetcher!(source) : undefined,
  });

  return {
    ...snapshot,
    sourceId: source.id,
    sourceLabel: source.label,
    sourceUrl: source.url,
    cacheHours: Math.round(CACHE_TTL_MS / 3_600_000),
  };
}
