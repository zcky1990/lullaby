/**
 * Loader katalog provider/model yang **sadar-sumber** (`loadCatalog`), plus
 * normalizer bawaan untuk **models.dev** (`https://models.dev/api.json`).
 *
 * Models.dev adalah proyek open-source yang juga dipakai OpenCode untuk
 * mendapatkan daftar provider + model secara otomatis. Payload-nya berupa objek
 * yang di-key oleh id provider:
 *
 * ```json
 * {
 *   "anthropic": {
 *     "id": "anthropic",
 *     "name": "Anthropic",
 *     "env": ["ANTHROPIC_API_KEY"],
 *     "npm": "@ai-sdk/anthropic",
 *     "doc": "https://docs.anthropic.com",
 *     "models": {
 *       "claude-sonnet-4-5": {
 *         "id": "claude-sonnet-4-5",
 *         "name": "Claude Sonnet 4.5",
 *         "tool_call": true,
 *         "reasoning": true,
 *         "limit": { "context": 200000, "output": 64000 },
 *         "cost": { "input": 3, "output": 15 }
 *       }
 *     }
 *   }
 * }
 * ```
 *
 * **Sumber katalog lebih dari satu**: `src/llm/catalog.ts` mendaftarkan
 * `openrouter` (utama) dan `modelsdev`. Modul ini menyediakan mesinnya
 * (fetch + cache memori + snapshot + seed) dan menerima `normalize` per sumber,
 * sehingga tidak ada duplikasi logika cache/offline.
 *
 * Aturan modul ini:
 * - Katalog **selalu** diambil dari backend (browser tidak boleh fetch langsung:
 *   CORS + butuh cache/snapshot).
 * - Tidak pernah membaca secret. `env` dari katalog hanya **nama variabel** yang
 *   ditampilkan sebagai petunjuk di UI — v1 tidak menyuntik key dari env.
 * - `loadCatalog()` tidak pernah melempar: jaringan mati → snapshot lama →
 *   seed sumber tsb. UI jadi tidak pernah kosong.
 * - Setiap provider membawa `defaultModel`, sehingga form tambah provider cukup
 *   "pilih provider + tempel API key" tanpa memilih model lebih dulu. Model bisa
 *   diganti kapan saja setelah provider tersimpan.
 */
import { getAppSetting, setAppSetting } from "../db/db.ts";
import { SEED_CATALOG } from "./models-dev.seed.ts";

export const CATALOG_URL = "https://models.dev/api.json";
/** `app_settings` key untuk snapshot offline (JSON slim hasil normalisasi). */
export const SNAPSHOT_KEY = "llm_catalog_snapshot";
/** Cache valid 24 jam (katalog berubah beberapa kali seminggu, bukan per detik). */
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
/** models.dev ± 1 MB hari ini; 8 MB memberi ruang tanpa membuka jalan OOM. */
export const MAX_CATALOG_BYTES = 8_000_000;

/** Dialek wire yang benar-benar didukung `src/server/chat/llm.ts`. */
export type CatalogDialect = "openai" | "anthropic" | "unsupported";

export interface CatalogModelCost {
  input: number;
  output: number;
}

export interface CatalogModel {
  id: string;
  name: string;
  contextLimit: number | null;
  outputLimit: number | null;
  toolCall: boolean;
  reasoning: boolean;
  cost: CatalogModelCost | null;
}

export interface CatalogProvider {
  id: string;
  name: string;
  dialect: CatalogDialect;
  /** Paket AI SDK yang dipakai models.dev (dasar inferensi dialek). */
  npm: string | null;
  /** Base URL siap pakai (`provider.api` di models.dev). */
  baseUrl: string | null;
  docs: string | null;
  /** Nama variabel env (petunjuk UI saja — tidak dibaca sebagai nilai). */
  env: string[];
  modelCount: number;
  /**
   * Model awal yang dipakai saat provider baru ditambahkan (model pertama pada
   * urutan tampilan katalog). `null` bila katalog tidak memuat model apa pun.
   */
  defaultModel: string | null;
  /**
   * Gateway yang dipakai kalau provider ini **bukan** endpoint vendor asli
   * (katalog OpenRouter: satu gateway untuk banyak vendor). `null`/tidak ada =
   * provider dipanggil langsung memakai `baseUrl`-nya sendiri.
   */
  via?: string | null;
}

export interface CatalogSnapshot {
  providers: CatalogProvider[];
  models: Record<string, CatalogModel[]>;
  /** ISO timestamp kapan katalog diambil dari jaringan. */
  fetchedAt: string;
  source: "network" | "snapshot" | "seed";
  /** `true` = katalog kedaluwarsa/offline, UI menampilkan badge. */
  stale: boolean;
}

/** Penyimpanan snapshot; default `app_settings`, bisa diganti saat test. */
export interface CatalogStore {
  read: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
}

export interface LoadCatalogOptions {
  refresh?: boolean;
  /** Override jaringan (test / pemanggilan internal). */
  fetcher?: () => Promise<{ text: string; fetchedAt?: string }>;
  store?: CatalogStore;
  now?: () => number;
  url?: string;
  /** Normalizer payload mentah → katalog. Default: `normalizeCatalog` (models.dev). */
  normalize?: (raw: unknown) => NormalizedCatalog;
  /** Snapshot cadangan saat jaringan gagal **dan** belum ada snapshot tersimpan. */
  seed?: () => CatalogSnapshot;
  /** Kunci cache memori; default = `url`. Wajib unik per sumber katalog. */
  cacheKey?: string;
}

/** Base URL default untuk provider yang di models.dev tidak punya `api`. */
const DEFAULT_BASE_URLS: Record<string, string> = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
};

/**
 * Paket AI SDK dengan wire format yang **bukan** OpenAI-compatible.
 * Provider ini tetap tampil di UI tetapi ditandai belum didukung supaya user
 * tidak memilih lalu chat gagal misterius.
 */
const UNSUPPORTED_NPM_PREFIXES = [
  "@ai-sdk/google",
  "@ai-sdk/amazon-bedrock",
  "@ai-sdk/azure",
  "@ai-sdk/cohere",
  "@ai-sdk/vertex",
];

const defaultStore: CatalogStore = {
  read: () => getAppSetting(SNAPSHOT_KEY),
  write: (value) => setAppSetting(SNAPSHOT_KEY, value),
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function inferDialect(npm: string | null, baseUrl: string | null): CatalogDialect {
  if (npm === "@ai-sdk/anthropic") return "anthropic";
  if (npm && UNSUPPORTED_NPM_PREFIXES.some((prefix) => npm.startsWith(prefix))) {
    return "unsupported";
  }
  // Tanpa base URL tidak ada cara memanggil provider → tandai belum didukung.
  if (!baseUrl) return "unsupported";
  return "openai";
}

function normalizeModel(raw: unknown, fallbackId: string): CatalogModel | null {
  const model = asRecord(raw);
  const id = asString(model.id) ?? (fallbackId || null);
  if (!id) return null;
  const limit = asRecord(model.limit);
  const cost = asRecord(model.cost);
  const input = asNumber(cost.input);
  const output = asNumber(cost.output);
  return {
    id,
    name: asString(model.name) ?? id,
    contextLimit: asNumber(limit.context),
    outputLimit: asNumber(limit.output),
    toolCall: model.tool_call === true,
    reasoning: model.reasoning === true,
    cost: input === null && output === null ? null : { input: input ?? 0, output: output ?? 0 },
  };
}

function normalizeProvider(raw: unknown, fallbackId: string): {
  provider: CatalogProvider;
  models: CatalogModel[];
} | null {
  const entry = asRecord(raw);
  const id = asString(entry.id) ?? (fallbackId || null);
  if (!id) return null;

  const npm = asString(entry.npm);
  const baseUrl = asString(entry.api) ?? DEFAULT_BASE_URLS[id] ?? null;
  const env = Array.isArray(entry.env)
    ? entry.env.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

  const models: CatalogModel[] = [];
  for (const [modelId, modelRaw] of Object.entries(asRecord(entry.models))) {
    const model = normalizeModel(modelRaw, modelId);
    if (model) models.push(model);
  }
  models.sort((a, b) => a.name.localeCompare(b.name));

  return {
    provider: {
      id,
      name: asString(entry.name) ?? id,
      dialect: inferDialect(npm, baseUrl),
      npm,
      baseUrl,
      docs: asString(entry.doc),
      env,
      modelCount: models.length,
      // Model awal untuk zero-config: provider baru langsung bisa dipakai tanpa
      // memilih model (bisa diganti setelah provider tersimpan).
      defaultModel: models[0]?.id ?? null,
      // models.dev memuat base URL asli tiap vendor → bukan lewat gateway.
      via: null,
    },
    models,
  };
}

export interface NormalizedCatalog {
  providers: CatalogProvider[];
  models: Record<string, CatalogModel[]>;
}

/**
 * Normalisasi payload mentah models.dev. Defensif: provider/model tanpa id
 * dilewati, field hilang jadi `null`/`false`, provider tanpa model dibuang.
 */
export function normalizeCatalog(raw: unknown): NormalizedCatalog {
  const providers: CatalogProvider[] = [];
  const models: Record<string, CatalogModel[]> = {};
  for (const [providerId, providerRaw] of Object.entries(asRecord(raw))) {
    const parsed = normalizeProvider(providerRaw, providerId);
    if (!parsed) continue;
    if (!parsed.models.length) continue;
    providers.push(parsed.provider);
    models[parsed.provider.id] = parsed.models;
  }
  providers.sort((a, b) => a.name.localeCompare(b.name));
  return { providers, models };
}

/** Baca body dengan batas ukuran (stream + abort) supaya payload raksasa ditolak. */
export async function readCappedText(res: Response, maxBytes: number): Promise<string> {
  const body = res.body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("models_dev_too_large");
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // reader sudah ditutup/cancel — abaikan.
    }
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(buffer);
}

export async function fetchRawCatalog(url: string): Promise<{ text: string; fetchedAt: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "Lullaby (llm catalog)" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`catalog_http_${res.status}`);
    const text = await readCappedText(res, MAX_CATALOG_BYTES);
    return { text, fetchedAt: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

/** Cache memori per sumber (`cacheKey`), supaya sumber tidak saling menimpa. */
const memory = new Map<string, { snapshot: CatalogSnapshot; at: number }>();

/** Dipakai test agar cache module-level tidak bocor antar kasus. */
export function resetCatalogCache(): void {
  memory.clear();
}

function snapshotFromCatalog(
  catalog: NormalizedCatalog,
  meta: Pick<CatalogSnapshot, "fetchedAt" | "source" | "stale">,
): CatalogSnapshot {
  return { providers: catalog.providers, models: catalog.models, ...meta };
}

/** Seed bundled: dipakai hanya saat belum ada snapshot DAN jaringan gagal. */
export function seedSnapshot(): CatalogSnapshot {
  return snapshotFromCatalog(normalizeCatalog(SEED_CATALOG), {
    fetchedAt: new Date(0).toISOString(),
    source: "seed",
    stale: true,
  });
}

export function parseSnapshot(raw: string | null): CatalogSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const entry = asRecord(parsed);
  const rawProviders = Array.isArray(entry.providers) ? entry.providers : [];
  const models = asRecord(entry.models) as Record<string, CatalogModel[]>;
  const providers = rawProviders
    .filter((item) => {
      const row = asRecord(item);
      return typeof row.id === "string" && typeof row.name === "string";
    })
    .map((item) => {
      const row = item as CatalogProvider;
      // Snapshot lama (sebelum `defaultModel` ada) tetap bisa dipakai.
      if (typeof row.defaultModel === "string") return row;
      const first = (models[row.id] ?? [])[0];
      return { ...row, defaultModel: first?.id ?? null };
    });
  if (!providers.length) return null;
  const fetchedAt = asString(entry.fetchedAt) ?? new Date(0).toISOString();
  return { providers, models, fetchedAt, source: "snapshot", stale: false };
}

async function readSnapshot(store: CatalogStore): Promise<CatalogSnapshot | null> {
  try {
    return parseSnapshot(await store.read());
  } catch {
    return null;
  }
}

async function writeSnapshot(store: CatalogStore, snapshot: CatalogSnapshot): Promise<void> {
  try {
    await store.write(
      JSON.stringify({
        fetchedAt: snapshot.fetchedAt,
        providers: snapshot.providers,
        models: snapshot.models,
      }),
    );
  } catch {
    // DB terkunci/tidak tersedia: katalog tetap bisa dipakai dari memori.
  }
}

/**
 * Ambil katalog dengan urutan: memori (TTL) → snapshot segar → jaringan →
 * snapshot basi → seed sumber tsb. Tidak pernah melempar.
 *
 * `refresh: true` memaksa jaringan (dipakai tombol Refresh).
 *
 * Cache memori hanya menyimpan hasil **jaringan** dan snapshot yang masih segar;
 * seed/snapshot basi sengaja tidak di-cache supaya katalog pulih sendiri begitu
 * jaringan kembali online.
 */
export async function loadCatalog(options: LoadCatalogOptions = {}): Promise<CatalogSnapshot> {
  const now = options.now ?? Date.now;
  const store = options.store ?? defaultStore;
  const url = options.url ?? CATALOG_URL;
  const normalize = options.normalize ?? normalizeCatalog;
  const seed = options.seed ?? seedSnapshot;
  const cacheKey = options.cacheKey ?? url;
  const fetcher = options.fetcher ?? (() => fetchRawCatalog(url));

  const cached = memory.get(cacheKey);
  if (!options.refresh && cached && now() - cached.at < CACHE_TTL_MS) {
    return { ...cached.snapshot, stale: false };
  }

  const stored = await readSnapshot(store);
  const storedAt = stored ? Date.parse(stored.fetchedAt) : Number.NaN;
  const storedFresh = stored !== null && Number.isFinite(storedAt) &&
    now() - storedAt < CACHE_TTL_MS;

  if (!options.refresh && stored && storedFresh) {
    const snapshot: CatalogSnapshot = { ...stored, source: "snapshot", stale: false };
    memory.set(cacheKey, { snapshot, at: now() });
    return snapshot;
  }

  try {
    const fetched = await fetcher();
    const catalog = normalize(JSON.parse(fetched.text || "{}"));
    if (!catalog.providers.length) throw new Error("catalog_empty");
    const snapshot = snapshotFromCatalog(catalog, {
      fetchedAt: fetched.fetchedAt ?? new Date().toISOString(),
      source: "network",
      stale: false,
    });
    memory.set(cacheKey, { snapshot, at: now() });
    await writeSnapshot(store, snapshot);
    return snapshot;
  } catch {
    if (stored) return { ...stored, source: "snapshot", stale: true };
    return seed();
  }
}

/** Cari satu provider + model-nya di snapshot (dipakai route detail). */
export function findProvider(
  snapshot: CatalogSnapshot,
  providerId: string,
): { provider: CatalogProvider; models: CatalogModel[] } | null {
  const provider = snapshot.providers.find((item) => item.id === providerId);
  if (!provider) return null;
  return { provider, models: snapshot.models[providerId] ?? [] };
}
