# Dokumentasi Lullaby

Dokumentasi produk dan teknis untuk aplikasi desktop **Lullaby** (`lullaby`).

**Let Developers Dream, We'll Handle the Work.**

Sumber kebenaran perilaku terkini untuk kontributor: [`AGENTS.md`](../AGENTS.md). Dokumen di folder
ini menjelaskan **apa yang dilakukan aplikasi**, cara menjalankannya, dan peta fitur/API untuk
pengguna maupun developer.

## Daftar isi

| Dokumen                                                                              | Isi                                                                                                                                      |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [overview.md](overview.md)                                                           | Apa itu Lullaby, alur kerja utama, ruang lingkup v1                                                                                      |
| [getting-started.md](getting-started.md)                                             | Instalasi, perintah dev/build, checklist kualitas                                                                                        |
| [architecture.md](architecture.md)                                                   | Arsitektur proses, modul backend/frontend, keamanan lokal                                                                                |
| [ui.md](ui.md)                                                                       | Shell UI (activity bar, panel, tab, chat, terminal)                                                                                      |
| [features/ui-shadcn.md](features/ui-shadcn.md)                                       | Komponen UI shadcn: konfigurasi, inventaris, aturan pakai, guard                                                                         |
| [data-model.md](data-model.md)                                                       | SQLite, `app_settings`, path data aplikasi                                                                                               |
| [api.md](api.md)                                                                     | Peta endpoint HTTP / WebSocket                                                                                                           |
| [features/desktop-window.md](features/desktop-window.md)                             | `Deno.BrowserWindow` terverifikasi: opsi, judul, geometri, matriks platform                                                              |
| [features/documents.md](features/documents.md)                                       | Dokumen lokal, Docmost, Notion, Confluence                                                                                               |
| [features/doc-studio.md](features/doc-studio.md)                                     | Doc Studio: PRD/BRD/RFC/RCA terpandu AI + role                                                                                           |
| [features/tickets.md](features/tickets.md)                                           | Tiket lokal, Jira/ClickUp, Kanban (tampilan board), sync                                                                                 |
| [features/api-client.md](features/api-client.md)                                     | Menu API: HTTP client lokal + collection git (worktree/repo project)                                                                     |
| [features/api-chat-tools.md](features/api-chat-tools.md)                             | Tool chat AI untuk collection API: baca collection + tambah sample (local & git)                                                         |
| [features/api-collection-folder-picker.md](features/api-collection-folder-picker.md) | Pemilih folder native di wizard Setup Git Menu API                                                                                       |
| [features/api-commit-dialog.md](features/api-commit-dialog.md)                       | Dialog Commit Menu API full screen (portal, komponen shadcn, daftar file + pesan)                                                        |
| [features/background-runs.md](features/background-runs.md)                           | Run chat tetap jalan saat window ditutup: parkir window + reattach stream                                                                |
| [features/chat-agent.md](features/chat-agent.md)                                     | Chat Plan/Build, tools, Review, skills, roles                                                                                            |
| [features/cli-sessions.md](features/cli-sessions.md)                                 | Sesi Cursor & Antigravity di disk, cakupan Workspace/Project/All, lanjutkan di chat                                                      |
| [features/chat-thinking.md](features/chat-thinking.md)                               | Proses berpikir chat (collapsible) + aturan buka/tutup                                                                                   |
| [features/chat-copy.md](features/chat-copy.md)                                       | Tombol salin jawaban chat + blok kode (clipboard & fallback)                                                                             |
| [features/chat-compact-paste.md](features/chat-compact-paste.md)                     | Seleksi editor → chat (paste atau `Cmd/Ctrl+L`) jadi `file.ts:1-10`; kode tetap terlampir                                                |
| [features/chat-plan.md](features/chat-plan.md)                                       | Hasil Plan mode: lihat plan, **Build**, dan simpan ke `docs/plan/`                                                                       |
| [features/chat-context-mention.md](features/chat-context-mention.md)                 | `@` context mention di composer: file, dokumen, tiket, git, problems, API (di-resolve backend)                                           |
| [features/chat-terminal-isolate.md](features/chat-terminal-isolate.md)               | Panel read-only aktivitas isolate terminal per sesi chat (live output, retensi)                                                          |
| [features/agent-worktree.md](features/agent-worktree.md)                             | Parallel Build di git worktree terisolasi (_Dream Mode_): opsi Build, panel Review, merge/buang, cleanup                                 |
| [features/tab-layout.md](features/tab-layout.md)                                     | Urutan tab (drag & drop, `Alt+←/→`) + split view dua editor group (ala VS Code)                                                          |
| [features/tab-header-compact.md](features/tab-header-compact.md)                     | Header tab file/dokumen versi padat (tombol 22 px, ikon 13 px)                                                                           |
| [features/html-preview.md](features/html-preview.md)                                 | Preview HTML di tab: route `/preview/...`, sandbox, batasan keamanan                                                                     |
| [features/preview-tab.md](features/preview-tab.md)                                   | Tab `preview` + split view kode ⇄ browser, preview gambar/SVG/PDF                                                                        |
| [features/ui-scroll.md](features/ui-scroll.md)                                       | Scrollbar, scroll chaining, dan gutter (satu sumber di `scroll.css`)                                                                     |
| [features/icon-style.md](features/icon-style.md)                                     | Gaya ikon (garis/lembut/toon/piksel/neon) di Global Settings                                                                             |
| [features/explorer.md](features/explorer.md)                                         | Explorer file: auto-refresh (`workspace.fs`), aksi pohon, penanda dirty/git                                                              |
| [features/editor-vscode-parity.md](features/editor-vscode-parity.md)                 | Daftar gap kapabilitas editor vs VS Code + prioritas                                                                                     |
| [features/tests.md](features/tests.md)                                               | Test Explorer: deteksi runner (deno/vitest/jest/pytest/go/cargo), hasil per file, tombol "Fix with AI"                                   |
| [features/llm-catalog.md](features/llm-catalog.md)                                   | LLM zero-config: pilih sumber katalog (OpenRouter utama / models.dev), pilih provider + API key, daftar model setelah provider tersimpan |
| [features/autoskill.md](features/autoskill.md)                                       | Slash `/autoskill` → npx autoskills di workspace                                                                                         |
| [features/code-review.md](features/code-review.md)                                   | Builtin `/code-review` (Plan + git context)                                                                                              |
| [features/git-terminal.md](features/git-terminal.md)                                 | Git CLI UI dan terminal PTY                                                                                                              |
| [features/search.md](features/search.md)                                             | Quick Open (Cmd+P) dan pencarian teks workspace                                                                                          |
| [features/command-palette.md](features/command-palette.md)                           | Command Palette (`Cmd/Ctrl+Shift+P`), registry keybinding terpusat, editor keybinding + deteksi konflik                                  |
| [features/lsp.md](features/lsp.md)                                                   | Language Server Protocol di editor workspace                                                                                             |
| [features/workflows.md](features/workflows.md)                                       | Workflow YAML (DAG), runner, history, UI graph                                                                                           |
| [features/workflow-cron.md](features/workflow-cron.md)                               | Cron schedule + event trigger, menu Cron                                                                                                 |
| [features/tray-workflows.md](features/tray-workflows.md)                             | Daftar workflow + dialog params di popover panel tray (klik ikon tray)                                                                   |
| [features/notifications.md](features/notifications.md)                               | Channel global + step `action: notification`                                                                                             |
| [features/reports.md](features/reports.md)                                           | Timeline aktivitas, ringkasan harian ("sleep report"), dan rotasi file backup                                                            |
| [features/integrations.md](features/integrations.md)                                 | Konfigurasi & test integrasi                                                                                                             |
| [features/settings.md](features/settings.md)                                         | Project Settings vs Global Settings                                                                                                      |
| [automation.md](automation.md)                                                       | Auto-build saat To Do → In Progress                                                                                                      |
| [improvements.md](improvements.md)                                                   | Backlog peningkatan: performa, arsitektur, CI, docs drift                                                                                |
| [plan/roadmap-fitur-produk.md](plan/roadmap-fitur-produk.md)                         | Roadmap fitur produk (Gelombang 1–3) + EPIC `PROD-00`                                                                                    |
| [plan/roadmap-fitur-v2.md](plan/roadmap-fitur-v2.md)                                 | Usulan & roadmap fitur lanjutan v2 (`NEXT-1` … `NEXT-21`, Gelombang 4–6)                                                                 |
| [perf-best-practices-checklist.md](perf-best-practices-checklist.md)                 | Checklist eksekusi performa & best practices (baseline, bukti, DoD)                                                                      |

## Arsip plan dari chat

Hasil **Plan mode** yang disimpan lewat tombol _Simpan ke docs/plan_ masuk ke
[`plan/`](plan/README.md) (bukan ke akar folder ini), supaya dokumen fitur tetap rapi. Folder itu
juga memuat [roadmap fitur produk](plan/roadmap-fitur-produk.md).

## Desain historis

Catatan desain/perencanaan (bukan runtime): folder [`feature/`](../feature/).

## Versi

- Nama paket: `lullaby` `0.1.0`
- Runtime: Deno 2.9+ (desktop), Node/npm untuk build client Vite
