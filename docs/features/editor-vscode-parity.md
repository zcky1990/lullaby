# Paritas editor Lullaby vs VS Code — daftar gap

Audit **2026-02** (baca-kode, bukan uji manual UI). Sumber: `web/src/lib/monaco.ts` (daftar fitur
yang sengaja didaftarkan + daftar yang sengaja tidak), `web/src/components/MonacoViewer.tsx` (opsi
editor), `web/src/lib/monaco-settings.ts`, `web/src/components/explorer/FileTreePanel.tsx`,
`web/src/components/git/GitDiffView.tsx`, `web/src/components/StatusBar.tsx`,
`docs/features/{lsp,search,tab-layout,explorer}.md`.

Arti status:

- **Ada** — jalan di app.
- **Sebagian** — ada tetapi terbatas / butuh konfigurasi manual.
- **Belum** — tidak ditemukan implementasinya.

Kesimpulan singkat: **belum setara VS Code.** Yang sudah dekat adalah editing inti + navigasi file

- terminal + git dasar; yang belum ada adalah lapisan "IDE": ekstensi, debugger, refactor lintas
  file, dan sebagian integrasi disk↔tab.

## 1. Editor inti

| Kapabilitas VS Code                              | Status         | Catatan                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multi-cursor                                     | Ada            | `features/multicursor` terdaftar                                                                                                                                                                                                                                                                                                                                          |
| Find/replace dalam file                          | Ada            | widget find Monaco (`Cmd/Ctrl+F`)                                                                                                                                                                                                                                                                                                                                         |
| Folding, bracket matching, comment toggle        | Ada            | `folding`, `bracketMatching`, `comment`                                                                                                                                                                                                                                                                                                                                   |
| Move/duplicate/delete line, in-place replace     | Ada            | `linesOperations`, `inPlaceReplace`                                                                                                                                                                                                                                                                                                                                       |
| Suggest + snippet, parameter hints, hover, links | Ada            | `suggest`, `snippet`, `parameterHints`, `hover`, `links`                                                                                                                                                                                                                                                                                                                  |
| Go to symbol, peek references, go to error       | Ada            | `gotoSymbol`, `referenceSearch`, `gotoError`                                                                                                                                                                                                                                                                                                                              |
| Rename, code action, format document             | Sebagian       | lewat LSP (server tidak dibundel)                                                                                                                                                                                                                                                                                                                                         |
| Semantic highlighting                            | **Belum**      | `semanticTokens` sengaja tidak didaftarkan                                                                                                                                                                                                                                                                                                                                |
| Code lens                                        | **Belum**      | tidak ada provider                                                                                                                                                                                                                                                                                                                                                        |
| Inlay hints (nama parameter TS)                  | Ada (opsional) | VSX-5: `inlayHints` didaftarkan kondisional (`ensureMonacoFeature`), dinyalakan di Global Settings → Appearance → Editor; butuh layanan TypeScript atau LSP sebagai penyedia                                                                                                                                                                                              |
| Sticky scroll                                    | Ada (opsional) | VSX-5: `stickyScroll.enabled` + modul `features/stickyScroll` didaftarkan kondisional dari Settings                                                                                                                                                                                                                                                                       |
| Breadcrumbs                                      | **Belum**      | tidak ada baris breadcrumb di atas editor                                                                                                                                                                                                                                                                                                                                 |
| Color picker/swatch CSS                          | **Belum**      | trade-off ukuran bundle                                                                                                                                                                                                                                                                                                                                                   |
| Linked editing (rename tag HTML)                 | **Belum**      |                                                                                                                                                                                                                                                                                                                                                                           |
| Smart select (expand/shrink selection)           | **Belum**      |                                                                                                                                                                                                                                                                                                                                                                           |
| Unicode highlighter / unusual line terminator    | **Belum**      |                                                                                                                                                                                                                                                                                                                                                                           |
| Drop-into-editor (drag teks dari luar)           | **Belum**      | `dropOrPasteInto` tidak didaftarkan                                                                                                                                                                                                                                                                                                                                       |
| Minimap                                          | Ada            | VSX-5: toggle `minimap.enabled` di Global Settings → Appearance → Editor                                                                                                                                                                                                                                                                                                  |
| Word wrap                                        | Ada            | VSX-5: toggle `wordWrap: "on" / "off"` di Settings                                                                                                                                                                                                                                                                                                                        |
| Tab size / insert spaces / EOL / encoding        | Sebagian       | VSX-5: `tabSize` (2/4/8) + `insertSpaces` ada di Settings (`detectIndentation` dimatikan agar nilai user dipakai); EOL/encoding masih statis di StatusBar                                                                                                                                                                                                                 |
| Render whitespace, font ligatures                | Ada            | VSX-5: `renderWhitespace` (none/selection/all) + `fontLigatures` di Settings                                                                                                                                                                                                                                                                                              |
| Format on save                                   | Ada (opsional) | VSX-4: `app_settings.editor_format_on_save` (default off) + toggle di Global Settings → Appearance → Editor; jalur simpan memanggil `editor.action.formatDocument` sebelum `PUT /files/content` (gagal format = simpan apa adanya + toast ringan, `*.md`/plaintext dilewati) — `docs/features/format-on-save.md`                                                          |
| Pemilih formatter default                        | **Belum**      | Monaco memilih provider sendiri (LSP menang atas formatter bawaan)                                                                                                                                                                                                                                                                                                        |
| Snippets pengguna                                | **Belum**      | mesin snippet ada, definisi pengguna belum                                                                                                                                                                                                                                                                                                                                |
| Emmet                                            | **Belum**      |                                                                                                                                                                                                                                                                                                                                                                           |
| Settings editor (UI preferensi editor)           | Sebagian       | VSX-5: font family/size, tema, toggle TS service, word wrap, tab size, insert spaces, minimap, sticky scroll, inlay hints, render whitespace, ligatures — semuanya tersimpan di `lib/monaco-settings` (localStorage) dan berlaku tanpa reload (kecuali fitur yang butuh modul baru: editor di-remount sekali); VSX-4: format on save tersimpan di `app_settings` (server) |
| Keybinding kustomisasi                           | **Belum**      | semua shortcut hard-coded                                                                                                                                                                                                                                                                                                                                                 |
| **Auto-reload file saat berubah di disk**        | Ada (baru)     | VSX-3: `lib/file-reload.ts` + `useEditorTabs`; tab bersih di-reload, tab dirty ditandai konflik (banner di `FileTab`)                                                                                                                                                                                                                                                     |
| Multi-root workspace                             | **Belum**      | satu project = satu `workspace_path` aktif                                                                                                                                                                                                                                                                                                                                |
| Zen mode penuh                                   | **Sebagian**   | Focus layout menyembunyikan chrome (tanpa fullscreen editor saja)                                                                                                                                                                                                                                                                                                         |

## 2. Explorer (file tree)

| Kapabilitas VS Code                             | Status          | Catatan                                                                                                                                                               |
| ----------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auto-refresh saat file berubah                  | **Ada (baru)**  | `workspace.fs` via `Deno.watchFs` + SSE — `docs/features/explorer.md`                                                                                                 |
| New file/folder, rename, delete, cut/copy/paste | Ada             | via menu kanan / tombol header                                                                                                                                        |
| Penanda dirty + git (`U`/`M`)                   | Ada             | `buildExplorerMarks` + `dirty-paths`                                                                                                                                  |
| Drag file ke chat                               | Ada             | `application/x-rnd-workspace-path`                                                                                                                                    |
| Multi-select (shift/cmd click)                  | **Ada (VSX-7)** | `Cmd/Ctrl+klik` toggle, `Shift+klik` rentang pada baris terlihat; delete/cut/copy/paste/copy path jalan untuk banyak entri, aksi mengikuti entri terakhir difokus     |
| Drag & drop untuk memindah file                 | **Ada (VSX-7)** | seret file/folder ke folder (atau area kosong = root) → `api.movePath`; highlight drop target, guard dirinya sendiri/turunan/no-op; drag satu file tetap bisa ke chat |
| Reveal active file di pohon                     | **Ada (VSX-7)** | tombol header + menu kanan area kosong: expand folder induk file aktif di tab lalu scroll ke barisnya                                                                 |
| Collapse all                                    | **Ada (VSX-7)** | tombol header + menu kanan area kosong; cache anak folder dipertahankan supaya expand lagi instan                                                                     |
| Sort / file nesting / folder compression        | **Belum**       | selalu folder-dulu lalu nama                                                                                                                                          |
| Copy path / relative path di menu               | **Sebagian**    | VSX-7: menu kanan → Copy relative path (multi-select = satu path per baris); copy path absolut belum ada                                                              |
| Ikon per jenis file                             | **Belum**       | ikon generik file/folder                                                                                                                                              |
| Open in terminal / reveal in OS                 | **Belum**       |                                                                                                                                                                       |

## 3. Pencarian

| Kapabilitas VS Code                            | Status          | Catatan                                                                                  |
| ---------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------- |
| Quick Open file (`Cmd/Ctrl+P`)                 | Ada             | indeks 5000 file / 12 level                                                              |
| Cari teks workspace (`Cmd/Ctrl+Shift+F`)       | Ada             | case + regex, 200 hasil                                                                  |
| **Replace di seluruh workspace**               | **Ada (VSX-6)** | literal/regex, per file + replace all, file dirty dilewati, ditolak bila hasil terpotong |
| Include/exclude glob                           | **Belum**       | folder terabaikan hard-coded                                                             |
| Panel hasil (tree, collapse, replace per file) | **Sebagian**    | daftar per file, tanpa collapse                                                          |
| Search editor                                  | **Belum**       |                                                                                          |

## 4. Navigasi kode & LSP

| Kapabilitas VS Code                                                                                      | Status         | Catatan                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Definition/declaration/implementation, references, hover, signature, symbol, rename, code action, format | Ada            | `monaco-lsp-bridge`; server harus diinstal sendiri                                                                                                                                                                   |
| Problems panel + hitungan diagnostics                                                                    | **Ada (baru)** | VSX-2: `problems.ts` (normalisasi marker + store eksternal) → `ProblemsTab` lazy di rail, `Ctrl/Cmd+Shift+M`, hitungan `⊗ n ⚠ n` di StatusBar; klik item membuka file di baris terkait — `docs/features/problems.md` |
| Outline view (panel)                                                                                     | **Belum**      | Go to Symbol (`Cmd/Ctrl+Shift+O`) tersedia                                                                                                                                                                           |
| Call hierarchy / type hierarchy                                                                          | **Belum**      |                                                                                                                                                                                                                      |
| Language server dibundel / auto-detect                                                                   | **Belum**      | manual di Global Settings → Language Servers                                                                                                                                                                         |
| Banyak server sekaligus per file                                                                         | **Belum**      | maks 3 koneksi per project                                                                                                                                                                                           |

## 5. Terminal

| Kapabilitas VS Code                       | Status    | Catatan           |
| ----------------------------------------- | --------- | ----------------- |
| Panel bawah + multi sesi (xterm.js + PTY) | Ada       | `TerminalPanel`   |
| Resize, pilih shell, find di terminal     | Ada       |                   |
| Split pane terminal                       | **Belum** | sesi hanya bertab |
| Run configurations / task (`tasks.json`)  | **Belum** |                   |
| "Run active file"                         | **Belum** |                   |

## 6. Source control (git)

| Kapabilitas VS Code                                                             | Status               | Catatan                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Status/branch/commit/fetch/pull/push/stash, hunk partial staging, discard/reset | Ada                  | `GitPanel` + `GitTab`                                                                                                                                                                                                                            |
| Diff viewer                                                                     | **Ada (VSX-8)**      | `createDiffEditor` Monaco (dua kolom + syntax highlight) untuk file terpilih di tab Git; aksi hunk (`apply-patch`/`discard`) lewat chip hunk di atas editor, fallback `GitDiffView` bila Monaco/chunk gagal dimuat — `docs/features/git-diff.md` |
| Git gutter decorations / inline blame di editor                                 | **Sebagian (VSX-8)** | gutter added/modified/deleted dari `git diff --unified=0` (`lib/git-gutter.ts` + dekorasi Monaco) dan tombol kecil `+n ~n -n` untuk membuka diff dua kolom; inline blame belum ada                                                               |
| Stage per baris                                                                 | **Belum**            | hanya per hunk                                                                                                                                                                                                                                   |
| Graph branch / merge UI                                                         | **Sebagian**         | merge lewat CLI panel; belum ada graph                                                                                                                                                                                                           |
| Resolusi konflik                                                                | **Belum**            |                                                                                                                                                                                                                                                  |

## 7. Debug & ekstensi

| Kapabilitas VS Code                            | Status                                        |
| ---------------------------------------------- | --------------------------------------------- |
| Debugger (DAP), breakpoints, watch, call stack | **Belum**                                     |
| Test explorer                                  | **Ada (NEXT-14)**: tab Tests + deteksi runner (deno/vitest/jest/pytest/go/cargo), hasil per file, tombol **Fix with AI** — `docs/features/tests.md` |
| Extension host / marketplace                   | **Belum**                                     |
| Settings sync (akun)                           | **Belum** (backup global lokal ada)           |
| Tema ekstensi/marketplace                      | **Sebagian** (preset tema + gaya ikon bawaan) |

## 8. Interaksi AI di editor

- **Inline AI edit (`Cmd/Ctrl+K`) — Ada (NEXT-5)**: diff sementara + Accept/Reject/Follow-up.
- Accept menulis file lewat antrean Review (`/api/chat/change-all`); Reject tanpa menyentuh file.
- Panel Problems: tombol **Perbaiki dengan AI** per item (inline) dan per file (Build chat).
- Prompt inline bisa di-override lewat `app_settings.inline_edit_prompt`.

## Prioritas perbaikan

| Prioritas | Item                                                                                                 | Alasan                                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| P0        | ~~Problems panel (diagnostics + LSP)~~ → **selesai (VSX-2)**                                         | Panel + `Ctrl/Cmd+Shift+M` + hitungan di status bar, klik item membuka file di baris terkait                       |
| P0        | Auto-reload tab file saat disk berubah (guard dirty)                                                 | Pasangan dari auto-refresh Explorer                                                                                |
| P0        | ~~Format on save~~ → **selesai (VSX-4)**                                                             | `editor_format_on_save` + toggle Editor; pemilih formatter default masih terbuka                                   |
| P0        | ~~Editor settings (word wrap, tab size, minimap, sticky scroll, inlay hints)~~ → **selesai (VSX-5)** | 6 gap sekaligus, satu halaman settings                                                                             |
| P0        | ~~Replace di seluruh workspace~~ → **selesai (VSX-6)**                                               | Panel Find: replace per file + replace all, jumlah dilaporkan                                                      |
| P1        | ~~Explorer: multi-select, drag move, reveal active, collapse all~~ → **selesai (VSX-7)**             | Ergonomi pohon file — `explorer-selection.ts` + tombol header/menu kanan                                           |
| P1        | ~~Monaco diff side-by-side + git gutter~~ → **selesai (VSX-8)**                                      | Tab Git pakai diff editor dua kolom + gutter baris berubah di editor; inline blame & stage per baris masih terbuka |
| P1        | ~~Test explorer + "Fix failed test with AI"~~ → **selesai (NEXT-14)**                                | Tab Tests: deteksi runner, hasil per file, output SSE, tombol Fix with AI                                          |
| P1        | Keybinding editor                                                                                    | Shortcut sekarang tidak bisa diubah                                                                                |
| P2        | Breadcrumbs, outline, call hierarchy, semantic tokens, code lens                                     | Kedalaman IDE                                                                                                      |
| P2        | Split terminal, run configuration/task                                                               | Alur build                                                                                                         |
| P3        | Debugger (DAP), extension marketplace, multi-root, settings sync                                     | Skala besar, butuh keputusan produk                                                                                |

## Cara memverifikasi audit ini

```bash
# fitur Monaco yang benar-benar terdaftar (dan daftar "sengaja tidak")
sed -n '1,80p' web/src/lib/monaco.ts
# opsi editor yang dipakai
grep -n "options={{" -A 12 web/src/components/MonacoViewer.tsx
# opsi editor yang bisa diubah user (VSX-5)
grep -n "readMonacoEditorOptions\|setMonacoEditorOption" web/src/lib/monaco-settings.ts
# apakah ada Problems panel / formatOnSave (VSX-4)
grep -rn "ProblemsPanel\|formatOnSave\|editor_format_on_save" web/src src/server | head
# VSX-2: panel Problems + hitungan diagnostics
grep -rn "onDidChangeMarkers\|useProblems(" web/src/lib/problems.ts web/src/components | head
# VSX-4: alur format on save
grep -rn "formatContentForSave\|registerFormatTarget" web/src | head
# NEXT-5: inline AI edit + Quick Fix panel Problems
grep -rn "inline-ai-edit\|requestInlineQuickFix" web/src src/server | head
```

Test guard yang relevan: `web/src/lib/monaco-features.test.ts`, `web/src/lib/git-hunks.test.ts` +
`web/src/lib/git-gutter.test.ts` + `web/src/lib/git-diff-lazy.test.ts` (VSX-8: hunk → rentang baris
gutter, dekorasi Monaco, guard lazy diff editor), `web/src/lib/monaco-editor-options.test.ts`
(VSX-5), `web/src/lib/format-on-save.test.ts` (VSX-4), `web/src/lib/problems.test.ts` +
`web/src/lib/problems-panel-lazy.test.ts` (VSX-2), `web/src/lib/file-reload.test.ts` (VSX-3),
`web/src/lib/explorer-refresh.test.ts` (auto-refresh Explorer),
`web/src/lib/explorer-selection.test.ts` (VSX-7: range selection, drop target valid, reveal,
langganan `workspace.fs` tetap satu), `web/src/lib/tests-parse.test.ts` +
`web/src/lib/tests-panel-lazy.test.ts` + `test/tests-runner.test.ts` (NEXT-14: parser output test,
guard lazy panel Tests, deteksi runner workspace).

`web/src/lib/inline-ai-edit.test.ts` + `test/inline-edit.test.ts` (NEXT-5).

## Terkait

- Explorer & auto-refresh: [explorer.md](explorer.md)
- Tab & split view: [tab-layout.md](tab-layout.md)
- Pencarian: [search.md](search.md)
- LSP: [lsp.md](lsp.md)
- Problems panel: [problems.md](problems.md)
- Test Explorer + "Fix with AI": [tests.md](tests.md)
- Format on save: [format-on-save.md](format-on-save.md)
- Diff dua kolom + gutter git: [git-diff.md](git-diff.md)
