# Workflow di tray (BG-10 + BG-11)

Klik ikon tray membuka popover panel sesi di bawah ikon (`/panel/sessions`, BG-9). Di bawah daftar
sesi ada bagian **Workflow**: seluruh workflow yang ada di project ditampilkan sebagai daftar, dan
tiap baris punya tombol **Jalankan**. Workflow yang punya `params` membuka **dialog params** dulu
sebelum dijalankan.

BG-11 menambahkan jalur kedua untuk runtime yang **tidak punya popover panel**: submenu
**Workflows** di menu tray native. Klik item submenu selalu memunculkan **dialog konfirmasi** —
di window aplikasi yang sudah terbuka bila ada (dialog in-app, lewat event SSE
`workflow.dialog`), dan hanya membuat window frameless kecil / thin client baru bila tidak ada
window hidup sama sekali.

## Alur (popover panel, BG-10)

1. Panel memuat `GET /api/tray/workflows` (`src/server/routes/tray-workflows.ts` →
   `src/server/tray-workflows.ts`): project → workflow (`slug`, `name`, `params`, `requiresParams`).
   Workflow dengan YAML rusak dilewati karena item tray harus bisa dijalankan.
2. Tiap baris menampilkan nama workflow, `project · slug`, dan penanda `butuh params` untuk workflow
   yang punya parameter.
3. Tombol **Jalankan** (`web/src/components/TrayWorkflowList.tsx`) **selalu** membuka
   `WorkflowParamsDialog` dulu sebagai konfirmasi (komponen yang sama dengan tab Workflows):
   - tanpa parameter → dialog konfirmasi berisi nama workflow (`workflowName`) + tombol
     **Jalankan** → `POST …/run` dengan `{ params: {} }`,
   - dengan parameter → nilai default tiap param sudah terisi, param bertipe `agent` ikut memilih
     provider/model → `POST …/run` dengan `{ params }`.
4. Hasil tampil sebagai pesan di panel (`{name}: workflow dijalankan.` / gagal) dan hilang sendiri
   setelah 4 detik.

Tombol **Muat ulang** (ikon panah) mengambil ulang daftar — dipakai setelah menambah/mengubah
workflow di tab Workflows.

## Alur (menu tray native, BG-11)

Menu tray (`trayMenuItems()` di `src/desktop/window.ts`) memuat submenu **Workflows** dengan kontrak
data yang sama (`GET /api/tray/workflows`), jadi daftar popover dan menu native tidak pernah berbeda
isi.

1. `src/desktop/tray-workflow-source.ts` mengambil `GET /api/tray/workflows` lewat HTTP loopback
   (`panelBaseUrl()` + `x-app-token` dari `instance.json`) dan menyimpannya sebagai snapshot. Poll
   tiap 15 detik; menu tray disusun ulang hanya bila isi daftar berubah. Karena lewat HTTP, jalur
   ini juga bekerja di thin client dan daemon yang tidak punya DB sendiri.
2. `src/desktop/tray-workflow-menu.ts` menyusun submenu: satu item per workflow dengan id
   `workflow::<projectId>::<slug>` (label `nama · project` bila project lebih dari satu; daftar
   kosong = satu item non-aktif `No workflows`).
3. Klik item (`src/desktop/tray-workflow-actions.ts`) **selalu** membuka dialog konfirmasi —
   tidak ada jalur "langsung `POST …/run`" dari menu tray (dulu `requiresParams === false` jalan
   tanpa dialog, sehingga klik terasa tidak melakukan apa-apa). Dialognya adalah
   `WorkflowParamsDialog` yang sama dengan tab Workflows (`confirmOnly` → "Jalankan workflow?" bila
   workflow tanpa params); workflow baru jalan setelah user menekan **Jalankan**.
4. Urutan pembukaan dialog:
     1. **dialog in-app dulu** — `POST /api/tray/workflow-dialog` (`{ projectId, slug }`) meminta
        server mem-publish event SSE `workflow.dialog`; jawaban `{ ok, reqId, delivered }` dengan
        `delivered > 0` berarti ada window hidup (`web/src/components/WorkflowDialogHost.tsx`
        menampilkannya) → **tidak ada window/proses baru**, lalu window yang ada diminta tampil
        lewat `POST /api/instance/open-window` (BG-3),
     2. `delivered === 0` (tidak ada window hidup: hanya tray, atau thin client sudah ditutup) →
        fallback seperti sebelumnya:
        - proses **ber-window** (mode `background`): window frameless 420×460 ke
          `/panel/workflow-params?projectId=…&slug=…`
          (`src/desktop/workflow-params-window.ts` + `web/src/components/WorkflowParamsPanel.tsx`),
          ditutup lewat binding `panelAction` setelah dijalankan / dibatalkan,
        - **daemon** (tidak boleh punya window, BG-5): spawn thin client dengan env
          `LULLABY_THIN_CLIENT_OPEN_PATH` (`normalizeThinClientOpenPath()` di
          `src/core/thin-clients.ts`, dipakai `spawnDetachedThinClient({ openPath })`; thin client
          membuka `new URL(openPath, url)` di `main.ts`). Launcher disuntik `main.ts` lewat
          `setTrayWorkflowThinClientLauncher()` — sama seperti `setThinClientLauncher()` untuk "Show
          window".
5. Popover panel dipasang **sejak tray dibuat**, jadi klik tunggal ikon tray langsung membuka panel
   — bukan "Show window" seperti perilaku BG-9. Pemasangan itu lewat `scheduleSessionsPanel()`
   (ditunda satu tick + `try/catch`, dan **dilewati di mode daemon**), bukan langsung di dalam
   `createTray()`. Bila runtime tidak punya `tray.attachPanel`, `ensureSessionsPanel()` menandai
   panel tidak tersedia (sekali) dan klik tray tetap memakai jalur lama.

### Dialog tidak muncul saat window utama masih hidup (fix)

`main.ts` menjalankan aplikasi sebagai **thin client** yang menempel ke daemon (BG-5), dan tray
dimiliki daemon. Jadi klik item **Workflows** masuk `handleDaemonTrayAction()` →
`handleTrayWorkflowAction(id, { allowWindow: false })` → `spawnDetachedThinClient({ openPath })`.

Proses thin client baru itu dulu berhenti di pemeriksaan single-instance: `joinLiveInstance()`
memanggil `POST /api/instance/open-window`, daemon menjawab `{ ok: true }` (masih ada thin client
hidup — window utama), lalu proses baru langsung `Deno.exit(0)` sehingga window dialog tidak
pernah dibuat. Perbaikan saat itu (`main.ts`):

- `requestedOpenPath()` membaca `LULLABY_THIN_CLIENT_OPEN_PATH` **sebelum** pemeriksaan itu; bila
  terisi, `requestOpenWindow()` dilewati dan thin client langsung
  `attachThinClient(info, openPath)` — window dibuka di path tersebut,
- thin client beralas `openPath` tidak didaftarkan sebagai client instance, jadi tidak ikut
  difokuskan oleh "Show window" / `open-window`,
- window-nya mendapat binding `panelAction` plus listener `close` → `forceProcessExit()`: setelah
  workflow dijalankan (atau dibatalkan) window dialog tertutup dan prosesnya keluar, bukan
  diparkir ke tray seperti window utama.

Jalur di atas sekarang hanya dipakai sebagai **fallback** (`delivered === 0`); selama ada window
hidup, dialog tampil di window itu (lihat butir 4 alur di atas).

### Dialog in-app: satu dialog, tanpa window baru (BG-11 fix)

Sebelumnya satu dialog konfirmasi berarti satu proses Chromium baru (window frameless atau thin
client). Sekarang dialognya menumpang window yang sudah terbuka:

1. `POST /api/tray/workflow-dialog` (`src/server/routes/tray-workflows.ts`) →
   `requestWorkflowDialog()` (`src/server/tray-workflow-dialog.ts`) menyimpan permintaan
   in-memory (`reqId`, TTL `WORKFLOW_DIALOG_TTL_MS` = 30 dtk, **consume-once**) lalu `publish()`
   event SSE `workflow.dialog` `{ reqId, projectId, slug }`.
2. Jawaban `delivered` = jumlah klien SSE saat event dikirim (`subscriberCount()` di
   `src/server/bus.ts`). `delivered > 0` → `tray-workflow-actions.ts` selesai tanpa membuat
   window, dan hanya meminta `POST /api/instance/open-window` supaya window yang (mungkin)
   tersembunyi tampil + fokus. `delivered === 0` → fallback window frameless / thin client.
3. `WorkflowDialogHost` (`web/src/components/WorkflowDialogHost.tsx`, dipasang di `main.tsx` di
   dalam `EventsProvider` — shell saja, bukan panel) berlangganan `workflow.dialog` lewat
   `useEventSubscription`, **dan** membaca `GET /api/tray/workflow-dialog/pending` saat mount
   supaya permintaan tidak hilang bila SSE belum tersambung / sempat putus. `reqId` di-dedupe.
4. Host me-resolve `projectId` + `slug` lewat `loadTrayWorkflows()` lalu merender
   `WorkflowParamsDialog` di dalam shell (`api.runWorkflow` → `POST …/run` setelah user menekan
   **Jalankan**). Setelah dijalankan atau dialog ditutup, permintaan dikonsumsi lewat
   `POST /api/tray/workflow-dialog/consume`.
5. `WorkflowParamsPanel` + route `/panel/workflow-params` **tetap** ada untuk fallback (window
   frameless 420×460 di proses ber-window, thin client saat tray milik daemon).

### Menu tray tidak boleh gagal total (fix "tray tidak muncul")

`createTray()` membungkus seluruh proses pembuatan tray dalam satu `try/catch` yang mengembalikan
`null`; satu bentuk menu yang ditolak backend (`setMenu()` melempar, mis. karena submenu) sudah
cukup untuk membuat ikon tray tidak pernah muncul. Karena submenu **Workflows** selalu ada (bahkan
saat daftar kosong), menu tray diterapkan lewat `applyTrayMenu()` (`src/desktop/tray-menu-safe.ts`)
dengan tangga fallback:

1. menu lengkap,
2. menu tanpa submenu **Workflows** (submenu daftar chat tetap),
3. menu inti saja (`show` / `sessions` / `cancel` / `quit`),
4. menyerah — tray tetap hidup (ikon + tooltip), penyebabnya dicatat sekali di log.

## Kontrak data

| Method | Path                                    | Keterangan                                                                                          |
| ------ | --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/tray/workflows`                   | `{ groups: [{ projectId, name, workflows: [{ projectId, slug, name, params, requiresParams }] }] }` |
| `POST` | `/api/tray/workflow-dialog`             | `{ projectId, slug }` → `{ ok, reqId, delivered }` + event SSE `workflow.dialog`                     |
| `GET`  | `/api/tray/workflow-dialog/pending`     | `{ requests: [{ reqId, projectId, slug, createdAt }] }` (belum dikonsumsi, TTL 30 dtk)              |
| `POST` | `/api/tray/workflow-dialog/consume`     | `{ reqId }` → `{ ok, consumed }` (consume-once)                                                     |

- Auth sama dengan endpoint `/api/*` lain (cookie sesi atau `x-app-token`); panel web memakai cookie
  yang diset saat HTML disajikan, menu tray native memakai `x-app-token` dari `instance.json`.
- `delivered` = jumlah klien SSE saat event dikirim. `0` berarti tidak ada window hidup → pemanggil
  (`src/desktop/tray-workflow-actions.ts`) memakai fallback window frameless / thin client.
- Tipe bersama: `src/desktop/tray-workflows.ts` (`TrayWorkflowGroup`, `TrayWorkflowItem`,
  `TrayWorkflowParam`, `trayWorkflowNeedsParams`). Modul itu murni supaya bisa di-import modul
  server **dan** diuji `deno test` tanpa `--desktop`.
- Menjalankan workflow tetap memakai endpoint yang sama dengan tab Workflows
  (`POST /api/projects/:id/workflows/:slug/run`), jadi validasi param (`invalid_params`),
  `run_in_progress` (409), dan `workspace_required` (400) berlaku apa adanya.

## Batasan

- **Dialog in-app hanya muncul bila ada window hidup** (minimal satu klien SSE di `/api/events`).
  Tanpa window (hanya tray, thin client sudah ditutup), `delivered === 0` dan dialog jatuh ke window
  frameless 420×460 (proses ber-window) atau thin client baru (daemon) — tampilan yang sama seperti
  sebelum fix in-app. Window yang tersembunyi di background mode diminta **tampil + fokus**
  (`POST /api/instance/open-window`), jadi dialog tidak muncul diam-diam di window tersembunyi.
- Permintaan dialog ber-TTL 30 detik dan **consume-once**: bila window tidak pernah menanggapinya
  (mis. webview crash), permintaan hilang sendiri; user cukup klik ulang item menu tray. `delivered
  > 0` tidak menjamin dialog benar-benar tampil (tidak ada ack dari web), jadi fallback otomatis
  belum ada.
- Bila ada **lebih dari satu window** hidup, event `workflow.dialog` sampai ke semuanya (dialog bisa
  muncul di beberapa window). Workflow tetap hanya dijalankan sekali — dari window tempat user
  menekan **Jalankan**.
- Dialog dari **fallback** (tidak ada window hidup) tidak di-anchor ke ikon tray dan tidak punya
  input di luar dialog itu — daftar workflow tetap ada di menu. Karena dialog konfirmasi selalu
  muncul, workflow tanpa parameter pun butuh satu klik tambahan (**Jalankan**) sebelum mulai
  berjalan.
- **Daemon** tidak memasang popover panel saat tray dibuat (`scheduleSessionsPanel()` melewati
  `daemonMode`): daemon headless tidak boleh punya window (BG-5) dan window startup implisitnya
  disembunyikan supaya tidak diadopsi `attachPanel()`. Di daemon, klik tray pertama tetap
  menjalankan perilaku BG-9 (`Show window` / thin client).
- Bila backend menolak submenu, submenu **Workflows** tidak muncul dan menu turun ke bentuk cadangan
  (`applyTrayMenu()`); workflow tetap bisa dijalankan dari tab Workflows / popover panel.
- Snapshot menu native diperbarui tiap 15 detik; workflow yang baru dibuat/dihapus muncul di menu
  setelah poll berikutnya (panel popover punya tombol **Muat ulang** sendiri).
- Panel butuh cookie sesi; bila 401 panel menampilkan petunjuk untuk membuka window aplikasi (menu
  native tidak terpengaruh karena memakai `x-app-token`).
- Tidak ada notifikasi khusus saat workflow mulai/selesai — hasil lengkap tetap di tab Workflows,
  dan workflow sendiri bisa mengirim notifikasi lewat step `action: notification`.
- `LULLABY_THIN_CLIENT_OPEN_PATH` hanya menerima **path internal** (diawali `/`, tanpa `..`,
  backslash, whitespace, atau URL penuh); nilai lain diabaikan dan thin client membuka shell
  aplikasi seperti biasa.
- Bagian `src/desktop/window.ts` pada BG-11 dipasang lewat dua patch ber-anchor karena berkasnya ±61
  KB dan tidak bisa ditulis ulang sebagian: `deno task bg11:window --write`
  (`scripts/apply-bg11-window.ts`: import helper, submenu di `trayMenuItems()`,
  `ensureSessionsPanel()`, poll snapshot, aksi item `workflow::…` di handler window + daemon) dan
  `deno task bg11:tray --write` (`scripts/apply-bg11-tray-guard.ts`: `applyTrayMenu()` di
  `createTray()`/`refreshTrayMenu()` + `scheduleSessionsPanel()`). Semua helper-nya ada di modul
  terpisah (`tray-workflow-{menu,source,actions}.ts`, `tray-menu-safe.ts`,
  `workflow-params-window.ts`). Keduanya **sudah diterapkan**; script-nya idempoten, dijalankan
  ulang hanya mencetak "sudah diterapkan". Verifikasi di script menghitung call site
  (`callSites()`), bukan substring mentah, supaya penyebutan `ensureSessionsPanel()` di
  definisi/komentar tidak membuat patch ditolak.

## Verifikasi manual

1. `deno task dev` (atau `deno task start` + buka window), pastikan minimal satu project punya
   `.workflows/<slug>.yaml` (mis. `new-workflow` tanpa param dan `release-checklist` ber-param).
2. Ikon tray **muncul**; bila backend menolak submenu, log mencatat "menu tray dipasang dengan
   bentuk cadangan" dan tray tetap ada (lihat `applyTrayMenu()`).
3. Klik **tunggal** ikon tray → popover panel langsung terbuka (bukan "Show window") → bagian
   **Workflow** menampilkan kedua workflow.
4. Klik **Jalankan** pada `new-workflow` → dialog konfirmasi "Jalankan workflow?" (nama workflow
   disebut) → **Jalankan** → pesan "{name}: workflow dijalankan." dan run muncul di tab Workflows.
   Membatalkan dialog tidak menjalankan apa pun.
5. Klik **Jalankan** pada `release-checklist` → dialog params muncul (nilai default terisi, mis.
   `dry_run = 1`) → **Jalankan** → workflow mulai dengan nilai yang diisi.
6. Klik kanan ikon tray → **Workflows** → item apa pun saat window utama **terbuka**: dialog
   konfirmasi muncul sebagai modal **di dalam window itu** (tidak ada window/proses baru di daftar
   window/Dock), walau window sedang tersembunyi (window di-show + fokus dulu). **Jalankan** → run
   muncul di tab Workflows; **Batal** / Esc tidak menjalankan apa pun dan tidak meninggalkan proses
   baru.
7. Tutup window utama (tray tetap hidup) lalu klik kanan ikon tray → **Workflows**: tidak ada klien
   SSE (`delivered === 0`), jadi fallback berjalan — window frameless 420×460 (mode `background`)
   atau thin client baru di `/panel/workflow-params` (daemon). **Jalankan** → window tertutup dan
   run muncul di tab Workflows.
8. `lullaby --daemon` + klik kanan ikon tray → **Workflows** → dengan thin client hidup: dialog
   in-app di window itu; tanpa thin client hidup: thin client baru terbuka langsung di halaman
   `/panel/workflow-params`. Di daemon, klik **tunggal** tray tetap membuka thin client (panel tidak
   dipasang otomatis di daemon).

## Test

- `test/tray-workflows.test.ts` — builder grup (`requiresParams`, YAML rusak dilewati), guard route
  (GET + auth), dan guard wiring `main.ts` + panel.
- `test/tray-workflow-menu.test.ts` — BG-11: id item menu, bentuk submenu, path/URL run + dialog
  params, aksi menu (selalu dialog konfirmasi: tanpa params pun tidak ada `POST …/run`; permintaan
  dialog in-app dulu, window frameless / thin client `openPath` saat `delivered === 0`),
  normalisasi `LULLABY_THIN_CLIENT_OPEN_PATH`, guard wiring `main.ts` (thin client `openPath` tidak
  dipendekkan `requestOpenWindow()`), `TrayWorkflowList` (selalu `setDialog`) +
  `WorkflowParamsDialog` (`confirmOnly`).
- `test/tray-workflow-dialog.test.ts` — BG-11 (in-app dialog): pending TTL + consume-once, event SSE
  `workflow.dialog` + `delivered`, route `POST /api/tray/workflow-dialog` (+ `pending` / `consume`:
  auth, validasi, consume-once), aksi menu tanpa window/thin client baru saat `delivered > 0`
  (termasuk daemon) dan fallback saat `delivered === 0`, guard wiring `WorkflowDialogHost` di shell.
- `test/tray-menu-safe.test.ts` — fix BG-11: tangga fallback `applyTrayMenu()` (menu lengkap → tanpa
  Workflows → menu inti → menyerah), pembuangan submenu/pemisah menggantung, dan guard wiring
  `window.ts` (`applyTrayMenu`, `scheduleSessionsPanel()`, daemon dilewati, tidak ada
  `ensureSessionsPanel()` di `createTray()`).
- `web/src/lib/tray-workflows.test.ts` — parsing payload `GET /api/tray/workflows` + permintaan
  dialog (`workflow.dialog` / `pending`), guard komponen panel (`TrayWorkflowList` +
  `WorkflowParamsDialog`) dan host dialog (`WorkflowDialogHost` dipasang di shell).
