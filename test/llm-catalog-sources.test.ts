import { deepEqual, equal, ok } from "node:assert/strict";
import {
  CATALOG_SOURCES,
  catalogSource,
  type CatalogSourceDefinition,
  catalogSourceList,
  DEFAULT_CATALOG_SOURCE,
  emptySeedSnapshot,
  loadCatalogSource,
  normalizeSourceId,
} from "../src/llm/catalog.ts";
import { type CatalogStore, resetCatalogCache } from "../src/llm/models-dev.ts";
import {
  normalizeOpenRouterCatalog,
  OPENROUTER_BASE_URL,
  OPENROUTER_MODELS_URL,
  pickDefaultModel,
} from "../src/llm/openrouter.ts";
import { handleLlmCatalogRequest } from "../src/server/routes/llm-catalog.ts";
import { APP_TOKEN_HEADER, appToken } from "../src/server/session.ts";

/**
 * Guard **sumber katalog** LLM:
 * - `openrouter` (`https://openrouter.ai/api/v1/models`) sebagai sumber utama →
 *   satu provider berisi ratusan model, satu API key;
 * - `modelsdev` tetap ada (banyak provider, API key masing-masing);
 * - snapshot/cache/seed dipisah per sumber sehingga tidak saling menimpa;
 * - pilihan sumber disimpan di `app_settings` (default OpenRouter).
 *
 * Test ini **tidak** menyentuh jaringan: `fetcher` dan `storeFactory` disuntik.
 * Route hanya diuji untuk kasus yang berhenti sebelum DB/`fetch` (401/405/null).
 */

const NETWORK_AT = "2025-01-01T00:00:00.000Z";

/** Bentuk payload `https://openrouter.ai/api/v1/models` (disederhanakan). */
const OPENROUTER_FIXTURE = {
  data: [
    {
      id: "google/gemini-2.5-pro",
      name: "Google: Gemini 2.5 Pro",
      context_length: 1048576,
      architecture: { output_modalities: ["text"] },
      top_provider: { max_completion_tokens: 65536 },
      supported_parameters: ["tools", "reasoning"],
      pricing: { prompt: "0.00000125", completion: "0.00001" },
    },
    {
      id: "anthropic/claude-sonnet-4.5",
      name: "Anthropic: Claude Sonnet 4.5",
      context_length: 200000,
      architecture: { output_modalities: ["text"] },
      top_provider: { context_length: 200000, max_completion_tokens: 64000 },
      supported_parameters: ["tools", "reasoning", "temperature"],
      pricing: { prompt: "0.000003", completion: "0.000015" },
    },
    {
      id: "openai/gpt-5",
      name: "OpenAI: GPT-5",
      architecture: { output_modalities: ["text"] },
      supported_parameters: ["tools"],
    },
    {
      // Embedding: bukan model chat → dibuang.
      id: "openai/text-embedding-3-large",
      name: "OpenAI: Embedding",
      architecture: { output_modalities: ["embeddings"] },
      supported_parameters: [],
    },
    // Tanpa id → dibuang.
    { name: "Tanpa ID" },
    // Duplikat id → dibuang.
    { id: "openai/gpt-5", name: "Duplikat" },
  ],
};

/** Bentuk payload `https://models.dev/api.json` (disederhanakan). */
const MODELS_DEV_FIXTURE = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    npm: "@ai-sdk/anthropic",
    models: {
      "claude-sonnet-4-5": { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", tool_call: true },
    },
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    env: ["OPENROUTER_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://openrouter.ai/api/v1",
    models: { "x/y": { id: "x/y", name: "X Y", tool_call: true } },
  },
};

interface MemoryStore extends CatalogStore {
  value: string | null;
}

function memoryStore(): MemoryStore {
  const store: MemoryStore = {
    value: null,
    read: () => Promise.resolve(store.value),
    write: (value: string) => {
      store.value = value;
      return Promise.resolve();
    },
  };
  return store;
}

Deno.test("openrouter: katalog dipetakan ke satu provider gateway", () => {
  const catalog = normalizeOpenRouterCatalog(OPENROUTER_FIXTURE);
  equal(catalog.providers.length, 1);

  const provider = catalog.providers[0];
  equal(provider.id, "openrouter");
  equal(provider.name, "OpenRouter");
  // OpenRouter dipanggil sebagai endpoint OpenAI-compatible.
  equal(provider.dialect, "openai");
  equal(provider.baseUrl, OPENROUTER_BASE_URL);
  deepEqual(provider.env, ["OPENROUTER_API_KEY"]);
  // Tiga model chat (embedding, tanpa id, dan duplikat dibuang).
  equal(provider.modelCount, 3);

  const models = catalog.models.openrouter ?? [];
  deepEqual(
    models.map((model) => model.id),
    ["anthropic/claude-sonnet-4.5", "google/gemini-2.5-pro", "openai/gpt-5"],
  );
  // Zero-config: model awal bukan sekadar "model pertama" (yang alfabetis).
  equal(provider.defaultModel, "anthropic/claude-sonnet-4.5");

  const sonnet = models.find((model) => model.id === "anthropic/claude-sonnet-4.5")!;
  equal(sonnet.toolCall, true);
  equal(sonnet.reasoning, true);
  equal(sonnet.contextLimit, 200000);
  equal(sonnet.outputLimit, 64000);
  // Harga tidak disimpan (string per-token, tidak ditampilkan UI).
  equal(sonnet.cost, null);

  const gpt = models.find((model) => model.id === "openai/gpt-5")!;
  equal(gpt.contextLimit, null);
  equal(gpt.reasoning, false);
});

Deno.test("openrouter: payload rusak/kosong tidak melempar", () => {
  deepEqual(normalizeOpenRouterCatalog(null).providers, []);
  deepEqual(normalizeOpenRouterCatalog("bukan objek").providers, []);
  deepEqual(normalizeOpenRouterCatalog({ data: [] }).providers, []);
  deepEqual(normalizeOpenRouterCatalog({ data: [{ name: "tanpa id" }] }).providers, []);
});

Deno.test("openrouter: pickDefaultModel memilih model populer yang mendukung tool", () => {
  const build = (id: string, toolCall: boolean) => ({
    id,
    name: id,
    contextLimit: null,
    outputLimit: null,
    toolCall,
    reasoning: false,
    cost: null,
  });

  equal(
    pickDefaultModel([build("aaa/alpha", true), build("anthropic/claude-sonnet-4.5", true)]),
    "anthropic/claude-sonnet-4.5",
  );
  // Tidak ada pola populer → model pertama yang punya tool calling.
  equal(pickDefaultModel([build("aaa/alpha", false), build("bbb/beta", true)]), "bbb/beta");
  // Tidak ada yang punya tool calling → model pertama.
  equal(pickDefaultModel([build("aaa/alpha", false)]), "aaa/alpha");
  equal(pickDefaultModel([]), null);
});

Deno.test("sumber katalog: OpenRouter default + alias normalisasi", () => {
  equal(DEFAULT_CATALOG_SOURCE, "openrouter");
  equal(CATALOG_SOURCES[0].id, "openrouter");
  equal(normalizeSourceId("openrouter"), "openrouter");
  equal(normalizeSourceId("OpenRouter"), "openrouter");
  equal(normalizeSourceId(" open-router "), "openrouter");
  // Label user (`models.dev` / `models-dev`) tetap dikenali.
  equal(normalizeSourceId("models.dev"), "modelsdev");
  equal(normalizeSourceId("MODELS-DEV"), "modelsdev");
  equal(normalizeSourceId("modelsdev"), "modelsdev");
  // Nilai tak dikenal/tidak ada → sumber default.
  equal(normalizeSourceId("ngawur"), "openrouter");
  equal(normalizeSourceId(null), "openrouter");
  equal(normalizeSourceId(42), "openrouter");
});

Deno.test("sumber katalog: daftar untuk UI + snapshot key unik", () => {
  const list = catalogSourceList();
  equal(list.length, 2);
  equal(list[0].id, "openrouter");
  equal(list[0].default, true);
  equal(list[0].url, OPENROUTER_MODELS_URL);
  equal(list[1].id, "modelsdev");
  equal(list[1].default, false);

  const keys = CATALOG_SOURCES.map((source) => source.storeKey);
  equal(new Set(keys).size, keys.length, "snapshot tiap sumber harus terpisah");
  // Backward compat: snapshot models.dev memakai key lama.
  equal(catalogSource("modelsdev").storeKey, "llm_catalog_snapshot");
  equal(catalogSource("openrouter").storeKey, "llm_catalog_snapshot_openrouter");
  // Nilai tak dikenal → definisi default (bukan undefined).
  equal(catalogSource("ngawur").id, "openrouter");
});

Deno.test("sumber katalog: snapshot & cache dipisah per sumber", async () => {
  resetCatalogCache();
  const stores: Record<string, MemoryStore> = {
    openrouter: memoryStore(),
    modelsdev: memoryStore(),
  };
  const calls: string[] = [];
  const options = {
    storeFactory: (source: CatalogSourceDefinition) => stores[source.id],
    fetcher: (source: CatalogSourceDefinition) => {
      calls.push(source.id);
      const text = source.id === "openrouter"
        ? JSON.stringify(OPENROUTER_FIXTURE)
        : JSON.stringify(MODELS_DEV_FIXTURE);
      return Promise.resolve({ text, fetchedAt: NETWORK_AT });
    },
  };

  const openrouter = await loadCatalogSource("openrouter", options);
  equal(openrouter.sourceId, "openrouter");
  equal(openrouter.sourceLabel, "OpenRouter");
  equal(openrouter.sourceUrl, OPENROUTER_MODELS_URL);
  equal(openrouter.source, "network");
  equal(openrouter.cacheHours, 24);
  equal(openrouter.providers.length, 1);
  equal(openrouter.providers[0].id, "openrouter");
  ok(stores.openrouter.value?.includes("claude-sonnet-4.5"));
  equal(stores.modelsdev.value, null, "sumber lain tidak ikut tertulis");

  const modelsdev = await loadCatalogSource("modelsdev", options);
  equal(modelsdev.sourceId, "modelsdev");
  equal(modelsdev.source, "network");
  equal(modelsdev.providers.length, 2);
  ok(stores.modelsdev.value?.includes("anthropic"));
  ok(stores.openrouter.value?.includes("openrouter"), "snapshot OpenRouter tidak tertimpa");

  // Cache memori per sumber: panggilan kedua tidak menyentuh jaringan.
  await loadCatalogSource("openrouter", options);
  await loadCatalogSource("models.dev", options); // alias → sumber yang sama
  deepEqual(calls, ["openrouter", "modelsdev"]);
});

Deno.test("sumber katalog: OpenRouter offline tanpa snapshot → kosong, bukan crash", async () => {
  resetCatalogCache();
  const stores: Record<string, MemoryStore> = {
    openrouter: memoryStore(),
    modelsdev: memoryStore(),
  };
  const options = {
    storeFactory: (source: CatalogSourceDefinition) => stores[source.id],
    fetcher: () => Promise.reject(new Error("offline")),
  };

  const openrouter = await loadCatalogSource("openrouter", options);
  equal(openrouter.source, "seed");
  equal(openrouter.stale, true);
  equal(openrouter.sourceId, "openrouter");
  deepEqual(openrouter.providers, []);
  deepEqual(openrouter.models, {});

  // models.dev tetap punya seed bundled (first run offline tetap bisa dipakai).
  const modelsdev = await loadCatalogSource("modelsdev", options);
  equal(modelsdev.source, "seed");
  ok(modelsdev.providers.some((provider) => provider.id === "anthropic"));
});

Deno.test("sumber katalog: seed OpenRouter sengaja kosong", () => {
  const seed = emptySeedSnapshot();
  deepEqual(seed.providers, []);
  deepEqual(seed.models, {});
  equal(seed.source, "seed");
  equal(seed.stale, true);
});

Deno.test("route katalog: path lain → null, tanpa token → 401, metode salah → 405", async () => {
  const request = (path: string, init: RequestInit = {}) =>
    new Request(`http://127.0.0.1:9999${path}`, init);
  const authed = (path: string, init: RequestInit = {}) =>
    request(path, { ...init, headers: { [APP_TOKEN_HEADER]: appToken() } });

  equal(await handleLlmCatalogRequest(request("/api/health")), null);
  equal(await handleLlmCatalogRequest(request("/api/llm")), null);

  // Tanpa `app_token` → ditolak sebelum menyentuh DB/jaringan.
  equal((await handleLlmCatalogRequest(request("/api/llm/catalog")))?.status, 401);
  equal((await handleLlmCatalogRequest(request("/api/llm/catalog/sources")))?.status, 401);
  equal(
    (await handleLlmCatalogRequest(request("/api/llm/catalog/source", { method: "POST" })))
      ?.status,
    401,
  );

  // Pilihan sumber hanya bisa ditulis lewat POST.
  equal((await handleLlmCatalogRequest(authed("/api/llm/catalog/source")))?.status, 405);
  // Index & detail read-only.
  equal(
    (await handleLlmCatalogRequest(authed("/api/llm/catalog", { method: "POST" })))?.status,
    405,
  );
  equal(
    (await handleLlmCatalogRequest(authed("/api/llm/catalog/openrouter", { method: "DELETE" })))
      ?.status,
    405,
  );
});
