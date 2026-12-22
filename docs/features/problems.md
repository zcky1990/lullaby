# Problems panel (VSX-2)

Daftar diagnostics Monaco (layanan TypeScript, JSON/CSS/HTML bawaan, dan LSP lewat
`monaco-lsp-bridge`) yang bisa dijelajahi — pasangan dari squiggle inline.

## Alur data

```
monaco.editor.onDidChangeMarkers   (dipasang sekali dari MonacoViewer.onMount)
        │
        ▼  monaco.editor.getModelMarkers({})   → semua model
normalizeMarkers(markers, { workspacePath })   lib/problems.ts (murni)
        │
        ├── setProblems(...)                  store eksternal (useSyncExternalStore)
        │        ├── StatusBar   → ⊗ n  ⚠ n   (klik = toggle panel)
        │        └── ProblemsTab → daftar per file
        │
        └── klik item → requestOpenProblem({ path, line })
                         └── useEditorTabs: buka tab `file:` dengan `line`
```

- **Normalisasi** (`normalizeMarkers`): `IMarker[]` → `{ path, severity, line, column, message,
  source }`. Dua bentuk URI disatukan jadi path relatif workspace: model tanpa LSP memakai
  `Uri.parse("src/a.ts")` (path diawali `/`), model LSP memakai `fileUri(abs)` (absolut, dipotong
  root workspace). Marker tanpa pesan, tanpa resource, dan model `inmemory`/`untitled` dibuang.
- **Store eksternal**: snapshot dengan isi sama tidak diteruskan ke subscriber, jadi
  `onDidChangeMarkers` yang terpanggil beruntun tidak memicu render ulang. Hanya `StatusBar` dan
  panel yang berlangganan — transkrip chat tidak ikut render.
- **`problems.ts` tidak mengimpor `monaco-editor`**: API Monaco dititipkan lewat
  `ensureProblemMarkersSubscription(monacoApi, getWorkspacePath)` dari `MonacoViewer.onMount`,
  sehingga modul inti Monaco tetap tidak masuk chunk utama.

## UI

| Bagian | Berkas | Catatan |
| --- | --- | --- |
| Panel | `web/src/components/ProblemsTab.tsx` → `components/problems/ProblemsTab.tsx` | wrapper tipis + `lazy` + `Suspense` + `Skeleton`; grup per file |
| Panel + pintasan | `web/src/components/ActivityBar.tsx` | menu `problems` sudah dihapus dari rail kiri; `<aside>` tetap dirender di sini (pola Doc Studio) dan dibuka lewat status bar atau `Ctrl/Cmd+Shift+M` |
| Status bar | `web/src/components/StatusBar.tsx` | `⊗ n  ⚠ n`, klik = `toggleProblemsPanel()` |
| Navigasi | `web/src/lib/problems.ts` + `web/src/hooks/useEditorTabs.ts` | `requestOpenProblem` → `subscribeOpenProblem`, buka tab `file:` dengan `line` (mekanisme yang sama dengan Find) |
| i18n | `messages/{en,id}/problems.ts` | label panel + `nav.problems` + tooltip status bar |

## Perbaiki dengan AI (NEXT-5)

- Tombol ikon robot per item membuka widget inline AI edit untuk baris error itu.
- Tombol ikon robot di header file mengirim seluruh diagnostics file ke Build chat.
- Detail jalur Review-nya ada di [chat-agent.md](chat-agent.md).

## Test guard

- `web/src/lib/problems.test.ts` — normalisasi marker (murni), pengelompokan, hitungan, dan
  dedupe store.
- `web/src/lib/problems-panel-lazy.test.ts` — batas lazy (wrapper vs implementasi), `problems.ts`
  bebas `monaco-editor`, `ChatSidebar` tidak berlangganan store, dan klik item meneruskan `line`.
- `web/src/lib/i18n.test.ts` — kunci `problems.*` ada di id + en.

## Terkait

- [editor-vscode-parity.md](editor-vscode-parity.md) §4
- [lsp.md](lsp.md)
- [search.md](search.md) (Find memakai mekanisme `line` yang sama)
