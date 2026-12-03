# LLM zero-config: katalog provider/model (OpenRouter + models.dev)

Menambah provider LLM dibuat sesederhana OpenCode: **pilih sumber katalog → pilih provider → tempel
API key → Simpan**. Daftar provider dan model diambil dari endpoint katalog publik, bukan
di-hardcode di aplikasi.

**Sumber katalog bisa dipilih**, dan pilihan itu diingat:

| Sumber (id) | Endpoint | Bentuk katalog | Kapan dipakai |
| --- | --- | --- | --- |
| **OpenRouter** (`openrouter`) — **default/utama** | `https://openrouter.ai/api/v1/models` | **satu provider per vendor**, diturunkan dari prefix id model (`anthropic/…` → Anthropic, `openai/…` → OpenAI, `google/…` → Google, `deepseek/…`, `qwen/…`, `x-ai/…` → xAI, …) | Anda ingin banyak pilihan vendor tapi cukup **satu** API key: semua model tetap dipanggil lewat gateway OpenAI-compatible `https://openrouter.ai/api/v1` |
| **models.dev** (`modelsdev`) | `https://models.dev/api.json` | ± 90 provider (Anthropic, OpenAI, Groq, DeepSeek, Ollama, …) masing-masing dengan model + base URL sendiri | Anda punya API key per vendor dan ingin memanggil vendor langsung (tanpa gateway) |

## Katalog OpenRouter: provider diturunkan dari id model

Endpoint OpenRouter **tidak** punya daftar provider sendiri; yang ada adalah daftar model dengan id
berformat `vendor/model`. Karena itu `src/llm/openrouter.ts` mengelompokkan model berdasarkan prefix
tersebut:

| Payload OpenRouter | Provider di UI | `baseUrl` tersimpan | `env` |
| --- | --- | --- | --- |
| `anthropic/claude-sonnet-4.5`, `anthropic/claude-haiku-4.5` | **Anthropic** (2 model) | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |
| `openai/gpt-5` | **OpenAI** (1 model) | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |
| `google/gemini-2.5-pro` | **Google** (1 model) | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |
| id tanpa `/` | **Other** | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |

Detail penting:

- **Id model disimpan penuh** (`anthropic/claude-sonnet-4.5`) karena itu yang diterima gateway;
  prefix hanya dipakai untuk memecah daftar provider dan untuk mencocokkan kembali provider
  tersimpan (lihat bagian pemetaan di bawah).
- Nama tampilan model dibersihkan dari prefix vendor (`Anthropic: Claude Sonnet 4.5` →
  `Claude Sonnet 4.5`).
- Semua provider hasil derivasi memakai dialek `openai` (OpenAI-compatible) dan menandai diri
  dengan `via: "OpenRouter"`, sehingga UI menulis **`Anthropic · via OpenRouter`** dan hint key
  berbunyi “model ini dipanggil lewat OpenRouter — tempel API key OpenRouter”. Tanpa penanda itu
  user bisa mengira harus menempel API key Anthropic.
- Urutan provider: **model terbanyak dulu**, lalu nama (vendor populer muncul di atas); dropdown
  Radix tetap punya typeahead.
- Model non-chat (embedding) dibuang, id ganda dibuang, entri tanpa id dilewati.

Model **tidak** dipilih saat menambah provider. Provider baru memakai `provider.defaultModel`
(OpenRouter: pola populer yang mendukung tool calling, mis. `anthropic/claude-sonnet-4.5`; models.dev:
model pertama pada urutan katalog), lalu model bisa diganti kapan saja dari daftar model katalog
provider tersebut di daftar provider. Harga, context limit, dan badge kapabilitas **tidak
ditampilkan** — form tetap satu layar.

## Alur di UI

Global Settings → **LLM Providers** → tombol **Provider** membuka form dua tab:

| Tab | Isi |
| --- | --- |
| **Katalog** | Dropdown **Sumber katalog** (OpenRouter · utama / models.dev) → dropdown **Provider** (`Anthropic · via OpenRouter`, `OpenAI · via OpenRouter`, … atau daftar vendor models.dev) → isi **API Key** → **Simpan** / **Test Connection** |
| **Custom** | Form lama (`LlmProviderForm`): `provider`, `model`, `baseUrl`, `apiKey` diisi manual |

Kalau suatu sumber hanya mengembalikan satu provider (mis. seed offline models.dev yang kecil), form
memilihnya otomatis. Provider yang wire format-nya belum didukung (Google/Bedrock/Vertex/Azure/Cohere
di models.dev) tampil disabled + “belum didukung”.

Setelah provider tersimpan, buka baris provider di daftar → bagian **Model** (`ProviderModelPicker`)
menampilkan daftar model katalog provider tersebut (searchable, hanya nama + id). Memilih model
langsung menyimpan; API key tidak ikut dikirim sehingga nilai lama tetap dipakai.

Baris status katalog menampilkan **label sumber** (`OpenRouter` / `models.dev`), asal data
(`network` / `snapshot` / `seed`), waktu ambil terakhir, badge **Offline** bila katalog berasal dari
snapshot/seed, dan tombol **Muat ulang katalog**.

### Cara provider tersimpan dipetakan ke katalog

`llm_providers` tidak menyimpan id katalog (tidak ada kolom baru). Pemetaan dilakukan saat runtime
oleh `findProviderAcrossSources` (web) dengan urutan:

1. sumber yang dipilih user, lalu sumber lain (`LLM-08`);
2. di dalam satu sumber, cocokkan **prefix id model** tersimpan dengan id provider katalog
   (`anthropic/claude-sonnet-4.5` → provider `anthropic`, dengan `base_url` harus sama). Ini yang
   membuat provider gateway OpenRouter terpilih benar walaupun **semua** provider di sumber itu
   berbagi `https://openrouter.ai/api/v1`;
3. bila prefix tidak ada, cocokkan `base_url` + nama (membedakan beberapa provider di gateway yang
   sama);
4. bila hanya **satu** provider yang memakai `base_url` itu (snapshot lama: satu provider gateway),
   pakai provider tersebut;
5. bila tidak ada, cocokkan nama provider (case-insensitive);
6. tidak ada di sumber mana pun → provider dianggap custom, picker model tidak ditampilkan dan
   form manual tetap tersedia.

Provider yang disimpan versi lama (`name: "OpenRouter"`, `model: "anthropic/…"`) tetap dikenali
lewat langkah 2.

Yang disimpan setelah **Simpan** hanya field yang sudah ada di tabel `llm_providers`:
`name`, `provider` (dialek), `model`, `base_url`, `api_key` (terenkripsi), `mode`. Metadata katalog
(daftar env, context limit, harga) dipakai saat memilih, **tidak** dipersist.

## Arsitektur

```
web (Settings → LLM)  ──GET /api/llm/catalog/sources──▶  src/server/routes/llm-catalog.ts
                      ──POST /api/llm/catalog/source──▶            │
                      ──GET /api/llm/catalog?source=…──▶           ▼
                      ──GET /api/llm/catalog/:id?source=…──▶  src/llm/catalog.ts (registry sumber)
                                                                    │
                                                     src/llm/models-dev.ts (loader generik)
                                              memori (TTL 24 jam) → snapshot → jaringan → seed
                                                                    │
                     app_settings.llm_catalog_snapshot_openrouter_v2 | llm_catalog_snapshot
```

- Browser **tidak pernah** memanggil endpoint katalog langsung (CORS + butuh cache dan snapshot).
- `src/llm/catalog.ts` hanya mendaftarkan **perbedaan antar sumber** (URL, normalizer, kunci
  snapshot) + menyimpan pilihan user (`app_settings.llm_catalog_source`).
- `src/llm/models-dev.ts` adalah satu-satunya mesin cache/offline (`loadCatalog`): normalizer
  disuntik per sumber, cache memori di-key per sumber, snapshot disimpan per kunci.
- `src/llm/openrouter.ts` memetakan payload OpenRouter → **satu provider per vendor** (prefix id
  model), semuanya lewat gateway + dialek `openai`.
- Index katalog juga di-cache per sesi UI dan **per sumber** (`getCatalogIndex({ source })`), jadi
  form tambah provider dan picker model berbagi request yang sama.
- Route didaftarkan dari `main.ts` **sebelum** router inti, pola yang sama dengan `/api/backup/*`
  dan `/preview/*`, sehingga `src/server/router.ts` tidak berubah.

## Endpoint katalog

| Method | Path | Keterangan |
| --- | --- | --- |
| `GET` | `/api/llm/catalog/sources` | `{ selected, default, sources[] }` — daftar sumber + pilihan tersimpan |
| `POST` | `/api/llm/catalog/source` | `{ source }` → simpan pilihan (`app_settings.llm_catalog_source`) |
| `GET` | `/api/llm/catalog[?source=&refresh=1]` | Index provider (tanpa model) + meta |
| `GET` | `/api/llm/catalog/:providerId[?source=]` | Provider + daftar model-nya |

`source` yang tidak dikirim memakai pilihan tersimpan (default `openrouter`). Nilai yang tidak
dikenal dinormalisasi ke default, dan label `models.dev` / `models-dev` diterima sebagai alias.
`:providerId` untuk sumber OpenRouter berisi **slug vendor** (`anthropic`, `openai`, …), sedangkan
untuk models.dev berisi id provider models.dev.

## Dialek wire (penting)

`llm_providers.provider` menyimpan **dialek** yang dipakai `src/server/chat/llm.ts`, bukan id
katalog:

| Sumber | `provider` tersimpan | Bisa dipilih |
| --- | --- | --- |
| OpenRouter (semua vendor) | `openai` (base URL `https://openrouter.ai/api/v1`, model berprefix) | ya |
| models.dev `@ai-sdk/anthropic` | `anthropic` | ya |
| models.dev `@ai-sdk/openai-compatible`, `@ai-sdk/openai`, `@ai-sdk/xai`, … | `openai` (butuh `baseUrl`) | ya |
| models.dev `@ai-sdk/google*`, `@ai-sdk/amazon-bedrock`, `@ai-sdk/azure`, `@ai-sdk/cohere`, `@ai-sdk/vertex` | — | **tidak** (ditandai “belum didukung”) |

Provider tanpa `baseUrl` (tidak ada `api` di katalog dan tidak ada default untuk id itu) juga
ditandai belum didukung, karena request pasti gagal tanpa endpoint.

Konsekuensinya keempat pemakai resolusi provider (chat, generate-ticket, Doc Studio, workflow)
tidak berubah sama sekali.

## Cache & offline

| Urutan | Kondisi | `source` |
| --- | --- | --- |
| 1 | Cache memori sumber tsb < 24 jam | hasil sebelumnya (`network`/`snapshot`) |
| 2 | Snapshot sumber tsb < 24 jam | `snapshot`, `stale: false` |
| 3 | Fetch endpoint sumber sukses | `network` |
| 4 | Fetch gagal, snapshot ada (walau tua) | `snapshot`, `stale: true` |
| 5 | Fetch gagal, tanpa snapshot | `seed` (models.dev: daftar bawaan; OpenRouter: kosong), `stale: true` |

- `?refresh=1` memaksa langkah 3 (tombol **Muat ulang**).
- Batas: timeout 10 s, ukuran payload 8 MB (`readCappedText` — stream dibatalkan bila lewat).
- Cache memori hanya menyimpan hasil jaringan/snapshot segar, jadi katalog pulih sendiri setelah
  offline (tidak “terkunci” pada seed selama 24 jam).
- Normalizer defensif: model/provider tanpa id dibuang, duplikat dibuang, model non-chat OpenRouter
  (embedding) dibuang, field hilang jadi `null`/`false`, payload kosong dianggap gagal (bukan
  katalog kosong).
- **Seed OpenRouter sengaja kosong**: daftar modelnya berubah tiap hari, jadi snapshot statis bawaan
  cepat menyesatkan. Bila offline tanpa snapshot, UI menampilkan pesan “sumber ini tidak
  mengembalikan model — muat ulang atau pilih sumber lain”, dan user bisa pindah ke models.dev
  (yang punya seed bundled ± 9 provider).
- Snapshot OpenRouter memakai key **`llm_catalog_snapshot_openrouter_v2`**. Key `_v2` membuat
  snapshot bentuk lama (satu provider `openrouter`) otomatis diabaikan, jadi setelah upgrade daftar
  provider langsung dipecah per vendor tanpa logika migrasi khusus.
- `defaultModel` dihitung saat normalisasi dan ikut tersimpan di snapshot. Snapshot lama tanpa field
  itu diisi ulang dari `models` saat dibaca; bila tetap kosong, form mengambil daftar model sekali
  sebagai cadangan.
- Snapshot models.dev tetap memakai key lama (`llm_catalog_snapshot`) supaya mesin yang sudah punya
  snapshot tidak kehilangan cache-nya.

## Batasan v1

- **API key tetap ditempel** ke form dan disimpan terenkripsi (`enc:v1:`) di DB. Katalog menyebut
  nama env (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, …) hanya sebagai placeholder input — aplikasi
  tidak membaca nilai env dan tidak membuat provider otomatis dari env.
- Harga tidak diambil dari OpenRouter (`pricing.*` berupa string per-token) dan tidak ditampilkan;
  context limit tetap disimpan untuk diagnostik tapi tidak tampil di UI.
- Nama provider mengikuti katalog (tidak ada input nama terpisah); rename tetap bisa lewat form
  provider (tombol edit di baris provider). Karena semua vendor OpenRouter bernama vendor-nya
  sendiri, menambah provider yang sama dari **dua** sumber bisa menghasilkan dua baris bernama sama
  (beda `baseUrl`) — rename kalau ingin dibedakan.
- Provider non-OpenAI dialect (Google/Bedrock/Vertex/Azure/Cohere) ditandai belum didukung, belum
  bisa dipakai.

## Kode terkait

| File | Peran |
| --- | --- |
| `src/llm/models-dev.ts` | loader generik: fetch + validasi payload + cache + snapshot + fallback seed |
| `src/llm/models-dev.seed.ts` | seed offline models.dev |
| `src/llm/openrouter.ts` | normalizer payload OpenRouter → satu provider **per vendor** (prefix `vendor/model`) |
| `src/llm/catalog.ts` | registry sumber (`openrouter` default, `modelsdev`) + preferensi user |
| `src/server/routes/llm-catalog.ts` | empat endpoint katalog (sources/source/index/detail) |
| `web/src/lib/llm-catalog.ts` | tipe + helper murni (`vendorPrefix`, `findCatalogProvider`) + `getCatalogIndex` per sumber |
| `web/src/components/llm/LlmCatalogCreateForm.tsx` | form 2 tab (katalog: sumber + provider + key / custom) |
| `web/src/components/llm/CatalogProviderPicker.tsx` | dropdown sumber katalog + dropdown provider (`· via OpenRouter`) |
| `web/src/components/llm/ProviderModelPicker.tsx` | daftar model katalog untuk provider tersimpan |
| `web/src/components/llm/ModelCombobox.tsx` | daftar model searchable (nama + id) |
| `test/llm-catalog.test.ts` · `test/llm-catalog-sources.test.ts` | test loader models.dev + sumber katalog/OpenRouter (termasuk derivasi vendor) |
| `web/src/lib/llm-catalog.test.ts` · `web/src/lib/llm-catalog-sources.test.ts` | test + guard UI |
