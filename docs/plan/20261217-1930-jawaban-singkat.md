# Jawaban singkat

> Plan dari chat · 2026-12-17 12:30 UTC

Bisa — dan untuk kasus kamu (tray dimiliki **daemon**, window utama = thin client yang sudah terbuka) itu justru perbaikan yang tepat: sekarang dialog konfirmasi dibuka sebagai **proses thin client baru** (Chromium webview penuh ke `/panel/workflow-params`) hanya untuk satu dialog. Dialog itu bisa ditampilkan **di dalam window yang sudah ada**; window baru hanya dipakai sebagai *fallback* saat benar-benar tidak ada window hidup.

Rekomendasi: **tampilkan dialog di window aplikasi yang sudah terbuka** lewat push server → web (SSE `workflow.dialog`), bukan bikin window. Ini juga **tidak menyentuh `src/desktop/window.ts` (±61 KB)** karena keputusannya ada di `tray-workflow-actions.ts` + server.

---

## Rencana (rekomendasi: dialog in-app, window hanya fallback)

### Goal
Klik item **Workflows** di menu tray → dialog konfirmasi/params muncul sebagai modal di window Lullaby yang sudah terbuka (window di-`show()`+`focus()` bila tersembunyi). Tidak ada window/proses baru. Window baru hanya dibuat bila tidak ada window hidup sama sekali (hanya daemon + tray).

### Langkah

1. **Verifikasi dulu (read-only, 1 pass)**
   - `src/server/sse.ts`: apakah ada hitungan client (`MAX_SSE_CLIENTS` sudah ada) → expose `sseClientCount()`.
   - `POST /api/instance/open-window` + `showMainWindow()`/`openThinClientWindow()`: pastikan cara daemon meminta window yang ada untuk `show()`+`focus()`.
   - `web/src/lib/events-provider.tsx` / `App.tsx`: `EventsProvider` mount di shell dan `useEventSubscription` bisa dipakai komponen anak.

2. **Server: kanal "buka dialog workflow" (aditif)**
   - Baru `src/server/tray-workflow-dialog.ts`: pending request in-memory (TTL ±30 s, consume-once, `reqId`), `requestWorkflowDialog(projectId, slug)` → publish event SSE `workflow.dialog` `{ reqId, projectId, slug }`.
   - `src/server/routes/tray-workflows.ts`: tambah `POST /api/tray/workflow-dialog` (auth sama: cookie / `x-app-token`) body `{ projectId, slug }` → balas `{ ok, delivered: <jumlah SSE client> }`.
   - Opsional: `GET /api/tray/workflow-dialog/pending` (atau kirim ulang pending tepat setelah event `hello`) supaya dialog tidak hilang bila window baru connect / reconnect.

3. **Desktop: pilih "in-app" sebelum bikin window**
   - `src/desktop/tray-workflow-actions.ts`: `handleTrayWorkflowAction()` jadi
     1. `POST …/api/tray/workflow-dialog` (loopback `panelBaseUrl()` + `x-app-token`, pola `tray-workflow-source.ts`),
     2. `delivered > 0` → selesai (**tidak ada window dibuat**), sekaligus minta window `show()+focus()` bila tersembunyi,
     3. `delivered === 0` → fallback lama: `allowWindow: true` → `workflow-params-window.ts`; `allowWindow: false` → thin client `openPath`.
   - `main.ts` / `window.ts`: tidak perlu diubah (handler tray sudah memanggil `handleTrayWorkflowAction`) — dicek di langkah 1; kalau butuh "focus", pakai endpoint instance yang sudah ada.

4. **Web: host dialog di dalam shell aplikasi**
   - Baru `web/src/components/WorkflowDialogHost.tsx` di dalam `EventsProvider` (mount di `App.tsx`): `useEventSubscription("workflow.dialog", …)` + baca pending saat mount; resolve `projectId`+`slug` dari `loadTrayWorkflows()` (`web/src/lib/tray-workflows.ts`) → render `WorkflowParamsDialog` (mode `confirmOnly` untuk workflow tanpa params) → `api.runWorkflow` → toast hasil. Dedupe per `reqId`.
   - Reuse kunci i18n `workflow.params.*` (`confirmTitle`/`confirmDescription`) yang sudah ada; tanpa binding desktop baru.
   - `WorkflowParamsPanel` + route `/panel/workflow-params` **tetap** dipakai untuk fallback (thin client/daemon tanpa window).

5. **Test**
   - Baru `test/tray-workflow-dialog.test.ts`: pending TTL + consume-once, payload SSE, guard route (`POST` + auth), guard `tray-workflow-actions.ts` (tidak membuat window saat `delivered > 0`, fallback saat `0`), guard wiring `WorkflowDialogHost` di `App.tsx`.
   - Update `test/tray-workflow-menu.test.ts` (guard lama: "selalu membuka window/thin client" → "in-app dulu, window hanya fallback"), `web/src/lib/tray-workflows.test.ts` untuk host baru.

6. **Docs**
   - `docs/features/tray-workflows.md`: alur menu native (in-app first), bagian "Dialog tidak muncul…(fix)" ditambah jalur baru, Batasan (dialog tidak muncul bila tak ada window hidup → fallback window; window tersembunyi di-`show()` dulu), verifikasi manual.
   - `docs/api.md`: endpoint `POST /api/tray/workflow-dialog`.
   - Ticket **LOCAL-9B86D8** (status Test) ditambah catatan perubahan ini.

### Alternatif yang lebih kecil (kalau kamu tidak mau jalur SSE)
- **Pakai popover panel tray yang sudah terpasang** (`tray.attachPanel`, BG-11 poin 3): `panel.window.navigate("/panel/workflow-params?…")` + `panel.show()`, lalu navigasi balik ke `/panel/sessions` saat dialog ditutup. Nol window baru, tapi: (a) harus menyentuh `window.ts` (lagi, via `scripts/apply-*`), (b) panel 360×480 perlu diperbesar untuk dialog params, (c) hanya berlaku di proses ber-window — di daemon panel tidak dipasang, jadi tetap spawn thin client.
- **Reuse satu window dialog** (buat sekali, lalu `navigate()`+`show()`): paling murah, tapi tetap berupa window terpisah — kemungkinan bukan yang kamu mau.

### Risiko
- Event SSE bisa terlewat bila window belum/putus koneksi → mitigasi: pending TTL + konsumsi saat mount/reconnect.
- `delivered > 0` tidak menjamin dialog tampil (webview crash) → dampak terbatas: user klik ulang; bisa ditambah fallback bila tak ada ack (fase 2).
- Bila >1 thin client hidup, event sampai ke semua window (dialog bisa muncul di beberapa); jalankan tetap sekali karena user konfirmasi di satu window. Perlu keputusan (lihat pertanyaan).
- Bentuk dialog di dalam shell harus patuh `docs/features/ui-shadcn.md` (Dialog butuh `DialogTitle`, error pakai `Alert`).

### Pertanyaan terbuka
1. Setuju **dialog di window utama** (rekomendasi), atau kamu lebih suka **pakai popover panel tray** yang sudah ada?
2. Window utama sedang tersembunyi (background mode): dialog muncul sambil **window di-show + focus** (rekomendasi) atau tanpa memunculkan window?
3. Tidak ada window hidup sama sekali (hanya daemon + tray): tetap buat thin client di `/panel/workflow-params` (sekarang), atau buka window aplikasi penuh lalu dialog muncul di dalamnya?
4. Beberapa window hidup: dialog di **semua** window, atau hanya window yang terakhir aktif?

Kalau kamu pilih rekomendasi (SSE in-app) dan setuju window di-`show()`+`focus()`, saya lanjut implementasi di Build mode.
