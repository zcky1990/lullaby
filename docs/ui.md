# UI shell

Shell meniru VS Code: title bar tipis di atas (judul = nama project, tombol Chat & Focus Mode),
activity bar kiri, panel konteks, area tab utama, chat kanan, terminal bawah, status bar.

## Title bar (36 px)

Sejarah chrome: top bar 52 px berisi branding dihapus (LOCAL-53944F), tombol Chat/Focus pindah ke
rail vertikal 36 px (LOCAL-8A470B), lalu di LOCAL-C7E1A4 pindah lagi ke **title bar** karena judul
jendela harus menampilkan **nama project**.

```
┌────────────────────────────────────────────────────────────┬───────────┐
│ ✦  <nama project>            …/personal-project/deno-app   │  [⤢] [💬] │ 36 px
└────────────────────────────────────────────────────────────┴───────────┘
```

| Bagian        | Isi                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------- |
| Kiri          | Ikon `Sparkles`, **nama project** (fallback nama aplikasi), `workspace_path` yang diringkas |
| Kanan         | Tombol **Focus Mode** (maximize/minimize) dan **Chat** (message-square)                     |
| Seluruh bar   | `-webkit-app-region: drag` — satu-satunya drag handle window desktop                        |

- Komponen: `web/src/components/TitleBar.tsx`; CSS: `web/src/titlebar.css` (diimpor `main.tsx`
  setelah `index.css` + `focus-layout.css`).
- **Judul = nama project.** Teks di bar, `document.title`, dan judul window native memakai helper
  yang sama (`web/src/lib/window-title.ts` → `titleText`, `documentTitle`, `compactPath`), jadi
  tidak mungkin berbeda. `document.title` = `<nama project> - Lullaby` (atau `Lullaby` bila belum
  ada project); binding desktop `setWindowTitle` (`src/desktop/window.ts`) dipakai bila runtime
  menyediakannya, kalau tidak `syncWindowTitle` mengembalikan `false` tanpa mengganggu render.
- Bar di-`fixed` di atas shell (`z-index: 40`) dan ruangnya dikompensasi CSS
  (`.flex.h-full.flex-col:has(.app-titlebar) { padding-top: var(--titlebar-h) }`). Ini membuat
  posisi render di `App.tsx` **tidak lagi penting** — benar untuk `<WindowToolbar/>` di posisi top
  bar lama **dan** `<RightRail/>` sebagai flex sibling (hasil `deno task ui:right-rail --write`).
  Alasannya: `App.tsx` 70,8 KB tidak bisa ditulis ulang utuh lewat tool chat (batas baca
  ±50.000 karakter).
- Ukuran: bar **36 px**, tombol **28 px** (`size-7`), ikon **16 px** (`[&_svg]:size-4`); tiap tombol
  punya `aria-label`, `aria-pressed`, dan tooltip (termasuk hint `Cmd/Ctrl+Shift+D` untuk Focus
  Mode). Tombol **Chat** adalah toggle, jadi berfungsi juga sebagai penutup panel (ChatSidebar tidak
  punya tombol close internal).
- `useLayoutMode()` dan listener `rnd:chat-open-request` hidup di komponen ini; keduanya wajib tetap
  ter-mount karena bar selalu dirender (masuk focus mode harus auto-buka chat + fokus tab Ticket).
- Alias lama (satu arah, boleh dihapus setelah `App.tsx` diimpor langsung ke `TitleBar`):
  `WindowToolbar.tsx` → `RightRail.tsx` → `TitleBar`. Props shell (`chatOpen`, `onToggleChat`,
  `projectName`, `workspace`) sama persis.
- macOS memakai titlebar transparan (`transparentTitlebar`), jadi inset traffic light ada di title
  bar: `html[data-platform="macos"] .app-titlebar { padding-left: 78px }`. Inset lama di activity
  bar dinetralkan (`padding-top: 0`) oleh `titlebar.css`.
- Blok `.chrome-rail*` di `index.css` sudah tidak dipakai elemen mana pun (dibiarkan agar berkas tema
  tidak perlu ditulis ulang utuh); guard: `web/src/lib/chrome-rail.test.ts` memastikan tidak ada
  komponen yang kembali memakai class itu.
- Bar **tetap terlihat di focus mode** (`web/src/focus-layout.css`) karena tombol keluar focus mode
  ada di sana. Guard: `web/src/lib/title-bar.test.ts`, `web/src/lib/window-title.test.ts`.
- Perpindahan rail lama (bila masih perlu) memakai script ber-anchor: `deno task ui:right-rail`
  (dry-run) lalu `--write` (`scripts/apply-right-rail.ts`; tiap anchor harus cocok **tepat 1x**).

## Activity bar

| Menu             | Panel / perilaku                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| Workspace        | `WorkspacePanel` — daftar, buat, pilih, ganti nama (klik dua kali / ikon pensil), hapus project        |
| Explorer         | `FileTreePanel` — butuh `workspace_path`; tombol buat file/folder; file yang belum disimpan ditebalkan |
| Document         | `DocumentPanel` — Local / Docmost / Notion / Confluence                                                |
| Ticket           | `TicketPanel` — filter + create/refresh; board full-height dengan scroll per kolom                     |
| Workflows        | `WorkflowPanel` — daftar YAML, recent runs, create/refresh                                             |
| Cron             | `CronPanel` — jadwal `schedule`/`on`, toggle enable, docs wiki                                         |
| Project Settings | `SettingsPanel` — section nav (Workspace, Integrations, Activity, Backup & Restore)                    |
| Terminal         | Toggle **bottom panel** (bukan tab utama)                                                              |
| Git              | `GitPanel` — branches / refresh                                                                        |
| Global Settings  | `GlobalSettingsPanel` — section nav di aside (termasuk Backup & Restore)                               |

File dan dokumen terbuka sebagai **tab dinamis**. Menu Workspace / Ticket / Settings / Git / Global
membuka **singleton tab**.

Shortcut shell: `Cmd/Ctrl+P` (Quick Open), `Cmd/Ctrl+L` (seleksi di editor/preview → dialog
tambah ke chat), `Cmd/Ctrl+S` (simpan file), `Cmd/Ctrl+Shift+V` (preview markdown),
`Cmd/Ctrl+Shift+F` (buka panel Find), dan `Cmd/Ctrl+Shift+D` (toggle layout deep work — lihat di
bawah).

## Area utama (`TabsBar`)

Jenis tab: `workspace` | `ticket` | `workflow` | `workflow-docs` | `cron` | `cron-docs` | `settings`
| `global` | `document` | `file` | `review` | `git`.

- **File**: Monaco (lazy), dirty flag, simpan tombol / `Cmd|Ctrl+S` → `PUT .../files/content`
- **Document**: Markdown preview + Edit (lokal/Docmost); Notion/Confluence read-only
- **Review**: review perubahan `write_file` dari chat (accept/reject hunk, atau keep/revert bila
  perubahan sudah diterapkan)
- **Ticket**: Kanban board
- **Git**: Changes + History
- **Workflow**: editor YAML + DAG (React Flow) + run history/step logs
- **Cron**: daftar jadwal + toggle; **Cron Docs** / **Workflow Docs** = wiki markdown in-app

Menu Workflows membuka tab home; klik file workflow di panel membuka tab `workflow:<project>:<slug>`
(dinamis). Menu Cron membuka singleton `cron` + panel jadwal.

### Klik kanan tab (menu VS Code)

Klik kanan pada tab membuka context menu (`ContextMenu` shadcn, per tab di `TabsBar`):

| Item                 | Aksi                                                            |
| -------------------- | --------------------------------------------------------------- |
| Tutup                | tutup tab yang di-klik kanan                                    |
| Tutup tab lain       | tutup semua tab kecuali tab itu (nonaktif bila hanya satu tab)   |
| Tutup tab di kanan   | tutup semua tab setelahnya (nonaktif bila tab paling kanan)      |
| Tutup tab di kiri    | tutup semua tab sebelumnya (nonaktif bila tab paling kiri)       |
| Tutup semua tab      | tutup seluruh tab                                                |

Klik tengah (middle click) pada tab juga menutup tab tersebut. `TabsBar` tidak memegang state
tab: setiap aksi mengirim event `rnd:tab-menu` lewat `web/src/lib/tab-menu.ts`
(`requestTabMenuAction`), lalu `useEditorTabs` menanganinya (`closeOtherTabs`, `closeTabsAfter`,
`closeTabsBefore`, `closeAllTabs`) dan memindahkan tab aktif ke tetangga terdekat yang tersisa.

State tab: `web/src/hooks/useEditorTabs.ts` (termasuk aksi tutup banyak tab), dikelola dari `App.tsx`.
Urutan tab (drag & drop, `Alt+←/→`) dan split view dua pane dijelaskan di
`docs/features/tab-layout.md`.

## Layout deep work (Kanban + Chat)

Mode tampilan minimal untuk sesi fokus panjang: hanya area tab (Kanban) + chat sidebar.

- State: `web/src/lib/layout-mode.ts` (`standard` | `focus`, localStorage `rnd.layout:v1`), dibaca
  komponen lewat `web/src/hooks/useLayoutMode.ts` (`useSyncExternalStore`).
- Toggle: tombol **deep work** di title bar (ikon maximize/minimize) atau `Cmd/Ctrl+Shift+D`
  (`installLayoutShortcut`, didaftarkan di `web/src/main.tsx` sebelum React mount).
- Saat aktif: `data-layout="focus"` dipasang di `<html>`; `web/src/focus-layout.css` menyembunyikan
  activity bar, panel kiri (semua `aside` kecuali chat), `TabsBar`, dan status bar. Chat dibuka
  otomatis (`rnd:chat-open-request`) dan tab Ticket difokuskan lewat item activity bar yang sama
  dengan klik user.
- Title bar **tidak** ikut disembunyikan (rule fail-safe di `focus-layout.css`): tombol keluar
  focus mode ada di sana, jadi user tidak terkunci.
- Sifatnya presentasional: bila selector CSS tidak cocok lagi, chrome hanya tetap terlihat (shell
  tidak error). Panel Global Settings (termasuk section Layout) ikut tersembunyi saat mode aktif,
  jadi keluar lewat title bar atau shortcut.
- Default `standard`; nilai disimpan lokal per mesin (tidak ikut export/import config).
- Section pengaturan: **Global Settings → Appearance → Layout**. Tests:
  `web/src/lib/layout-mode.test.ts`, `web/src/lib/title-bar.test.ts`.

## Explorer — penanda perubahan & context menu

Explorer menandai dua jenis perubahan:

1. **Belum disimpan (dirty)** — tab editor dengan isi Monaco berbeda dari disk (`dirty-paths.ts`).
   File: `font-semibold` + dot `bg-primary`. Folder induk ikut lebih terang bila ada anak dirty.
2. **Git** — dari `gitStatus` (dimuat saat panel Explorer/Git dibuka). Modified = biru (`M`),
   untracked/baru = amber (`U`). Folder induk mewarisi warna bila berisi file berubah
   (`explorer-marks.ts`).

Klik kanan (context menu):

- **File baru** / **Folder baru** (juga di toolbar)
- **Cut** / **Copy** / **Paste** (clipboard in-app; Paste ke folder yang diklik atau root)
- **Delete** (konfirmasi; file atau folder rekursif)

API: `POST /files` create, `DELETE /files` hapus, `POST /files/move`, `POST /files/copy`.

## Chat sidebar

Tombol **Chat** di title bar membuka panel; tombol yang sama (state aktif) menutupnya. Fitur:

- Mode **Plan** / **Build** (disimpan di localStorage)
- Provider / role / variant (Low–High)
- Sesi chat (baru, load, hapus)
- Lampiran gambar/teks/path workspace
- Slash skill `/nama-skill`
- Event `rnd:auto-build` untuk automation
- Aksi **Kerjakan tiket** di dialog detail tiket
- Collapsible **Perubahan file** setelah chat selesai
- Proses berpikir model + langkah tool = panel collapsible (`docs/features/chat-thinking.md`)

### Drag & drop ke chat

Semua sumber drag memakai kontrak di `web/src/lib/chat-drag.ts`:

| Sumber                            | MIME                               | Hasil di chat                       |
| --------------------------------- | ---------------------------------- | ----------------------------------- |
| File di `FileTreePanel`           | `application/x-rnd-workspace-path` | lampiran `workspace` (path)         |
| Dokumen lokal di `DocumentPanel`  | `application/x-rnd-chat-document`  | lampiran teks berisi isi `.md`      |
| Dokumen Docmost/Notion/Confluence | `application/x-rnd-chat-document`  | lampiran teks berisi konten halaman |
| Kartu tiket (`TicketKanban`)      | `application/x-rnd-chat-ticket`    | lampiran teks berisi detail tiket   |
| File dari OS / clipboard          | `Files`                            | lampiran gambar/teks                |

- Isi dokumen/tiket diambil saat **drop** (`web/src/lib/chat-context.ts`) lalu dikirim sebagai
  lampiran `{ type: "text" }`; maksimal 6 lampiran, konteks dipotong di 180k karakter.
- `dragstart` memancarkan `rnd:chat-open-request`; listener-nya ada di `TitleBar` (title bar) dan
  meneruskannya ke toggle chat milik `App`, jadi panel chat otomatis terbuka saat item diseret.
- Node `space:` (placeholder Docmost) tidak bisa diseret.
- Kartu tiket tetap memakai dnd-kit untuk pindah kolom. Drag ke chat memakai grip kecil di pojok
  kartu yang `pointerdown`-nya di-`stopPropagation` agar sensor kanban tidak aktif, sehingga drag
  HTML5 native bisa berjalan.

### Kerjakan tiket

Dialog detail tiket punya tombol **Kerjakan tiket**:

1. dialog ditutup (dialog modal memblokir area chat),
2. `rnd:chat-open-request` membuka panel chat,
3. `rnd:auto-build` mengirim prompt `buildAutoBuildPrompt` (mode Build, sesi baru).

### Daftar file yang berubah (collapsible)

Setelah chat selesai (`status: "done"`), pesan asisten menyimpan `changes` (`FileChange[]`) dan
menampilkan collapsible **Perubahan file** — komponen `web/src/components/ChatChangesList.tsx`:

- Header collapsible (default **tertutup**): jumlah file, ringkasan “n baru, m diubah”, total
  `+added` / `−removed`. Klik header untuk membuka/menutup.
- Satu baris per path (font mono, `truncate`, `title` = path lengkap): ikon `FilePlus2` untuk file
  **baru**, `FileCode2` untuk file **diubah**, label aksi, dan angka +/−.
- **Klik baris** → `dispatchChangesApplied([path])` (`web/src/lib/review-events.ts`). `App.tsx`
  sudah menangani event itu dengan `openFile(path, true)`, sehingga file dibuka/difokuskan sebagai
  **tab editor** dan isinya di-refresh dari disk.
- Normalisasi & dedupe path: `web/src/lib/chat-changes.ts` (path sama digabung, aksi `create`
  dipertahankan, angka memakai kondisi akhir file).
- Daftar juga tampil saat sesi lama dibuka, karena `changes` per pesan disimpan di DB
  (`GET /api/projects/:id/chat/sessions/:sessionId`).
- Perubahan yang masih menunggu persetujuan (mode review **Sebelum diterapkan**) tidak masuk daftar
  ini; pakai tombol **Buka review** di chat.

## Review perubahan AI

Global Settings → Tools mengatur kapan `write_file` direview dan berapa lama antrean hunk disimpan
(`src/server/chat/settings.ts`, `app_settings`):

| `auto_approve_writes` | `chat_write_review_mode` | Perilaku                                                                                                             |
| --------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| on                    | —                        | tulis langsung ke disk, tanpa Review tab                                                                             |
| off                   | `end` (**default**)      | tulis langsung selama agent bekerja, semua perubahan dikumpulkan lalu direview saat chat selesai — **tidak memblok** |
| off                   | `before`                 | agent berhenti (`status: approval_required`) dan menunggu accept/reject per hunk sebelum menulis                     |

`chat_review_keep_hours` (1–168, default **24**) mengatur TTL run dengan hunk belum di-settle.

Mode `end` (deferred review) **tidak** memunculkan prompt izin per-tool: `write_file` dan tool
read-only dikecualikan oleh `src/server/chat/approval.ts` (`needsToolPermission`), jadi satu-satunya
interaksi adalah kartu review di akhir.

Mode `end` (deferred review):

- Selama run, setiap `write_file` langsung diterapkan ke disk dan dicatat sebagai entri review
  (`run.pendingChanges`, `applied: true`, semua hunk sudah `accepted`). Langkah chat menampilkan
  “Diterapkan: `<path>`”.
- Saat run selesai, respons `done` membawa `runId`, `pendingChanges`, dan `reviewDeferred: true`.
  Run tetap di memori selama masih ada hunk belum di-settle (TTL dari
  `chat_review_keep_hours`, default 24 jam dari `finishedAt`); run tanpa antrean review dihapus
  setelah 10 menit. Restart app menghapus state Review (lihat `docs/improvements.md` REL-1).
- Chat menampilkan kartu **Perubahan sudah diterapkan** (ringkasan file, mis.
  `2 file (1 baru, 1 diubah) · +12 · −3`) dengan tombol **Review & revert**; tab Review dibuat di
  latar belakang lewat event `rnd:chat-review` (tanpa merebut fokus tab aktif) dan bisa
  dibuka/ditutup tanpa menghentikan chat.
- Di tab Review, tombol berubah menjadi **Keep** / **Revert** (semua hunk sudah `accepted`).
  **Revert** menulis ulang file dari `before` + hunk yang di-keep, jadi bisa revert sebagian hunk.
  File baru yang seluruhnya di-revert akan dihapus.
- Revert hanya dijalankan bila isi file di disk masih sama dengan hasil tulisan AI; bila file sudah
  diubah manual setelahnya, revert dilewati dan alasannya dikirim sebagai pesan chat.
- Beberapa `write_file` ke path yang sama digabung menjadi satu entri review (diff kumulatif dari
  kondisi sebelum chat).
- Bila masih ada entri yang belum direview, respons berikutnya juga bertanda `reviewDeferred`
  sehingga tab Review tetap sinkron. Setelah semua hunk diputuskan, run dihapus dan tab Review
  ditutup.

## Workspace (nama project)

`WorkspacePanel` bisa mengganti nama project tanpa keluar dari panel:

- **Klik dua kali** baris project, atau klik ikon **pensil** (muncul saat hover).
- Input inline: `Enter` simpan, `Escape` batal, tombol ✓ / ✕.
- Nama baru dikirim lewat `PUT /api/projects/:id` (`{ name }`), daftar project langsung diperbarui.
- Nama project tampil di **title bar** (judul jendela, ikut berubah saat project dipilih atau
  diganti nama), `StatusBar`, dan panel Workspace.

## Backup & restore

Dua tempat, komponen yang sama (`web/src/components/BackupSettings.tsx`):

| Lokasi           | Section          | Cakupan                                                                                                                         |
| ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Global Settings  | Backup & Restore | Seluruh config (`app_settings`, LLM provider, role, integrasi) + database (project, tiket lokal, dokumen lokal, chat, workflow) |
| Project Settings | Backup & Restore | Integration config project + data milik project tersebut                                                                        |

Alur UI:

1. **Export** — toggle “Sertakan nilai rahasia” (default mati → nilai diganti `••••••••`), lalu
   **Unduh backup** (`web/src/lib/backup.ts` membuat blob JSON) atau **Simpan ke folder backup**
   (`?save=1` → server menulis `<data dir>/backups/<file>.json`, path ditampilkan di UI).
2. **Import** — pilih file `.json` (divalidasi `format`/`scope` di klien), mode **Merge** (upsert)
   atau **Replace** (hapus data scope lebih dulu, butuh konfirmasi), lalu **Import**.
3. Setelah import global, tombol **Muat ulang aplikasi** muncul karena state UI di memori belum
   menyesuaikan.

Catatan: import project menyalin tiket/sesi chat/workflow run dengan id baru sehingga data lama
tidak tertimpa. Import tanpa menyertakan rahasia akan menyisakan nilai `••••••••` yang perlu diisi
ulang di form integrasi.

## Terminal panel

`TerminalPanel` + `TerminalSession` (xterm.js + fit). Multi-session; tetap hidup saat panel
disembunyikan. WebSocket ke `/api/projects/:id/terminal`.

## Tema

`ThemeProvider`: light/dark/system, color preset, font app/editor, tema Monaco (auto mengikuti app).
Mermaid mengikuti tema yang sama.

Cache SVG Mermaid (`web/src/lib/mermaid-svg-cache.ts`) disimpan di `localStorage`
(`lullaby:mermaid-svg:*`) dengan key hash dari `MERMAID_CACHE_VERSION` + tema + source diagram,
jadi source tidak terbaca di key dan diagram yang sama tidak mengunduh chunk mermaid lagi. Batas:
256 KB/entri, 40 entri, 2 MB total (entri tertua dievakuasi). Bump `MERMAID_CACHE_VERSION` setiap
upgrade `mermaid` (atau ubah opsi `initialize()`); cache ikut hilang bila data aplikasi/localStorage
di-reset.

## Menu API

- Item activity bar: `{ id: "api", labelKey: "nav.api", icon: Server }` dengan
  `requiresProject` + `requiresWorkspace` (LOCAL-CE1CE6).
- `TabKind` baru: `api`; ikon tab `Server`; masuk `FRAMED_KINDS`
  (tab mengatur scroll sendiri).
- Kunci tab: `api:${projectId}:${collectionId}:${slug}` (`apiTabKey()`),
  field tambahan `EditorTab.apiCollectionId` + `EditorTab.apiSlug`.
- Panel kiri: `ApiPanel` (tree collection → folder → request) di-*lazy* dari
  `App.tsx`; semua dialognya juga `lazy()`.
- Tab kanan: `ApiRequestTab` (method + URL + environment + Send, sub-tab
  Params/Headers/Body/Auth/Docs, response viewer Pretty/Raw/Headers/Preview).
- i18n: `nav.api` + prefix `api.*` tersedia di kamus `id` dan `en`.
  Detail: `docs/features/api-client.md`.
