import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "@/lib/i18n/messages";
import {
  type CatalogSourceId,
  findProviderAcrossSources,
  getCatalogIndex,
  type LlmCatalogProvider,
  type LlmCatalogResponse,
  type LlmCatalogSourcesResponse,
  resetCatalogIndexCache,
  saveCatalogSource,
} from "@/lib/llm-catalog";

/**
 * Guard **sumber katalog** LLM di sisi web:
 * - sumber bisa dipilih di form (OpenRouter = utama, models.dev = alternatif);
 * - katalog OpenRouter menurunkan provider dari prefix id model (`vendor/model`),
 *   jadi provider berbagi `baseUrl` gateway dan dibedakan lewat prefix/nama;
 * - pilihan disimpan lewat `POST /api/llm/catalog/source`;
 * - cache index dipisah per sumber;
 * - browser tidak pernah memanggil endpoint katalog langsung.
 */

const OPENROUTER_GATEWAY = "https://openrouter.ai/api/v1";

const provider = (patch: Partial<LlmCatalogProvider> = {}): LlmCatalogProvider => ({
  id: "anthropic",
  name: "Anthropic",
  dialect: "anthropic",
  npm: "@ai-sdk/anthropic",
  baseUrl: "https://api.anthropic.com/v1",
  docs: null,
  env: ["ANTHROPIC_API_KEY"],
  modelCount: 2,
  defaultModel: "claude-sonnet-4-5",
  ...patch,
});

/** Provider hasil derivasi katalog OpenRouter (satu gateway, banyak vendor). */
const OPENROUTER_ANTHROPIC = provider({
  id: "anthropic",
  name: "Anthropic",
  dialect: "openai",
  npm: null,
  baseUrl: OPENROUTER_GATEWAY,
  env: ["OPENROUTER_API_KEY"],
  modelCount: 12,
  defaultModel: "anthropic/claude-sonnet-4.5",
  via: "OpenRouter",
});

const OPENROUTER_OPENAI = provider({
  id: "openai",
  name: "OpenAI",
  dialect: "openai",
  npm: null,
  baseUrl: OPENROUTER_GATEWAY,
  env: ["OPENROUTER_API_KEY"],
  modelCount: 30,
  defaultModel: "openai/gpt-5",
  via: "OpenRouter",
});

const SOURCES: LlmCatalogSourcesResponse = {
  selected: "openrouter",
  default: "openrouter",
  sources: [
    {
      id: "openrouter",
      label: "OpenRouter",
      url: "https://openrouter.ai/api/v1/models",
      docs: "https://openrouter.ai/docs",
      default: true,
    },
    {
      id: "modelsdev",
      label: "models.dev",
      url: "https://models.dev/api.json",
      docs: "https://models.dev",
      default: false,
    },
  ],
};

function indexResponse(providers: LlmCatalogProvider[], sourceId: CatalogSourceId) {
  return {
    providers,
    fetchedAt: new Date().toISOString(),
    source: "network" as const,
    stale: false,
    sourceId,
    sourceLabel: sourceId === "openrouter" ? "OpenRouter" : "models.dev",
    sourceUrl: sourceId === "openrouter"
      ? "https://openrouter.ai/api/v1/models"
      : "https://models.dev/api.json",
    cacheHours: 24,
  } satisfies LlmCatalogResponse;
}

const json = (data: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(data), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );

/** Stub fetch yang meniru backend sumber katalog; mengembalikan daftar URL. */
function stubFetch(): string[] {
  const urls: string[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.startsWith("/api/llm/catalog/sources")) return json(SOURCES);
    if (url.startsWith("/api/llm/catalog/source")) return json({ selected: "modelsdev" });
    if (url.includes("source=openrouter")) {
      return json(indexResponse([OPENROUTER_ANTHROPIC, OPENROUTER_OPENAI], "openrouter"));
    }
    return json(indexResponse([provider()], "modelsdev"));
  });
  return urls;
}

beforeEach(() => {
  resetCatalogIndexCache();
});

afterEach(() => {
  resetCatalogIndexCache();
  vi.unstubAllGlobals();
});

describe("getCatalogIndex (cache per sumber)", () => {
  it("sumber berbeda memakai request berbeda, sumber sama di-cache", async () => {
    const urls = stubFetch();

    const openrouter = await getCatalogIndex({ source: "openrouter" });
    expect(openrouter.sourceId).toBe("openrouter");
    expect(openrouter.providers.map((item) => item.id)).toEqual(["anthropic", "openai"]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("source=openrouter");

    await getCatalogIndex({ source: "openrouter" });
    expect(urls).toHaveLength(1);

    const modelsdev = await getCatalogIndex({ source: "modelsdev" });
    expect(modelsdev.sourceId).toBe("modelsdev");
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("source=modelsdev");
  });

  it("refresh memaksa request ulang hanya untuk sumber itu", async () => {
    const urls = stubFetch();
    await getCatalogIndex({ source: "openrouter" });
    await getCatalogIndex({ source: "openrouter", refresh: true });
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("refresh=1");
  });
});

describe("findProviderAcrossSources", () => {
  it("mencoba sumber pilihan dulu, lalu sumber lain", async () => {
    const urls = stubFetch();

    const found = await findProviderAcrossSources({ baseUrl: "https://api.anthropic.com/v1" });
    expect(found?.sourceId).toBe("modelsdev");
    expect(found?.provider.id).toBe("anthropic");

    expect(urls[0]).toBe("/api/llm/catalog/sources");
    expect(urls[1]).toContain("source=openrouter");
    expect(urls[2]).toContain("source=modelsdev");
  });

  it("provider hasil derivasi OpenRouter dikenali dari prefix id model", async () => {
    stubFetch();

    const found = await findProviderAcrossSources({
      baseUrl: `${OPENROUTER_GATEWAY}/`,
      name: "OpenAI",
      model: "openai/gpt-5",
    });
    expect(found?.sourceId).toBe("openrouter");
    expect(found?.provider.id).toBe("openai");
    expect(found?.provider.via).toBe("OpenRouter");
  });

  it("provider gateway lama (nama 'OpenRouter') tetap dipetakan lewat prefix model", async () => {
    stubFetch();

    const found = await findProviderAcrossSources({
      baseUrl: OPENROUTER_GATEWAY,
      name: "OpenRouter",
      model: "anthropic/claude-sonnet-4.5",
    });
    expect(found?.sourceId).toBe("openrouter");
    expect(found?.provider.id).toBe("anthropic");
  });

  it("tanpa info model, baseUrl yang dipakai banyak provider tidak ditebak", async () => {
    stubFetch();
    // `selected` = openrouter; semua provider di sumber itu berbagi gateway.
    expect(await findProviderAcrossSources({ baseUrl: OPENROUTER_GATEWAY })).toBeNull();
  });

  it("provider custom (tidak ada di katalog) → null", async () => {
    stubFetch();
    expect(
      await findProviderAcrossSources({ baseUrl: "http://localhost:11434", name: "Ollama" }),
    ).toBeNull();
  });

  it("kegagalan satu sumber tidak menggagalkan pencarian", async () => {
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/llm/catalog/sources")) return json(SOURCES);
      if (url.includes("source=openrouter")) {
        return Promise.resolve(new Response("boom", { status: 500 }));
      }
      return json(indexResponse([provider()], "modelsdev"));
    });

    const found = await findProviderAcrossSources({ baseUrl: "https://api.anthropic.com/v1" });
    expect(found?.sourceId).toBe("modelsdev");
  });
});

describe("saveCatalogSource", () => {
  it("menyimpan pilihan sumber lewat POST JSON", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return json({ selected: "modelsdev" });
    });

    const result = await saveCatalogSource("modelsdev");
    expect(result.selected).toBe("modelsdev");
    expect(calls[0].url).toBe("/api/llm/catalog/source");
    expect(calls[0].init?.method).toBe("POST");
    expect(String(calls[0].init?.body)).toContain("modelsdev");
  });
});

describe("kamus sumber katalog tersedia di kedua bahasa", () => {
  const keys = [
    "settings.llm.catalog.sourceLabel",
    "settings.llm.catalog.sourceMain",
    "settings.llm.catalog.sourceHint",
    "settings.llm.catalog.emptySource",
    "settings.llm.catalog.modelSource",
    "settings.llm.catalog.status",
    "settings.llm.catalog.staleHint",
    "settings.llm.catalog.error",
    "settings.llm.catalog.via",
    "settings.llm.catalog.viaHint",
  ];

  it("semua key ada di id dan en", () => {
    for (const key of keys) {
      expect(messages.id[key], `id:${key}`).toBeTruthy();
      expect(messages.en[key], `en:${key}`).toBeTruthy();
    }
  });

  it("status memuat label sumber dan asal data", () => {
    expect(messages.id["settings.llm.catalog.status"]).toContain("{source}");
    expect(messages.en["settings.llm.catalog.status"]).toContain("{origin}");
  });
});

describe("guard struktur UI (sumber katalog bisa dipilih)", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const form = read("../components/llm/LlmCatalogCreateForm.tsx");
  const picker = read("../components/llm/CatalogProviderPicker.tsx");
  const modelPicker = read("../components/llm/ProviderModelPicker.tsx");

  it("form memuat daftar sumber, mengingat pilihan, dan mengirim source", () => {
    expect(form).toContain("getCatalogSources()");
    expect(form).toContain("saveCatalogSource(");
    expect(form).toContain("getCatalogIndex({ source");
    expect(form).toContain("onSourceChange");
  });

  it("dropdown sumber ada di picker (bukan hardcode models.dev)", () => {
    expect(picker).toContain("sourceLabel");
    expect(picker).toContain("sourceHint");
    expect(picker).toContain("onSourceChange");
    expect(picker).toContain("<SelectItem key={source.id}");
  });

  it("provider gateway ditandai 'via' + key-nya dijelaskan", () => {
    expect(picker).toContain("provider.via");
    expect(form).toContain("viaHint");
  });

  it("picker model mencari provider di semua sumber + memakai sumber yang cocok", () => {
    expect(modelPicker).toContain("findProviderAcrossSources");
    expect(modelPicker).toContain("source: found.sourceId");
  });

  it("browser tidak memanggil endpoint katalog langsung", () => {
    for (const source of [form, picker, modelPicker]) {
      expect(source).not.toContain("openrouter.ai/api/v1/models");
      expect(source).not.toContain("models.dev/api.json");
    }
  });
});
