/**
 * Katalog dari API publik **OpenRouter** (`https://openrouter.ai/api/v1/models`).
 *
 * Endpoint ini mengembalikan **ratusan model** dengan id berformat
 * `vendor/model` (`anthropic/claude-sonnet-4.5`, `openai/gpt-5`,
 * `google/gemini-2.5-pro`, …). Daftar **provider** diturunkan dari prefix id
 * tersebut, jadi dropdown provider di UI terisi otomatis (Anthropic, OpenAI,
 * Google, DeepSeek, Qwen, xAI, …) tanpa perlu hardcode dan tanpa API key.
 *
 * Semua provider hasil derivasi tetap dipanggil lewat **gateway OpenRouter**
 * (`https://openrouter.ai/api/v1`, dialek OpenAI-compatible) dengan id model
 * penuh (`anthropic/claude-sonnet-4.5`) dan **satu** API key
 * (`OPENROUTER_API_KEY`). Field `via` di provider menandai hal itu supaya UI bisa
 * menulis “Anthropic · via OpenRouter” dan tidak menipu user soal key mana yang
 * harus ditempel.
 *
 * Bentuk payload (disederhanakan):
 *
 * ```json
 * {
 *   "data": [
 *     {
 *       "id": "anthropic/claude-sonnet-4.5",
 *       "name": "Anthropic: Claude Sonnet 4.5",
 *       "context_length": 200000,
 *       "architecture": { "output_modalities": ["text"] },
 *       "top_provider": { "context_length": 200000, "max_completion_tokens": 64000 },
 *       "supported_parameters": ["tools", "reasoning", "temperature", …],
 *       "pricing": { "prompt": "0.000003", "completion": "0.000015" }
 *     }
 *   ]
 * }
 * ```
 *
 * `pricing` (USD **per token**, dikirim sebagai string) dinormalkan menjadi
 * `cost: { input, output }` **per 1 juta token** — bentuk yang sama dengan
 * models.dev — supaya `src/server/chat/usage.ts` bisa menghitung estimasi biaya
 * (NEXT-4).
 */
import type { CatalogModel, CatalogProvider, NormalizedCatalog } from "./models-dev.ts";

export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** Label gateway yang ditampilkan di UI (`Anthropic · via OpenRouter`). */
export const OPENROUTER_LABEL = "OpenRouter";
/** Nama variabel env gateway — hanya petunjuk input, nilainya tidak dibaca. */
export const OPENROUTER_ENV = "OPENROUTER_API_KEY";

/**
 * @deprecated Katalog OpenRouter kini dipecah menjadi satu provider per vendor
 * (`anthropic`, `openai`, …). Konstanta ini dipertahankan supaya impor lama tidak
 * pecah; tidak ada lagi provider bernama `openrouter` di katalog OpenRouter.
 */
export const OPENROUTER_PROVIDER_ID = "openrouter";

/** Bucket untuk model yang id-nya tidak berprefix vendor. */
export const OTHER_VENDOR = "other";

/**
 * Nama tampilan untuk vendor yang sering muncul. Slug lain dirapikan otomatis
 * oleh `prettifyVendor` (`some-new-vendor` → `Some New Vendor`).
 */
const VENDOR_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  deepseek: "DeepSeek",
  qwen: "Qwen",
  "x-ai": "xAI",
  "meta-llama": "Meta Llama",
  meta: "Meta",
  mistralai: "Mistral",
  moonshotai: "Moonshot AI",
  "z-ai": "Z.ai",
  cohere: "Cohere",
  amazon: "Amazon",
  nvidia: "NVIDIA",
  microsoft: "Microsoft",
  perplexity: "Perplexity",
  nousresearch: "Nous Research",
  minimax: "MiniMax",
  baidu: "Baidu",
  bytedance: "ByteDance",
  "ai21": "AI21",
  liquid: "Liquid AI",
  inception: "Inception",
  "tngtech": "TNG Tech",
  openrouter: "OpenRouter",
  other: "Other",
};

/**
 * Urutan preferensi model awal **di dalam satu vendor**. Model awal dipakai saat
 * provider baru ditambahkan (zero-config: user tidak memilih model dulu).
 */
const DEFAULT_MODEL_PREFERENCES: RegExp[] = [
  /\/claude-sonnet-4/,
  /\/claude-sonnet/,
  /\/gpt-5/,
  /\/gemini-[^/]*pro/,
  /\/gemini-/,
  /\/grok-4/,
  /\/deepseek-chat/,
  /openrouter\/auto/,
];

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

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
}

/** `anthropic/claude-sonnet-4.5` → `anthropic`; tanpa `/` → `null`. */
export function vendorFromModelId(id: string): string | null {
  const slash = id.indexOf("/");
  if (slash <= 0) return null;
  const vendor = id.slice(0, slash).trim().toLowerCase();
  return vendor || null;
}

/** `meta-llama` → `Meta Llama`, `x-ai` → `xAI`, `some-new-vendor` → `Some New Vendor`. */
export function prettifyVendor(slug: string): string {
  const known = VENDOR_NAMES[slug.toLowerCase()];
  if (known) return known;
  const words = slug.split(/[-_.\s]+/).filter(Boolean);
  if (!words.length) return slug;
  return words
    .map((word) => word.length <= 2 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Buang prefix vendor pada nama model OpenRouter
 * (`Anthropic: Claude Sonnet 4.5` → `Claude Sonnet 4.5`) **hanya** kalau prefix itu
 * memang cocok dengan vendor hasil derivasi. Nama lain dibiarkan apa adanya.
 */
export function stripVendorPrefix(name: string, vendorName: string, vendorSlug: string): string {
  const match = /^([^:]{1,40}):\s+(.+)$/.exec(name);
  if (!match) return name;
  const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const head = squash(match[1]);
  if (!head) return name;
  const candidates = [vendorName, prettifyVendor(vendorSlug), vendorSlug].map(squash);
  return candidates.includes(head) ? match[2].trim() : name;
}

/** Model yang jelas bukan model chat (embedding, dsb) dibuang dari daftar. */
function isChatModel(architecture: Record<string, unknown>): boolean {
  const outputs = asStringArray(architecture.output_modalities);
  if (!outputs.length) return true;
  return outputs.includes("text");
}

/** String/number harga per token → angka (menerima `"0.000003"` maupun `3e-6`). */
function asPrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * `pricing.prompt` / `pricing.completion` OpenRouter (USD per token) →
 * `{ input, output }` USD per 1 juta token. `null` bila keduanya tidak ada
 * (harga tidak diketahui → biaya tidak diklaim 0).
 */
function normalizePricing(raw: unknown): CatalogModel["cost"] {
  const pricing = asRecord(raw);
  const prompt = asPrice(pricing.prompt);
  const completion = asPrice(pricing.completion);
  if (prompt === null && completion === null) return null;
  const perMillion = (value: number | null) =>
    value === null ? 0 : Math.round(value * 1_000_000 * 1e6) / 1e6;
  return { input: perMillion(prompt), output: perMillion(completion) };
}

function normalizeModel(raw: unknown): CatalogModel | null {
  const entry = asRecord(raw);
  const id = asString(entry.id);
  if (!id) return null;

  const topProvider = asRecord(entry.top_provider);
  const parameters = asStringArray(entry.supported_parameters);

  return {
    id,
    name: asString(entry.name) ?? id,
    contextLimit: asNumber(entry.context_length) ?? asNumber(topProvider.context_length),
    outputLimit: asNumber(topProvider.max_completion_tokens),
    toolCall: parameters.includes("tools"),
    reasoning: parameters.includes("reasoning") || parameters.includes("include_reasoning"),
    cost: normalizePricing(entry.pricing),
  };
}

/**
 * Model awal untuk zero-config: pola populer yang mendukung tool calling, lalu
 * model pertama yang punya tool calling, lalu model pertama.
 */
export function pickDefaultModel(models: CatalogModel[]): string | null {
  if (!models.length) return null;
  for (const pattern of DEFAULT_MODEL_PREFERENCES) {
    const match = models.find((model) => model.toolCall && pattern.test(model.id));
    if (match) return match.id;
  }
  return models.find((model) => model.toolCall)?.id ?? models[0].id;
}

/**
 * Normalisasi payload OpenRouter → **satu provider per vendor**.
 *
 * - id model `vendor/model` → provider `vendor` (model tetap menyimpan id penuh
 *   karena itu yang diterima gateway);
 * - `baseUrl` semua provider = gateway OpenRouter, `env` = `OPENROUTER_API_KEY`,
 *   `via` = `OpenRouter` (penanda bahwa key yang dipakai adalah key OpenRouter);
 * - nama model dibersihkan dari prefix vendor agar daftar di UI ringkas;
 * - provider diurutkan: model terbanyak dulu (vendor populer di atas), lalu nama;
 * - defensif: model tanpa id dibuang, duplikat dibuang, non-chat dibuang, payload
 *   kosong → katalog kosong (bukan crash).
 */
export function normalizeOpenRouterCatalog(raw: unknown): NormalizedCatalog {
  const rows = asRecord(raw).data;
  const list = Array.isArray(rows) ? rows : [];

  const grouped = new Map<string, CatalogModel[]>();
  const seen = new Set<string>();
  for (const row of list) {
    if (!isChatModel(asRecord(asRecord(row).architecture))) continue;
    const model = normalizeModel(row);
    if (!model || seen.has(model.id)) continue;
    seen.add(model.id);
    const vendor = vendorFromModelId(model.id) ?? OTHER_VENDOR;
    const bucket = grouped.get(vendor);
    if (bucket) bucket.push(model);
    else grouped.set(vendor, [model]);
  }
  if (!grouped.size) return { providers: [], models: {} };

  const providers: CatalogProvider[] = [];
  const models: Record<string, CatalogModel[]> = {};

  for (const [vendor, group] of grouped) {
    const name = prettifyVendor(vendor);
    const display = group
      .map((model) => ({ ...model, name: stripVendorPrefix(model.name, name, vendor) }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    providers.push({
      id: vendor,
      name,
      // Gateway OpenRouter selalu OpenAI-compatible.
      dialect: "openai",
      // Bukan paket AI SDK: dipanggil sebagai endpoint OpenAI-compatible.
      npm: null,
      baseUrl: OPENROUTER_BASE_URL,
      docs: `https://openrouter.ai/models?q=${encodeURIComponent(vendor)}`,
      env: [OPENROUTER_ENV],
      modelCount: display.length,
      defaultModel: pickDefaultModel(display),
      via: OPENROUTER_LABEL,
    });
    models[vendor] = display;
  }

  providers.sort((a, b) => b.modelCount - a.modelCount || a.name.localeCompare(b.name));
  return { providers, models };
}
