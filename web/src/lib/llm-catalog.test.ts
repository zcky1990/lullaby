import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messages } from "@/lib/i18n/messages";
import {
  catalogToPayload,
  dialectLabel,
  dialectToProvider,
  filterModels,
  filterProviders,
  findCatalogProvider,
  formatContext,
  formatFetchedAt,
  getCatalogIndex,
  isSelectable,
  type LlmCatalogModel,
  type LlmCatalogProvider,
  normalizeBaseUrl,
  resetCatalogIndexCache,
  vendorPrefix,
} from "@/lib/llm-catalog";

/**
 * Guard LLM-CATALOG — alur **zero-config**:
 * - tambah provider = pilih provider + API key (model dari `defaultModel`),
 * - model diganti dari katalog setelah provider tersimpan,
 * - harga/context limit tidak ditampilkan di UI,
 * - katalog selalu lewat backend, tidak ikut chunk utama.
 */
const provider = (patch: Partial<LlmCatalogProvider> = {}): LlmCatalogProvider => ({
  id: "anthropic",
  name: "Anthropic",
  dialect: "anthropic",
  npm: "@ai-sdk/anthropic",
  baseUrl: "https://api.anthropic.com/v1",
  docs: null,
  env: ["ANTHROPIC_API_KEY"],
  modelCount: 3,
  defaultModel: "claude-sonnet-4-5",
  ...patch,
});

const model = (patch: Partial<LlmCatalogModel> = {}): LlmCatalogModel => ({
  id: "claude-sonnet-4-5",
  name: "Claude Sonnet 4.5",
  contextLimit: 200000,
  outputLimit: 64000,
  toolCall: true,
  reasoning: true,
  cost: { input: 3, output: 15 },
  ...patch,
});

describe("filterProviders", () => {
  const providers = [
    provider(),
    provider({
      id: "openrouter",
      name: "OpenRouter",
      dialect: "openai",
      npm: "@ai-sdk/openai-compatible",
      baseUrl: "https://openrouter.ai/api/v1",
      env: ["OPENROUTER_API_KEY"],
    }),
    provider({ id: "google", name: "Google", dialect: "unsupported", env: [], baseUrl: null }),
  ];

  it("mengembalikan semua saat query kosong", () => {
    expect(filterProviders(providers, "   ")).toHaveLength(3);
  });

  it("mencocokkan id, nama, npm, dan nama env", () => {
    expect(filterProviders(providers, "open").map((item) => item.id)).toEqual(["openrouter"]);
    expect(filterProviders(providers, "anthropic").map((item) => item.id)).toEqual(["anthropic"]);
    expect(filterProviders(providers, "OPENROUTER_API_KEY").map((item) => item.id)).toEqual([
      "openrouter",
    ]);
  });

  it("mendukung beberapa kata (AND)", () => {
    expect(filterProviders(providers, "openrouter route")).toHaveLength(0);
    expect(filterProviders(providers, "open compatible")).toHaveLength(1);
  });
});

describe("filterModels", () => {
  const models = [
    model(),
    model({ id: "claude-haiku-4-5", name: "Claude Haiku 4.5" }),
  ];

  it("mencocokkan id dan nama", () => {
    expect(filterModels(models, "haiku").map((item) => item.id)).toEqual(["claude-haiku-4-5"]);
    expect(filterModels(models, "sonnet 4.5").map((item) => item.id)).toEqual([
      "claude-sonnet-4-5",
    ]);
    expect(filterModels(models, "")).toHaveLength(2);
  });
});

describe("formatContext (helper diagnostik)", () => {
  it("meringkas context limit", () => {
    expect(formatContext(200000)).toBe("200K");
    expect(formatContext(1048576)).toBe("1M");
    expect(formatContext(null)).toBe("—");
  });
});

describe("pemetaan dialek → payload provider", () => {
  it("label dialek", () => {
    expect(dialectLabel("openai")).toBe("OpenAI-compatible");
    expect(dialectLabel("anthropic")).toBe("Anthropic API");
    expect(dialectLabel("unsupported")).toBe("Belum didukung");
  });

  it("dialectToProvider hanya untuk dialek yang didukung", () => {
    expect(dialectToProvider("anthropic")).toBe("anthropic");
    expect(dialectToProvider("openai")).toBe("openai");
    expect(dialectToProvider("unsupported")).toBeNull();
  });

  it("hanya provider dengan baseUrl + dialek didukung yang bisa dipilih", () => {
    expect(isSelectable(provider())).toBe(true);
    expect(isSelectable(provider({ dialect: "openai" }))).toBe(true);
    expect(isSelectable(provider({ dialect: "unsupported" }))).toBe(false);
    expect(isSelectable(provider({ baseUrl: null }))).toBe(false);
  });
});

describe("catalogToPayload (zero-config)", () => {
  it("memakai defaultModel tanpa memilih model", () => {
    expect(catalogToPayload(provider())).toEqual({
      name: "Anthropic",
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      baseUrl: "https://api.anthropic.com/v1",
      mode: "api",
    });
  });

  it("model bisa dioverride (picker setelah provider tersimpan)", () => {
    expect(
      catalogToPayload(provider({ dialect: "openai" }), {
        model: "x/y",
        name: " Router ",
      }),
    ).toEqual({
      name: "Router",
      provider: "openai",
      model: "x/y",
      baseUrl: "https://api.anthropic.com/v1",
      mode: "api",
    });
  });

  it("menolak provider tanpa model / belum didukung / tanpa baseUrl", () => {
    expect(catalogToPayload(provider({ defaultModel: null }))).toBeNull();
    expect(catalogToPayload(provider({ defaultModel: "  " }))).toBeNull();
    expect(catalogToPayload(provider({ dialect: "unsupported" }))).toBeNull();
    expect(catalogToPayload(provider({ baseUrl: null }))).toBeNull();
  });
});

describe("findCatalogProvider (provider tersimpan → entri katalog)", () => {
  const providers = [
    provider(),
    provider({
      id: "openrouter",
      name: "OpenRouter",
      dialect: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
    }),
  ];

  it("mencocokkan baseUrl termasuk perbedaan trailing slash & kapital", () => {
    expect(normalizeBaseUrl(" https://API.Anthropic.com/v1/ ")).toBe(
      "https://api.anthropic.com/v1",
    );
    expect(
      findCatalogProvider(providers, { baseUrl: "https://openrouter.ai/api/v1/" })?.id,
    ).toBe("openrouter");
  });

  it("jatuh ke nama bila baseUrl tidak cocok, dan null untuk provider custom", () => {
    expect(findCatalogProvider(providers, { baseUrl: "http://localhost:11434", name: "Anthropic" })?.id)
      .toBe("anthropic");
    expect(findCatalogProvider(providers, { baseUrl: "http://localhost:11434", name: "Ollama" }))
      .toBeNull();
    expect(findCatalogProvider(providers, { baseUrl: null, name: null })).toBeNull();
  });
});

describe("findCatalogProvider untuk katalog gateway (provider dari prefix id model)", () => {
  const GATEWAY = "https://openrouter.ai/api/v1";
  const gatewayProviders = [
    provider({
      id: "anthropic",
      name: "Anthropic",
      dialect: "openai",
      npm: null,
      baseUrl: GATEWAY,
      env: ["OPENROUTER_API_KEY"],
      modelCount: 12,
      defaultModel: "anthropic/claude-sonnet-4.5",
      via: "OpenRouter",
    }),
    provider({
      id: "openai",
      name: "OpenAI",
      dialect: "openai",
      npm: null,
      baseUrl: GATEWAY,
      env: ["OPENROUTER_API_KEY"],
      modelCount: 30,
      defaultModel: "openai/gpt-5",
      via: "OpenRouter",
    }),
  ];

  it("prefix id model menentukan provider (bukan provider pertama yang berbagi base URL)", () => {
    expect(
      findCatalogProvider(gatewayProviders, {
        baseUrl: GATEWAY,
        name: "OpenAI",
        model: "openai/gpt-5",
      })?.id,
    ).toBe("openai");
    // Prefix menang atas nama: data tersimpan tidak konsisten pun tetap benar.
    expect(
      findCatalogProvider(gatewayProviders, {
        baseUrl: `${GATEWAY}/`,
        name: "OpenAI",
        model: "anthropic/claude-sonnet-4.5",
      })?.id,
    ).toBe("anthropic");
  });

  it("baseUrl saja tidak menebak saat banyak provider berbagi gateway", () => {
    expect(findCatalogProvider(gatewayProviders, { baseUrl: GATEWAY })).toBeNull();
  });

  it("provider gateway lama (nama 'OpenRouter') tetap dikenali dari prefix model", () => {
    expect(
      findCatalogProvider(gatewayProviders, {
        baseUrl: GATEWAY,
        name: "OpenRouter",
        model: "openai/gpt-5",
      })?.id,
    ).toBe("openai");
  });

  it("vendorPrefix hanya untuk id berformat vendor/model", () => {
    expect(vendorPrefix("anthropic/claude-sonnet-4.5")).toBe("anthropic");
    expect(vendorPrefix("openai/gpt-5")).toBe("openai");
    expect(vendorPrefix("claude-sonnet-4-5")).toBeNull();
    expect(vendorPrefix("")).toBeNull();
    expect(vendorPrefix(null)).toBeNull();
  });
});

describe("formatFetchedAt", () => {
  it("nilai rusak/epoch jadi —", () => {
    expect(formatFetchedAt("bukan tanggal")).toBe("—");
    expect(formatFetchedAt(new Date(0).toISOString())).toBe("—");
    expect(formatFetchedAt("2025-01-01T00:00:00.000Z")).not.toBe("—");
  });
});

describe("getCatalogIndex (cache per sesi UI)", () => {
  afterEach(() => {
    resetCatalogIndexCache();
    vi.unstubAllGlobals();
  });

  const payload = {
    providers: [provider()],
    fetchedAt: new Date().toISOString(),
    source: "network",
    stale: false,
    sourceUrl: "https://models.dev/api.json",
    cacheHours: 24,
  };

  it("dua pemanggilan berbagi satu request, refresh memaksa request baru", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", () => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });

    const first = await getCatalogIndex();
    const second = await getCatalogIndex();
    expect(first.providers).toHaveLength(1);
    expect(second.providers).toHaveLength(1);
    expect(calls).toBe(1);

    await getCatalogIndex({ refresh: true });
    expect(calls).toBe(2);
  });

  it("kegagalan tidak menyimpan promise (bisa retry)", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", () => {
      calls += 1;
      if (calls === 1) return Promise.resolve(new Response("nope", { status: 500 }));
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });

    await expect(getCatalogIndex()).rejects.toBeTruthy();
    const ok = await getCatalogIndex();
    expect(ok.providers).toHaveLength(1);
    expect(calls).toBe(2);
  });
});

describe("kamus katalog tersedia di kedua bahasa", () => {
  const keys = [
    "settings.llm.catalog.tab",
    "settings.llm.catalog.tabCustom",
    "settings.llm.catalog.refresh",
    "settings.llm.catalog.status",
    "settings.llm.catalog.stale",
    "settings.llm.catalog.staleHint",
    "settings.llm.catalog.providerLabel",
    "settings.llm.catalog.pickProvider",
    "settings.llm.catalog.notSupported",
    "settings.llm.catalog.via",
    "settings.llm.catalog.viaHint",
    "settings.llm.catalog.searchModel",
    "settings.llm.catalog.modelEmpty",
    "settings.llm.catalog.modelList",
    "settings.llm.catalog.showing",
    "settings.llm.catalog.modelLabel",
    "settings.llm.catalog.modelHint",
    "settings.llm.catalog.modelSaving",
    "settings.llm.catalog.modelResolving",
    "settings.llm.catalog.unsupported",
    "settings.llm.catalog.addHint",
    "settings.llm.catalog.keyLabel",
    "settings.llm.catalog.keyHint",
    "settings.llm.catalog.needProvider",
    "settings.llm.catalog.needModel",
    "settings.llm.catalog.needKey",
  ];

  it("semua key ada di id dan en", () => {
    for (const key of keys) {
      expect(messages.id[key], `id:${key}`).toBeTruthy();
      expect(messages.en[key], `en:${key}`).toBeTruthy();
    }
  });

  it("label gateway memakai placeholder {source}", () => {
    expect(messages.id["settings.llm.catalog.via"]).toContain("{source}");
    expect(messages.en["settings.llm.catalog.viaHint"]).toContain("{source}");
  });
});

describe("guard struktur UI (zero-config: provider + key saja)", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const form = read("../components/llm/LlmCatalogCreateForm.tsx");
  const picker = read("../components/llm/CatalogProviderPicker.tsx");
  const combobox = read("../components/llm/ModelCombobox.tsx");
  const modelPicker = read("../components/llm/ProviderModelPicker.tsx");
  const llmSettings = read("../components/LlmProvidersSettings.tsx");
  const globalSettings = read("../components/GlobalSettingsView.tsx");
  const appShell = read("../App.tsx");

  it("form tambah provider hanya butuh dropdown provider + API key", () => {
    expect(form).toContain("<CatalogProviderPicker");
    expect(form).toContain("apiKey");
    // Model tidak dipilih di form; picker model dipakai setelah provider ada.
    expect(form).not.toContain("<ModelCombobox");
    expect(form).not.toContain("modelSummary");
    expect(form).not.toContain("formatCost");
    // Nama provider mengikuti katalog (tidak ada input nama terpisah).
    expect(form).not.toContain("nameLabel");
  });

  it("provider dipilih dari dropdown (bukan daftar panjang + kotak cari)", () => {
    expect(picker).toContain('from "@/components/ui/select"');
    expect(picker).toContain("<SelectItem");
    expect(picker).not.toContain("searchProvider");
    expect(picker).not.toContain("MAX_PROVIDER_ROWS");
  });

  it("provider hasil derivasi gateway ditandai 'via' di dropdown", () => {
    expect(picker).toContain("provider.via");
    expect(picker).toContain("settings.llm.catalog.via");
    // Form menjelaskan API key mana yang dipakai untuk provider gateway.
    expect(form).toContain("selectedProvider?.via");
    expect(form).toContain("settings.llm.catalog.viaHint");
  });

  it("harga & context limit tidak ditampilkan", () => {
    for (const source of [picker, combobox, modelPicker]) {
      expect(source).not.toContain("formatCost");
      expect(source).not.toContain("modelSummary");
      expect(source).not.toContain("formatContext");
    }
  });

  it("picker model tersedia untuk provider yang sudah tersimpan", () => {
    expect(llmSettings).toContain('from "@/components/llm/ProviderModelPicker"');
    expect(llmSettings).toContain("<ProviderModelPicker");
    expect(modelPicker).toContain("findCatalogProvider");
    expect(modelPicker).toContain("fetchLlmCatalogModels(");
    // Prefix id model ikut dikirim supaya provider gateway terpilih dengan benar.
    expect(modelPicker).toContain("model: anchorModel");
  });

  it("katalog diambil lewat backend, bukan models.dev langsung", () => {
    for (const source of [form, picker, combobox, modelPicker]) {
      expect(source).not.toContain("models.dev/api.json");
      expect(source).not.toContain("https://models.dev");
    }
  });

  it("GlobalSettingsView tetap lazy dan shell tidak mengimpor modul katalog", () => {
    expect(globalSettings).toContain('import("@/components/LlmProvidersSettings")');
    expect(appShell).not.toContain("@/components/llm/");
    expect(appShell).not.toContain("lib/llm-catalog");
  });
});
