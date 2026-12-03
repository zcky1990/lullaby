import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import {
  type CatalogStore,
  findProvider,
  inferDialect,
  loadCatalog,
  normalizeCatalog,
  type NormalizedCatalog,
  parseSnapshot,
  readCappedText,
  resetCatalogCache,
  seedSnapshot,
} from "../src/llm/models-dev.ts";

/**
 * Bentuk payload mengikuti `https://models.dev/api.json` (objek di-key id
 * provider + array `env` + peta `models`). Fixture sengaja kecil dan mencakup
 * kasus aneh: provider tanpa base URL, provider dialek lain, provider tanpa
 * model, dan field yang hilang.
 */
const FIXTURE = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    npm: "@ai-sdk/anthropic",
    doc: "https://docs.anthropic.com",
    models: {
      "claude-sonnet-4-5": {
        id: "claude-sonnet-4-5",
        name: "Claude Sonnet 4.5",
        tool_call: true,
        reasoning: true,
        limit: { context: 200000, output: 64000 },
        cost: { input: 3, output: 15 },
      },
      "claude-haiku": { name: "Claude Haiku" },
    },
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    env: ["OPENROUTER_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://openrouter.ai/api/v1",
    models: {
      "x/y": { id: "x/y", name: "X Y", tool_call: true, limit: { context: 1000000 } },
    },
  },
  google: {
    id: "google",
    name: "Google",
    env: ["GOOGLE_GENERATIVE_AI_API_KEY"],
    npm: "@ai-sdk/google",
    models: { gemini: { id: "gemini", name: "Gemini" } },
  },
  nobase: {
    id: "nobase",
    name: "No Base",
    npm: "@ai-sdk/openai-compatible",
    models: { m: { id: "m", name: "M" } },
  },
  empty: {
    id: "empty",
    name: "Empty",
    npm: "@ai-sdk/openai-compatible",
    api: "https://empty.test/v1",
    models: {},
  },
};

const NETWORK_TEXT = JSON.stringify(FIXTURE);
const NETWORK_AT = "2025-01-01T00:00:00.000Z";
const DAY = 24 * 60 * 60 * 1000;

interface MemoryStore extends CatalogStore {
  value: string | null;
}

function memoryStore(initial: string | null = null): MemoryStore {
  const store: MemoryStore = {
    value: initial,
    read: () => Promise.resolve(store.value),
    write: (value: string) => {
      store.value = value;
      return Promise.resolve();
    },
  };
  return store;
}

type Fetched = { text: string; fetchedAt?: string };

function networkFetcher(text = NETWORK_TEXT, fetchedAt = NETWORK_AT) {
  return (): Promise<Fetched> => Promise.resolve({ text, fetchedAt });
}

function failingFetcher(): () => Promise<Fetched> {
  return () => Promise.reject(new Error("offline"));
}

/** Snapshot persis seperti yang ditulis `loadCatalog` ke `app_settings`. */
function storedSnapshot(catalog: NormalizedCatalog, fetchedAt: string): string {
  return JSON.stringify({ fetchedAt, providers: catalog.providers, models: catalog.models });
}

function jsonResponse(text: string, chunkSize = 16): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let index = 0; index < bytes.length; index += chunkSize) {
          controller.enqueue(bytes.slice(index, index + chunkSize));
        }
        controller.close();
      },
    }),
  );
}

Deno.test("llm-catalog: normalizer menyusun provider + model dari payload models.dev", () => {
  const catalog = normalizeCatalog(FIXTURE);
  deepEqual(
    catalog.providers.map((provider) => provider.id),
    ["anthropic", "google", "nobase", "openrouter"],
  );

  const anthropic = catalog.providers.find((provider) => provider.id === "anthropic")!;
  equal(anthropic.name, "Anthropic");
  equal(anthropic.dialect, "anthropic");
  equal(anthropic.baseUrl, "https://api.anthropic.com/v1");
  deepEqual(anthropic.env, ["ANTHROPIC_API_KEY"]);
  equal(anthropic.modelCount, 2);
  // Zero-config: provider baru langsung punya model awal (urutan tampilan katalog).
  equal(anthropic.defaultModel, "claude-haiku");

  const models = catalog.models.anthropic ?? [];
  const sonnet = models.find((model) => model.id === "claude-sonnet-4-5")!;
  equal(sonnet.contextLimit, 200000);
  equal(sonnet.outputLimit, 64000);
  equal(sonnet.toolCall, true);
  equal(sonnet.reasoning, true);
  deepEqual(sonnet.cost, { input: 3, output: 15 });

  // `id` boleh hilang (diambil dari key peta); field opsional jadi null/false.
  const haiku = models.find((model) => model.id === "claude-haiku")!;
  equal(haiku.name, "Claude Haiku");
  equal(haiku.contextLimit, null);
  equal(haiku.cost, null);
  equal(haiku.toolCall, false);
});

Deno.test("llm-catalog: provider OpenAI-compatible memakai field api sebagai baseUrl", () => {
  const catalog = normalizeCatalog(FIXTURE);
  const openrouter = catalog.providers.find((provider) => provider.id === "openrouter")!;
  equal(openrouter.dialect, "openai");
  equal(openrouter.baseUrl, "https://openrouter.ai/api/v1");
  equal(openrouter.defaultModel, "x/y");
});

Deno.test("llm-catalog: provider non-OpenAI ditandai belum didukung", () => {
  const catalog = normalizeCatalog(FIXTURE);
  const google = catalog.providers.find((provider) => provider.id === "google")!;
  equal(google.dialect, "unsupported");
  // Tetap tampil (dengan model) supaya UI bisa menampilkan alasan, bukan hilang.
  equal((catalog.models.google ?? []).length, 1);

  const nobase = catalog.providers.find((provider) => provider.id === "nobase")!;
  equal(nobase.dialect, "unsupported");
  equal(nobase.baseUrl, null);
});

Deno.test("llm-catalog: provider tanpa model dibuang", () => {
  const catalog = normalizeCatalog(FIXTURE);
  equal(catalog.providers.some((provider) => provider.id === "empty"), false);
  equal(catalog.models.empty, undefined);
});

Deno.test("llm-catalog: inferDialect adalah satu-satunya sumber dialek", () => {
  equal(inferDialect("@ai-sdk/anthropic", null), "anthropic");
  equal(inferDialect("@ai-sdk/openai-compatible", "https://x.test/v1"), "openai");
  equal(inferDialect("@ai-sdk/google-vertex", "https://x.test/v1"), "unsupported");
  equal(inferDialect("@ai-sdk/amazon-bedrock", "https://x.test/v1"), "unsupported");
  equal(inferDialect("@ai-sdk/openai-compatible", null), "unsupported");
  equal(inferDialect(null, "https://x.test/v1"), "openai");
});

Deno.test("llm-catalog: normalizer tahan payload rusak", () => {
  deepEqual(normalizeCatalog(null).providers, []);
  deepEqual(normalizeCatalog("bukan objek").providers, []);
  deepEqual(normalizeCatalog({ x: { models: {} } }).providers, []);

  const partial = normalizeCatalog({ y: { models: { m: {} } } });
  equal(partial.providers[0].id, "y");
  equal(partial.models.y[0].id, "m");
  equal(partial.models.y[0].name, "m");
});

Deno.test("llm-catalog: readCappedText menghormati batas ukuran", async () => {
  const text = '{"a":1}';
  equal(await readCappedText(jsonResponse(text), 1000), text);
  await rejects(() => readCappedText(jsonResponse(text, 2), 4), /models_dev_too_large/);
});

Deno.test("llm-catalog: loadCatalog memakai jaringan sekali lalu cache memori", async () => {
  resetCatalogCache();
  const store = memoryStore();
  let calls = 0;
  const fetcher = () => {
    calls += 1;
    return networkFetcher()();
  };

  const first = await loadCatalog({ store, fetcher });
  equal(first.source, "network");
  equal(first.stale, false);
  equal(first.fetchedAt, NETWORK_AT);
  equal(calls, 1);
  ok(store.value && store.value.includes("openrouter"), "snapshot tersimpan");
  ok(store.value && store.value.includes("defaultModel"), "defaultModel ikut tersimpan");

  // Panggilan kedua tidak menyentuh jaringan (cache 24 jam).
  const second = await loadCatalog({ store, fetcher: failingFetcher() });
  equal(second.source, "network");
  equal(second.stale, false);
  equal(calls, 1);
});

Deno.test("llm-catalog: refresh gagal jatuh ke snapshot tersimpan", async () => {
  resetCatalogCache();
  const store = memoryStore();
  await loadCatalog({ store, fetcher: networkFetcher() });

  const refreshed = await loadCatalog({
    refresh: true,
    store,
    fetcher: failingFetcher(),
  });
  equal(refreshed.source, "snapshot");
  equal(refreshed.stale, true);
  ok(refreshed.providers.length > 0);
  ok(
    refreshed.providers.every((provider) => typeof provider.defaultModel === "string"),
    "snapshot basi tetap punya defaultModel",
  );
});

Deno.test("llm-catalog: snapshot segar dipakai tanpa jaringan", async () => {
  resetCatalogCache();
  const catalog = normalizeCatalog(FIXTURE);
  const store = memoryStore(storedSnapshot(catalog, new Date().toISOString()));

  let calls = 0;
  const fetcher = () => {
    calls += 1;
    return Promise.reject(new Error("offline")) as Promise<Fetched>;
  };
  const snapshot = await loadCatalog({ store, fetcher });

  equal(calls, 0);
  equal(snapshot.source, "snapshot");
  equal(snapshot.stale, false);
});

Deno.test("llm-catalog: snapshot kedaluwarsa + offline ditandai stale", async () => {
  resetCatalogCache();
  const catalog = normalizeCatalog(FIXTURE);
  const store = memoryStore(storedSnapshot(catalog, new Date(Date.now() - 30 * DAY).toISOString()));

  const snapshot = await loadCatalog({ store, fetcher: failingFetcher() });
  equal(snapshot.source, "snapshot");
  equal(snapshot.stale, true);
  ok(snapshot.providers.some((provider) => provider.id === "anthropic"));
});

Deno.test("llm-catalog: tanpa snapshot + offline memakai seed bundled", async () => {
  resetCatalogCache();
  const store = memoryStore();

  const snapshot = await loadCatalog({ store, fetcher: failingFetcher() });
  equal(snapshot.source, "seed");
  equal(snapshot.stale, true);

  const ids = snapshot.providers.map((provider) => provider.id);
  ok(ids.includes("anthropic"));
  ok(ids.includes("openai"));
  equal(store.value, null, "seed tidak ditulis sebagai snapshot");
  ok(
    snapshot.providers.every((provider) => provider.defaultModel !== null),
    "seed juga menyediakan model awal",
  );
});

Deno.test("llm-catalog: payload kosong dianggap gagal (bukan katalog kosong)", async () => {
  resetCatalogCache();
  const snapshot = await loadCatalog({
    store: memoryStore(),
    fetcher: networkFetcher("{}"),
  });
  equal(snapshot.source, "seed");
  ok(snapshot.providers.length > 0);
});

Deno.test("llm-catalog: parseSnapshot hanya menerima snapshot berisi provider", () => {
  equal(parseSnapshot(null), null);
  equal(parseSnapshot("bukan json"), null);
  equal(parseSnapshot("{}"), null);
  equal(parseSnapshot(JSON.stringify({ providers: [] })), null);

  const parsed = parseSnapshot(
    JSON.stringify({
      fetchedAt: NETWORK_AT,
      providers: [{ id: "anthropic", name: "Anthropic" }],
      models: {},
    }),
  );
  ok(parsed);
  equal(parsed!.providers.length, 1);
  equal(parsed!.source, "snapshot");
});

Deno.test("llm-catalog: snapshot lama tanpa defaultModel tetap dapat model awal", () => {
  const parsed = parseSnapshot(
    JSON.stringify({
      fetchedAt: NETWORK_AT,
      providers: [
        { id: "anthropic", name: "Anthropic", dialect: "anthropic", baseUrl: "https://x/v1" },
        { id: "kosong", name: "Kosong", dialect: "openai", baseUrl: "https://y/v1" },
      ],
      models: { anthropic: [{ id: "claude-x", name: "Claude X" }] },
    }),
  );
  ok(parsed);
  const anthropic = parsed!.providers.find((provider) => provider.id === "anthropic")!;
  equal(anthropic.defaultModel, "claude-x");
  const kosong = parsed!.providers.find((provider) => provider.id === "kosong")!;
  equal(kosong.defaultModel, null);
});

Deno.test("llm-catalog: findProvider mengembalikan model atau null", () => {
  const catalog = normalizeCatalog(FIXTURE);
  const snapshot = {
    providers: catalog.providers,
    models: catalog.models,
    fetchedAt: NETWORK_AT,
    source: "network" as const,
    stale: false,
  };

  const found = findProvider(snapshot, "anthropic");
  ok(found);
  equal(found!.provider.name, "Anthropic");
  equal(found!.models.length, 2);

  equal(findProvider(snapshot, "tidak-ada"), null);
});

Deno.test("llm-catalog: seedSnapshot berisi provider yang bisa langsung dipakai", () => {
  const seed = seedSnapshot();
  equal(seed.source, "seed");

  const anthropic = seed.providers.find((provider) => provider.id === "anthropic")!;
  equal(anthropic.dialect, "anthropic");
  ok((seed.models.anthropic ?? []).length > 0);
  // Provider yang belum didukung tetap ditandai, bukan dihapus.
  ok(seed.providers.some((provider) => provider.dialect === "unsupported"));
});
