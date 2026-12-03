import type { MessageDict } from "../../types";

/**
 * LLM zero-config: katalog provider/model (LLM-00, LLM-09).
 *
 * Sumber katalog bisa dipilih: **OpenRouter** (`openrouter.ai/api/v1/models`,
 * utama — daftar provider diturunkan dari prefix id model `vendor/model`, satu
 * API key gateway) atau **models.dev** (banyak provider dengan API key
 * masing-masing).
 *
 * Alur yang didukung: tambah provider = **pilih sumber + provider + tempel API
 * key** (model awal dari `defaultModel`), lalu model diganti dari katalog setelah
 * provider tersimpan. Harga/context limit tidak ditampilkan.
 */
export const settingsLlmCatalog: MessageDict = {
  "settings.llm.catalog.tab": "Katalog",
  "settings.llm.catalog.tabCustom": "Custom",
  "settings.llm.catalog.refresh": "Muat ulang katalog",
  "settings.llm.catalog.loading": "Memuat katalog…",
  "settings.llm.catalog.status": "{source} · {origin} · {date}",
  "settings.llm.catalog.stale": "Offline",
  "settings.llm.catalog.staleHint":
    "Endpoint katalog tidak bisa dihubungi — memakai snapshot terakhir atau daftar bawaan.",
  "settings.llm.catalog.error": "Gagal memuat katalog model.",
  "settings.llm.catalog.sourceLabel": "Sumber katalog",
  "settings.llm.catalog.sourceMain": "utama",
  "settings.llm.catalog.sourceHint":
    "OpenRouter menurunkan daftar vendor dari id modelnya (satu API key untuk semua). models.dev memanggil tiap vendor langsung dengan API key masing-masing.",
  "settings.llm.catalog.emptySource":
    "Sumber katalog ini tidak mengembalikan model — muat ulang atau pilih sumber lain.",
  "settings.llm.catalog.providerLabel": "Provider",
  "settings.llm.catalog.pickProvider": "Pilih provider…",
  "settings.llm.catalog.notSupported": "belum didukung",
  "settings.llm.catalog.via": "via {source}",
  "settings.llm.catalog.viaHint":
    "Model ini dipanggil lewat {source} — tempel API key {source}.",
  "settings.llm.catalog.searchModel": "Cari model…",
  "settings.llm.catalog.modelEmpty": "Tidak ada model yang cocok.",
  "settings.llm.catalog.modelList": "Daftar model",
  "settings.llm.catalog.showing": "Menampilkan {shown} dari {total} — persempit pencarian.",
  "settings.llm.catalog.modelLabel": "Model",
  "settings.llm.catalog.modelHint": "Daftar model mengikuti katalog provider.",
  "settings.llm.catalog.modelSource": "Sumber: {source}.",
  "settings.llm.catalog.modelSaving": "Menyimpan model…",
  "settings.llm.catalog.modelResolving": "Mengambil model pertama untuk provider ini…",
  "settings.llm.catalog.unsupported": "Format API provider ini belum didukung.",
  "settings.llm.catalog.addHint":
    "Model pertama dari katalog dipakai otomatis — bisa diganti dari daftar provider setelah tersimpan.",
  "settings.llm.catalog.keyLabel": "API Key",
  "settings.llm.catalog.keyPlaceholder": "tempel API key",
  "settings.llm.catalog.keyHint":
    "Key disimpan terenkripsi di mesin ini dan hanya dikirim ke provider yang Anda pilih.",
  "settings.llm.catalog.needProvider": "Pilih provider dulu.",
  "settings.llm.catalog.needModel":
    "Provider ini belum punya model di katalog — pakai tab Custom.",
  "settings.llm.catalog.needKey": "Tempel API key dulu.",
};
