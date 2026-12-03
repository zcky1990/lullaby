/**
 * Katalog dari API publik **OpenRouter** (`https://openrouter.ai/api/v1/models`).
 *
 * OpenRouter adalah gateway OpenAI-compatible: satu API key + satu base URL
 * memberi akses ke ratusan model dari banyak vendor (`anthropic/claude-sonnet-4.5`,
 * `openai/gpt-5`, `google/gemini-2.5-pro`, …). Karena itu katalog ini dipetakan
 * menjadi **satu provider** (`openrouter`) yang berisi semua model — persis
 * seperti OpenCode memperlakukan OpenRouter.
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
 * Harga sengaja **tidak** disimpan (UI zero-config tidak menampilkannya dan
 * nilainya berupa string per-token yang membuat snapshot membengkak).
 */
import type { CatalogModel, CatalogProvider, NormalizedCatalog } from "./models-dev.ts";

export const OPENROUTER_PROVIDER_ID = "openrouter";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

/**
 * Urutan preferensi model awal. Provider OpenRouter punya ratusan model, jadi
 * "model pertama" tidak cukup: dipilih model umum yang mendukung tool calling
 * agar provider baru langsung bisa dipakai untuk chat agent.
 */
const DEFAULT_MODEL_PREFERENCES: RegExp[] = [
  /^anthropic\/claude-sonnet-4/,
  /^anthropic\/claude-sonnet/,
  /^openai\/gpt-/,
  /^google\/gemini-/,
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

/** Model yang jelas bukan model chat (embedding, dsb) dibuang dari daftar. */
function isChatModel(architecture: Record<string, unknown>): boolean {
  const outputs = asStringArray(architecture.output_modalities);
  if (!outputs.length) return true;
  return outputs.includes("text");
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
    cost: null,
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
 * Normalisasi payload OpenRouter → satu provider `openrouter` + semua modelnya.
 * Defensif: model tanpa id dibuang, duplikat dibuang, payload kosong → katalog
 * kosong (bukan crash).
 */
export function normalizeOpenRouterCatalog(raw: unknown): NormalizedCatalog {
  const rows = asRecord(raw).data;
  const list = Array.isArray(rows) ? rows : [];

  const models: CatalogModel[] = [];
  const seen = new Set<string>();
  for (const row of list) {
    if (!isChatModel(asRecord(asRecord(row).architecture))) continue;
    const model = normalizeModel(row);
    if (!model || seen.has(model.id)) continue;
    seen.add(model.id);
    models.push(model);
  }
  if (!models.length) return { providers: [], models: {} };

  models.sort((a, b) => a.id.localeCompare(b.id));

  const provider: CatalogProvider = {
    id: OPENROUTER_PROVIDER_ID,
    name: "OpenRouter",
    dialect: "openai",
    // Bukan paket AI SDK: OpenRouter dipanggil sebagai endpoint OpenAI-compatible.
    npm: null,
    baseUrl: OPENROUTER_BASE_URL,
    docs: "https://openrouter.ai/docs",
    env: ["OPENROUTER_API_KEY"],
    modelCount: models.length,
    defaultModel: pickDefaultModel(models),
  };

  return { providers: [provider], models: { [OPENROUTER_PROVIDER_ID]: models } };
}
