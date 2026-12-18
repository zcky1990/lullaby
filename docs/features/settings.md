# Settings

## Project Settings

Aside + tab. Section collapsible di `SettingsView`:

| Section      | Isi                                                                                                            |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| Workspace    | `workspace_path`, `document_path` (+ native folder picker); **Clone repository** ke path workspace (HTTPS/SSH) |
| Integrations | Document (Docmost/Notion/Confluence), Ticket (Jira), Code (GitHub)                                             |
| Aturan & memori | **Project rules** (auto-load `AGENTS.md` / `CLAUDE.md` / `.lullaby/rules*.md` ke system prompt) + **project memory** (lihat/tambah/hapus) — [chat-agent.md](chat-agent.md#aturan-repo--memori-project-next-2-local-78b1cf) |
| Backup       | Backup & restore project                                                                                        |

Section **Activity** sudah dihapus dari Project Settings: `SettingsView` tidak lagi merender
`ActivityFeed` dan daftar section tinggal Workspace / Integrations / Aturan & memori (NEXT-2) /
Backup. Feed event global tetap ada lewat SSE (`GET /api/events`).

## Global Settings

Section nav di aside (`GlobalSettingsPanel`):

| Section             | Isi                                                                              |
| ------------------- | -------------------------------------------------------------------------------- |
| Appearance & Editor | Tema, font aplikasi/chat, ukuran font chat, ikon (ukuran, ketebalan, **gaya**), Monaco theme |
| LLM Providers       | CRUD provider global + tambah dari **katalog** (sumber bisa dipilih: OpenRouter utama / models.dev) — [llm-catalog.md](llm-catalog.md) |
| Roles               | Persona + optional provider                                                      |
| Prompts             | Override system prompt Build, Plan, dan generate-ticket                          |
| MCP                 | Server stdio/http; default progressive (`list_mcp_tools`/`call_mcp_tool`); inject penuh opsional |
| Skills              | Enable global + toggle per skill                                                 |
| Tools               | Auto-approve writes + enable/disable chat tools — [chat-agent.md](chat-agent.md) |
| Automation          | Auto-build To Do → In Progress — [automation.md](../automation.md)               |
| Notifications       | Daftar channel webhook; dipakai step `action: notification` — [notifications.md](notifications.md) |
| Terminal            | Default shell (`zsh` / `bash`) untuk session baru                                |
| Keybindings         | Registry pintasan global: ubah, reset, lepas (unbind), peringatan konflik — [command-palette.md](command-palette.md) |
| About               | Info aplikasi                                                                    |

## LLM Providers (zero-config)

Tombol **Provider** membuka form dua tab:

| Tab | Isi |
| --- | --- |
| **Katalog** | Dropdown **Sumber katalog** (OpenRouter · utama / models.dev) → dropdown **Provider** → tempel API key → Simpan / Test Connection |
| **Custom** | Form lama: `provider`, `model`, `baseUrl`, `apiKey` manual |

- Sumber **OpenRouter** (`https://openrouter.ai/api/v1/models`) memetakan seluruh katalognya menjadi
  **satu** provider gateway (ratusan model `vendor/model`, satu API key), jadi form memilih
  provider-nya otomatis. Sumber **models.dev** menyediakan banyak provider dengan API key masing-masing.
- Pilihan sumber disimpan (`app_settings.llm_catalog_source`) sehingga bertahan setelah app ditutup.
- Menambah provider **tidak** memilih model: provider baru memakai `defaultModel` dari katalog
  (models.dev: model pertama; OpenRouter: model populer yang mendukung tool calling).
- Setelah provider tersimpan, bagian **Model** di baris provider menampilkan daftar model katalog
  provider tersebut (searchable, hanya nama + id) dan menyimpan pilihan tanpa mengirim API key.
  Pencocokan ke katalog memakai `base_url`/nama dan mencoba sumber pilihan lebih dulu
  (`findProviderAcrossSources`).
- Harga, context limit, dan badge kapabilitas **tidak ditampilkan** di UI.
- Daftar provider/model diambil backend (browser tidak memanggil endpoint katalog langsung) dengan
  cache 24 jam **per sumber** + snapshot di `app_settings.llm_catalog_snapshot[_openrouter]`
  (fallback seed bawaan untuk models.dev; OpenRouter sengaja kosong karena daftarnya cepat berubah).
- Provider dengan wire format yang belum didukung (Google/Bedrock/Vertex/Azure/Cohere) ditandai
  **Belum didukung** dan tidak bisa dipilih.
- API key tetap ditempel user dan disimpan terenkripsi; v1 tidak membaca key dari env.
- Detail alur, endpoint katalog, pemetaan provider tersimpan → katalog, urutan cache, dan batasan:
  [llm-catalog.md](llm-catalog.md).

## Prompts (override)

`GET`/`PUT /api/settings/prompts` menyimpan tiga prompt di `app_settings`:

| Field (payload) | Key `app_settings` | Dipakai untuk                                              |
| --------------- | ------------------ | ---------------------------------------------------------- |
| `systemPrompt`  | `system_prompt`    | System prompt chat mode **Build**                           |
| `planPrompt`    | `plan_prompt`      | System prompt chat mode **Plan**                             |
| `ticketPrompt`  | `ticket_prompt`    | System prompt **Generate ticket** dari dokumen (tab Document) |

- Nilai kosong / tidak tersimpan → fallback ke default di `src/server/prompts.ts`
  (`DEFAULT_SYSTEM_PROMPT`, `DEFAULT_PLAN_PROMPT`, `DEFAULT_TICKET_PROMPT`).
- `GET` mengembalikan nilai efektif + `default*Prompt` + flag `customized.*`.
- `PUT` tanpa field `ticketPrompt` (payload lama) **tidak** menimpa `ticket_prompt` yang tersimpan;
  field itu divalidasi lewat `PromptsSettingsPatchInput`
  (`src/config/schema_prompts_patch.ts`) karena `PromptsSettingsInput` di `schema.ts` sengaja
  dibiarkan backward-compatible.
- Persona role (jika aktif) tetap di-prepend ke prompt chat; prompt generate-ticket tidak memakai role.

## MCP: dari mana konfigurasi dibaca

Server MCP **hanya** dibaca dari database aplikasi — `app_settings.mcp_servers` di
`{appDataDir}/data.db` (lihat [data-model.md](../data-model.md)). Tidak ada loader file: entri
seperti

```json
"figcraft": { "command": "figcraft-cli", "args": ["mcp"] }
```

yang ditulis ke `mcp.json`, `~/Library/Application Support/Lullaby/config.json`, atau
`~/.cursor/mcp.json` **tidak akan terbaca**.

Dengan master switch on, chat memakai **progressive disclosure**: agent melihat nama server
MCP, lalu memanggil `list_mcp_tools` / `call_mcp_tool` hanya jika perlu (tanpa spawn di
setiap chat). Toggle **Inject all tools into chat** (`mcp_inject_chat`) mengekspos semua
tool sebagai `mcp_*` di awal run.

Cara mendaftarkannya: **Global Settings → MCP → Edit JSON** (wajib dibungkus `mcpServers`) atau
tombol **Tambah server**:

```json
{
  "mcpServers": {
    "figcraft": { "command": "figcraft-cli", "args": ["mcp"] }
  }
}
```

Catatan untuk transport `stdio`:

- `command` di-resolve seperti LSP: `PATH` proses, `/opt/homebrew/bin`, `/usr/local/bin`,
  `~/.local/bin`, `~/.cargo/bin`, `~/go/bin`, lalu fallback login shell (`command -v`). Bila tetap
  tidak ketemu, isi path absolut di kolom Command — app yang dibuka dari Finder/Dock mewarisi `PATH`
  minimal.
- Env child = env proses + override dari kolom Env, dengan **PATH diperkaya**: direktori
  binary yang di-resolve, direktori `node` (jika ketemu), plus `~/.local/bin` /
  Homebrew / asdf shims. Tanpa ini, `npx` bisa start lalu gagal `node: No such file or
  directory` (exit 127) saat app dibuka dari Dock.
- Handshake `initialize` timeout **60s** (cold `npx -y` sering >15s). `tools/list` / call tetap
  15s / 60s. `stderr` ikut dibaca; proses mati sebelum handshake →
  `proses berhenti sebelum handshake MCP (exit N) — <stderr>`.
- Setelah mengubah konfigurasi, klik **Tools** pada kartu server untuk refresh — `tools/list`
  di-cache 60 detik.

Contoh **Playwright MCP** (bukan config Cursor `mcp.json` — harus di Global Settings → MCP):

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["-y", "@playwright/mcp@latest"]
    }
  }
}
```

Lebih cepat / stabil (hindari cold `npx`): pakai **Node sistem langsung** + `cli.js` paket:

```json
{
  "mcpServers": {
    "playwright": {
      "command": "/Users/YOU/.local/bin/node",
      "args": ["/Users/YOU/node_modules/@playwright/mcp/cli.js"]
    }
  }
}
```

(`which node` dan path `cli.js` dari `npm ls -g @playwright/mcp` / `~/.npm/_npx/...` / `~/node_modules`.)

App Deno **bisa** memanggil Node sistem: `command` di-resolve ke path absolut, PATH child
diperkaya, dan bila config masih `npx -y @playwright/mcp…` tetapi paket sudah terpasang, spawn
otomatis ditulis ulang menjadi `node <cli.js>`. Tombol Tools di UI menunggu sampai 120s.

Prasyarat: Node di PATH (atau path absolut), browser Playwright (`npx playwright install`). Paket
yang benar adalah `@playwright/mcp`, bukan `playwright` saja. Tanpa `-y`, `npx` bisa hang di prompt.

## Preferensi UI

Preferensi tampilan (tema, font aplikasi/editor/chat, ukuran, ikon) disimpan ke backend di
`app_settings.ui_preferences` melalui `GET/PUT /api/settings/ui`, dengan `localStorage` sebagai
cache awal. Ini penting karena origin webview desktop memakai port loopback yang bisa berubah tiap
launch.

Ikon punya tiga preferensi terpisah — `iconSize` (`sm`/`md`/`lg`), `iconWeight`
(`light`/`regular`/`bold`), dan `iconStyle` (`outline`/`rounded`/`toon`/`pixel`/`neon`). `iconStyle`
divalidasi `UiPreferencesInput` (strict) dan diterapkan CSS lewat `data-icon-style` di `<html>`;
detail mekanisme + cara menambah gaya: [icon-style.md](icon-style.md).

Preferensi lain masih disimpan di `localStorage` browser/webview, misalnya:

- Project aktif
- Lebar panel
- Mode chat / role terpilih
- Font + ukuran font chat (`rnd.chatFont:v1`, `rnd.chatFontSize:v1`)
- Tinggi terminal

### Focus Mode (layout deep work)

`rnd.layout:v1` (`standard` | `focus`) disimpan lokal per mesin, bukan bagian dari
`app_settings`. Selama ini tombolnya ada di top bar; sekarang **Focus Mode dinyalakan/dimatikan dari
rail kanan 36 px** (`WindowToolbar` → ikon maximize/minimize) atau shortcut `Cmd/Ctrl+Shift+D`.

Rail kanan sengaja **tidak** disembunyikan di focus mode (`web/src/focus-layout.css`), karena tombol
keluar focus mode ada di sana — jadi panel Global Settings yang tersembunyi (termasuk section
Layout) tidak membuat user terkunci. Detail: [../ui.md](../ui.md) → Layout deep work.
