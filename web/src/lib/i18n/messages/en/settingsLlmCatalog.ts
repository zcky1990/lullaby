import type { MessageDict } from "../../types";

/**
 * LLM zero-config: katalog provider/model (LLM-00).
 *
 * Sumber katalog bisa dipilih: **OpenRouter** (`openrouter.ai/api/v1/models`,
 * utama — satu API key untuk ratusan model) atau **models.dev** (banyak provider
 * dengan API key masing-masing).
 *
 * Alur yang didukung: tambah provider = **pilih sumber + provider + tempel API
 * key** (model awal dari `defaultModel`), lalu model diganti dari katalog setelah
 * provider tersimpan. Harga/context limit tidak ditampilkan.
 */
export const settingsLlmCatalog: MessageDict = {
  "settings.llm.catalog.tab": "Catalog",
  "settings.llm.catalog.tabCustom": "Custom",
  "settings.llm.catalog.refresh": "Reload catalog",
  "settings.llm.catalog.loading": "Loading catalog…",
  "settings.llm.catalog.status": "{source} · {origin} · {date}",
  "settings.llm.catalog.stale": "Offline",
  "settings.llm.catalog.staleHint":
    "Could not reach the catalog endpoint — showing the last saved snapshot or a bundled list.",
  "settings.llm.catalog.error": "Failed to load the model catalog.",
  "settings.llm.catalog.sourceLabel": "Catalog source",
  "settings.llm.catalog.sourceMain": "main",
  "settings.llm.catalog.sourceHint":
    "OpenRouter: one API key for hundreds of models from many vendors. models.dev: many providers, each with its own API key.",
  "settings.llm.catalog.emptySource":
    "This catalog source returned no models — reload, or switch to another source.",
  "settings.llm.catalog.providerLabel": "Provider",
  "settings.llm.catalog.pickProvider": "Pick a provider…",
  "settings.llm.catalog.notSupported": "not supported yet",
  "settings.llm.catalog.searchModel": "Search model…",
  "settings.llm.catalog.modelEmpty": "No model matches that search.",
  "settings.llm.catalog.modelList": "Model list",
  "settings.llm.catalog.showing": "Showing {shown} of {total} — refine your search.",
  "settings.llm.catalog.modelLabel": "Model",
  "settings.llm.catalog.modelHint": "Model list follows the provider catalog.",
  "settings.llm.catalog.modelSource": "Source: {source}.",
  "settings.llm.catalog.modelSaving": "Saving model…",
  "settings.llm.catalog.modelResolving": "Reading the first model for that provider…",
  "settings.llm.catalog.unsupported": "This provider's API format is not supported yet.",
  "settings.llm.catalog.addHint":
    "The first model from the catalog is used automatically — you can change it from the provider list afterwards.",
  "settings.llm.catalog.keyLabel": "API Key",
  "settings.llm.catalog.keyPlaceholder": "paste API key",
  "settings.llm.catalog.keyHint":
    "The key is stored encrypted on this machine and only sent to the provider you pick.",
  "settings.llm.catalog.needProvider": "Pick a provider first.",
  "settings.llm.catalog.needModel":
    "This provider has no model in the catalog — use the Custom tab.",
  "settings.llm.catalog.needKey": "Paste the API key first.",
};
