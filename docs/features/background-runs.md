# Run chat yang tetap jalan saat window ditutup (REL-3 / BG-1…BG-5)

Menutup window Lullaby saat masih ada run chat berjalan **tidak** membunuh run itu. Window diparkir
atau disembunyikan ke tray, proses tetap hidup, dan langkah agent terus mengalir sampai run selesai
— lalu UI bisa menempel ulang (reattach) ke run itu saat aplikasi dibuka/di-reload.

Sebelumnya `close` selalu berakhir di `Deno.exit(0)` (`src/desktop/window.ts`), sehingga run yang
sedang memanggil model / menulis file ikut mati di tengah jalan.

BG-1…BG-4 membuat window **disembunyikan** di proses yang sama. BG-5 memisahkan prosesnya: daemon
menjalankan server tanpa window sama sekali, dan proses window menjadi **thin client** yang menempel
ke daemon itu — jadi Quit dari tray / `POST /quit?force=1` / Cmd+Q hanya menutup thin client, bukan
run.

Membuka aplikasi desktop (`deno task dev`, `open dist/Lullaby.app`) men-spawn daemon otomatis bila
belum ada instance hidup. `deno task start` (tanpa `Deno.BrowserWindow`) tetap in-process.

## Mode background (`chat_background_mode`)

| Mode         | Arti                                                            |
| ------------ | --------------------------------------------------------------- |
| `off`        | menutup window = keluar (`Deno.exit(0)`), run ikut mati         |
| `park`       | **default**: REL-3 — window di-`minimize()` (fallback `hide()`) |
| `background` | window di-`hide()` ke tray; tray yang memulihkannya             |

Bentuk efektifnya dihitung `chatBackgroundMode()` (`src/server/chat/background.ts`):

1. env `LULLABY_KEEP_RUNNING_ON_CLOSE=0` → `off` (selalu menang),
2. `keepRunningOnClose === false` (sakelar lama) → `off`,
3. `app_settings['chat_background_mode']` bila di-set, kalau tidak → `park`.

Setting disimpan lewat `PUT /api/settings/chat-tools` (`chatBackgroundMode`) dan langsung berlaku
tanpa restart (nilainya di-cache di modul, tidak lewat SQLite — lapisan desktop tidak boleh
menyentuh DB). `GET /api/settings/chat-tools` mengembalikan mode efektif.

Mode tidak lagi API-only: **Global Settings → Tools** punya kartu **"Saat aplikasi ditutup" / "When
the app is closed"** (`web/src/components/ChatToolsSettings.tsx`) berisi `Select`
(`id="chat-background-mode"`, `aria-label` `settings.tools.backgroundModeAria`) dengan pilihan
`park` (default), `background`, `off`, plus teks bantuan yang ikut berubah sesuai pilihan. Perubahan
langsung dikirim lewat `PUT /api/settings/chat-tools`, jadi tidak perlu restart. i18n key:
`settings.tools.backgroundTitle`, `settings.tools.backgroundDescription`,
`settings.tools.backgroundModeAria`, `settings.tools.backgroundMode.{off,park,background}` dan
`settings.tools.backgroundModeHint.{off,park,background}` di kamus
`web/src/lib/i18n/messages/{en,id}/background.ts`.

## Perilaku

| Aksi pengguna                   | Ada run aktif? | Mode                              | Yang terjadi                                          |
| ------------------------------- | -------------- | --------------------------------- | ----------------------------------------------------- |
| X di title bar / Cmd+W / Alt+F4 | tidak          | apa saja                          | proses keluar (`Deno.exit(0)`)                        |
| X di title bar / Cmd+W / Alt+F4 | **ya**         | `park`                            | window **minimize** (fallback `hide()`), proses hidup |
| X di title bar / Cmd+W / Alt+F4 | **ya**         | `background`                      | window **hide** ke tray, proses hidup                 |
| X di title bar / Cmd+W / Alt+F4 | **ya**         | `background`, tray tidak tersedia | fallback `park` (minimize)                            |
| `POST /quit`                    | ya             | `park`/`background`               | window diparkir/disembunyikan, bukan keluar           |
| `POST /quit?force=1`            | ya             | apa saja                          | tetap keluar (tombol "Quit anyway")                   |
| X di title bar (thin client)    | ya/tidak       | apa saja                          | hanya thin client keluar; daemon + run tetap hidup    |

Menu tray: **Show window**, **Running sessions (n)**, **Cancel all runs** (`cancelAllActiveRuns()`),
**Quit** (`Deno.exit(0)`).

Tray tidak ada di semua backend/OS: `Deno.Tray` dijaga `typeof` + `try/catch`, `trayId === 0`
(backend tanpa status area) dan ikon yang gagal dibaca dianggap "tray tidak tersedia" → aplikasi
**tidak** meng-`hide()` window dan jatuh ke `parkWindow()` (minimize), supaya tidak pernah ada
proses tanpa window yang bisa dipulihkan. Ikon dicari di `LULLABY_TRAY_ICON`,
`icons/lullaby-512.png` (relatif cwd), lalu relatif modul ini.

Selama window disembunyikan, `setInterval` 30 detik menyegarkan menu tray (sekaligus menjaga runtime
tetap hidup: window terakhir tersembunyi + tanpa async work = proses keluar).

## Single-instance (BG-3)

Karena window bisa hidup tanpa terlihat, membuka aplikasi lagi tidak boleh menjalankan server +
penulis SQLite kedua:

- setelah listen, `main.ts` menulis `<appData>/instance.json`
  (`{ pid, port, token, startedAt, daemon? }`, mode `0600` — berisi token sesi),
- saat start, `main.ts` membaca berkas itu **sebelum** `bootstrap()` (jangan buka DB): bila
  `GET /api/health` di port itu menjawab, proses baru memanggil `POST /api/instance/open-window`
  (auth `x-app-token`) supaya instance lama menampilkan window-nya, lalu keluar,
- BG-5: jawaban `{ ok: false }` berarti instance itu **tidak punya window** (daemon) → proses baru
  menjadi thin client (lihat bagian daemon),
- berkas basi (proses mati / port dipakai hal lain) dihapus dan start normal,
- berkas dihapus di `forceProcessExit()` (`src/desktop/window.ts`) — tetapi **tidak** oleh thin
  client (`setInstanceOwner(false)`): berkas itu milik daemon.

## Daemon headless & thin client (BG-5)

"Background" cara lama masih berarti window di-`hide()` di proses yang **sama**: Quit dari tray,
`POST /quit?force=1`, Cmd+Q, atau crash tetap membunuh run. BG-5 memisahkan server dari window:

```
open Lullaby.app         # proses window: spawn daemon detached, lalu jadi thin client
lullaby --daemon         # proses A (otomatis saat app dibuka): bootstrap + Deno.serve
                         #   + instance.json, TANPA window
lullaby                  # proses B: tidak listen apa pun → window memuat
                         #            http://127.0.0.1:<port> milik proses A
```

Alur:

1. `main.ts` membaca flag `--daemon` (atau env `LULLABY_DAEMON=1`) lewat `daemonRequested()`
   (`src/core/daemon.ts`) lalu memanggil `setDaemonMode(true)` (`src/desktop/window.ts`).
2. Mode daemon: `bootstrap()` + `Deno.serve` + `writeInstanceFile({ …, daemon: true })` tetap jalan,
   tetapi `createMainWindow()` **dilewati** (`if (!DAEMON) …`) dan lapisan desktop menolak
   membuat/mendaftarkan window aplikasi (`if (daemonMode) return null;` di `createMainWindow()`
   **dan** `createSecondaryWindow()`). Window startup implisit Deno tetap diadopsi lalu di-`hide()`
   (`hideDaemonStartupWindow()`), sesuai pola tray-only di docs. Hide daemon **tidak** men-navigate
   `about:blank` / resize: di runtime ini itu bisa menutup window terakhir dan proses keluar. Event
   `close` di-`preventDefault` supaya daemon tetap hidup.
3. Karena tidak ada window/tray yang menahan event loop, daemon menjalankan `startDaemonKeepAlive()`
   (`src/core/daemon.ts`): `setInterval` 30 detik yang menahan runtime tetap hidup **dan** menulis
   ulang `instance.json` bila berkasnya hilang.
4. Membuka aplikasi desktop saat tidak ada instance hidup men-spawn daemon
   (`startDaemonForAppOpen()` → `spawnDetachedDaemon()` + `waitForLiveInstance()`), lalu proses itu
   menjadi thin client. `--spawn-daemon` dan `--daemon` tetap tersedia. `deno task start` tidak
   men-spawn daemon (tidak ada window desktop).
5. Proses window (`lullaby` biasa) menemukan instance hidup tanpa window → `attachThinClient()`:
   `setAppAddress()` diarahkan ke alamat daemon (guard SSRF Menu API tetap memblok API aplikasi
   sendiri), `setInstanceOwner(false)`, lalu `createSecondaryWindow({ url })` membuka window ke
   `http://127.0.0.1:<port>/`. Proses ini **tidak** `bootstrap()`, **tidak** membuka SQLite,
   **tidak** `Deno.serve`.
6. Auth: thin client tidak punya server sendiri. Cookie `app_token` datang dari respons HTML daemon
   (mekanisme yang sama dengan window biasa), dan semua `/api/*` relatif otomatis menuju daemon
   karena origin window adalah alamat daemon.
7. Menutup window thin client menyembunyikan window ke tray dan **menjaga proses thin client** (ikon
   tray tetap terpasang). Daemon + run chat tetap hidup. Klik tray / Dock menampilkan window yang
   sama. Tray **Quit** mematikan thin client dan meminta daemon shutdown. `POST /quit` tanpa `force`
   tidak mematikan daemon; `POST /quit?force=1` mematikannya.
8. Daemon dimatikan lewat `POST /api/instance/shutdown` (auth `x-app-token`) — satu-satunya jalan
   resmi. `shutdownInstance()` (`src/core/daemon.ts`) memanggil endpoint itu lalu **menunggu**
   `/api/health` berhenti menjawab (`probeInstance()`), jadi "daemon basi" tetap terdeteksi oleh
   single-instance seperti biasa.

### Tray daemon (BG-7)

Tray BG-2 dibuat di dalam proses yang punya window (`attachWindow()` / `requestAppClose()`), jadi
daemon headless tidak punya apa pun untuk dipasangi tray: `lullaby --daemon` hidup tanpa indikator
visual dan satu-satunya cara menampilkan UI-nya adalah mengetik perintah di terminal. BG-7
(`LOCAL-CF4FE2`) memberi daemon tray sendiri, sehingga daemon bisa dilihat, ditampilkan, dan
dimatikan tanpa terminal.

Menu tray daemon (`handleDaemonTrayAction`) sama isinya dengan tray BG-2, tetapi aksinya berbeda
karena daemon tidak punya window:

| Menu                                       | Aksi di daemon                                                   |
| ------------------------------------------ | ---------------------------------------------------------------- |
| **Show window** / **Running sessions (n)** | `openThinClientWindow()` → `spawnDetachedThinClient()`           |
| **Cancel all runs**                        | `cancelAllChatRuns()` lalu menu di-refresh                       |
| **Quit**                                   | `forceProcessExit()` (hapus `instance.json` lalu `Deno.exit(0)`) |

Yang berubah:

- **Tray digeneralisasi.** `createTray(action)` kini menerima handler menu, dan
  `ensureTrayFor(action)` menjaga **satu tray per proses** — pemanggil pertama menentukan handler
  menunya, supaya `Deno.Tray` tidak pernah dibuat dua kali. `ensureTray(win)` tinggal pembungkus
  tipis untuk mode `background` (`ensureTrayFor((id) => handleTrayMenuAction(win, id))`).
- **`ensureDaemonTray()`** (export `src/desktop/window.ts`) hanya bekerja di mode daemon
  (`if (!daemonMode) return Promise.resolve(false)`), lalu memanggil
  `ensureTrayFor(handleDaemonTrayAction)`. Setelah tray ada, `startBackgroundKeepAlive()` dijalankan
  supaya jumlah "Running sessions (n)" di menu ikut segar — timer 30 detik itu sekaligus keepalive
  proses.
- **"Show window" men-spawn thin client, bukan `showWindow()`.** `showWindow()` butuh
  `Deno.BrowserWindow`, sedangkan daemon tidak boleh punya window
  (`createMainWindow()`/`createSecondaryWindow()` menolak di mode daemon). Jadi handler memanggil
  launcher thin client `spawnDetachedThinClient()` (`src/core/daemon.ts`), yang **disuntik** ke
  `src/desktop/window.ts` lewat `setThinClientLauncher()` dari `main.ts` — `window.ts` tidak boleh
  meng-import `core/daemon.ts` karena itu menghapus tipe `Deno.BrowserWindow` dari
  `deno check --desktop` (lihat tabel kendala type-check di `docs/features/desktop-window.md`):
  proses baru **tanpa** `--daemon` yang menemukan daemon hidup lewat `instance.json` lalu menempel
  ke `http://127.0.0.1:<port>` — persis alur thin client BG-5. Karena itu
  `thinClientSpawnArgs(execPath, mainModule, runtimeArgs)` menjadi satu sumber argumen (binary
  desktop → `[]`, `deno desktop --hmr` → `["--runtime", <dylib>]`, dev `deno` →
  `["run", "-A", <main.ts>]`), dan `daemonSpawnArgs()` disusun sebagai
  `[...thinClientSpawnArgs(...), "--daemon"]` sehingga keduanya tidak pernah berbeda soal
  entrypoint.
- **Tanpa tray, daemon tetap hidup.** Pembuatannya best-effort seperti tray mode `background`:
  `Deno.Tray` tidak ada, `trayId === 0` (backend tanpa status area), atau ikon gagal dibaca →
  `ensureDaemonTray()` mengembalikan `false` dan mencatat
  `console.warn("tray daemon tidak tersedia: ...")` (masuk `<appData>/daemon.log`). Daemon lalu
  dimatikan lewat `POST /api/instance/shutdown` seperti sebelumnya.
- **Notifikasi akhir run selalu dikirim.** `main.ts` memanggil `setWindowHidden(true)` saat start di
  mode daemon: daemon tidak pernah punya window terlihat, jadi `shouldNotifyRunEnd()` (BG-4) selalu
  `true` dan hasil run selalu masuk channel Global Settings → Notifications.

Wiring di `main.ts`: di blok `if (DAEMON)` setelah `writeInstanceFile(info)` +
`startDaemonKeepAlive(info)` ada `void ensureDaemonTray();` — tray dipasang setelah `instance.json`
tertulis, supaya **Show window** dari tray langsung menemukan alamat daemon. Test
`test/daemon-tray.test.ts` mengunci `thinClientSpawnArgs()`, guard `ensureDaemonTray()` (termasuk
"tidak pernah melempar" tanpa `Deno.Tray`), dan guard sumber untuk menu tray daemon + wiring
`main.ts`.

### Dock, badge, dan klik tray (BG-8)

BG-8 menyelaraskan tray/dock dengan docs <https://docs.deno.com/runtime/desktop/tray_and_dock/>
(salinan vendored `.agents/skills/deno-desktop/references/tray_and_dock.md`,
`last_modified:
2026-06-30` — mutakhir, tidak ada API drift):

- **Daemon tidak muncul di Dock.** `main.ts` memanggil `setDockVisible(false)` di blok `if (DAEMON)`
  setelah `void ensureDaemonTray()` dan mencatat hasilnya ke `daemon.log`
  (`daemon: ikon Dock disembunyikan { ok: true|false }`). Thin client tetap punya ikon Dock karena
  dia proses terpisah.
- **Klik tray.** `createTray()` memasang `click` → aksi yang sama dengan menu **Show window** dan
  `dblclick` → **Running sessions**. Setelah `attachPanel()`, klik tray dibiarkan ke runtime (toggle
  popover) supaya tidak sekaligus men-spawn window. Di daemon "show" berarti
  `openThinClientWindow()`, dibatasi `THIN_CLIENT_SPAWN_COOLDOWN_MS` (3 detik) dan PID thin client
  yang masih hidup; spawn yang gagal langsung mengizinkan percobaan berikutnya.
- **Badge & menu Dock.** `refreshTrayChrome()` — dipanggil timer 30 detik, saat window
  disembunyikan/ditampilkan, dan setelah **Cancel all runs** — menyegarkan menu tray **dan**
  `setDockBadge("n")` / `setDockMenu(...)` (badge dihapus dengan `null` saat 0 run). Proses daemon
  melewati bagian Dock karena ikonnya memang disembunyikan.
- **`reopen`.** Klik ikon Dock saat tidak ada window terlihat → `showMainWindow()` (daemon:
  `openThinClientWindow()`). Docs menegaskan perilaku bawaan "tampilkan window tersembunyi terakhir"
  ditelan runtime, jadi listener inilah yang memulihkan window mode `background`.
- **Bounce saat run selesai.** `notifyRunFinished()` (BG-4) memanggil `bounceDock()` tepat setelah
  gerbang `shouldNotifyRunEnd()`: bounce di macOS, flash di Windows, urgency hint di Linux. No-op di
  daemon / `deno run` (tanpa `Deno.dock`).
- **Ikon tray.** Urutan kandidat mengikuti docs: `LULLABY_TRAY_ICON` → `icons/tray-template.png`
  (22×22 siluet) → `icons/lullaby-512.png`; varian gelap lewat `LULLABY_TRAY_ICON_DARK` /
  `icons/tray-dark.png` (`setIconDark`). Path dicari di cwd, relatif modul, dan VFS binary
  (`deno desktop --include ./icons` di `deno task dev` / `desktop`). Hanya PNG 8-bit RGB/RGBA yang
  diterima; PNG indexed dilewati karena decode `NSImage` bisa `SIGBUS` (`src/desktop/tray-icon.ts`).
  Di macOS, PNG `setIcon` juga `SIGBUS` di laufey, jadi tray daemon memasang BMP 32-bit ke
  `NSStatusBarButton` (`src/desktop/tray-icon-mac.ts`). Menutup window thin client hanya `hide()`;
  ikon BMP diulang di daemon setelah hide dan setiap keepalive 30 detik. Windows/Linux tetap memakai
  `setIcon` / `setIconDark`.
- **Lifecycle.** `forceProcessExit()` memanggil `tray.destroy()` sebelum `Deno.exit(0)`.

Semua akses `Deno.dock` ada di `src/desktop/dock.ts` (cast longgar + `typeof` + `try/catch`), jadi
`deno check --desktop` tetap hijau dan `deno test` tidak menyentuh dock asli.

### Spawn detached

`spawnDetachedDaemon()` (`src/core/daemon.ts`) menjalankan
`new Deno.Command(Deno.execPath(), { args: ["--daemon"], detached: true })` dengan
stdin/stdout/stderr `null` (proses induk langsung keluar; daemon menulis lognya sendiri lewat
`installDaemonLog()`):

- binary desktop: `daemonSpawnArgs()` menghasilkan `["--daemon"]` (entrypoint tertanam di binary),
- dev (`deno run main.ts`): `Deno.execPath()` adalah binary `deno`, jadi argumennya
  `["run", "-A", <main.ts>, "--daemon"]`.

CLI: `lullaby --spawn-daemon` men-spawn daemon detached lalu keluar (menolak kalau sudah ada
instance hidup, karena daemon baru akan langsung keluar sendiri).

Membuka aplikasi desktop memakai spawn yang sama: proses window memanggil `spawnDetachedDaemon()`,
menunggu `waitForLiveInstance()` (timeout `DAEMON_READY_WAIT_MS`, 20 detik), lalu
`joinLiveInstance()`. Kalau daemon tidak siap, `stopSpawnedDaemon()` menghentikan PID itu dan
aplikasi jatuh ke start in-process supaya window tetap terbuka.

### Log daemon

Proses `detached` kehilangan stdout induknya, jadi `installDaemonLog()` menimpa
`console.log/warn/error/debug` dengan penulis berkas `<appData>/daemon.log` (mode `0600`, diputar ke
`daemon.log.1` setelah 2 MB). `src/core/logger.ts` memakai `console.*` tepat saat emit, jadi
`log.info()` dkk. ikut tertulis. Best-effort: gagal membuka berkas → console tetap apa adanya.

## Kebijakan & sumber kebenaran

- `src/server/chat/background.ts` — `chatBackgroundMode()`, `shouldKeepProcessAlive()`,
  `shouldBackgroundWindow()`, `cancelAllChatRuns()`.
- `shouldNotifyRunEnd()` (`background.ts`) — BG-4: `true` hanya bila mode **bukan** `off` **dan**
  window sedang tersembunyi; satu-satunya penentu apakah notifikasi akhir run dikirim.
- `setWindowHidden()` / `isWindowHidden()` (`background.ts`) — dilaporkan lapisan desktop
  (`src/desktop/window.ts`): `true` dari `parkWindow()`/`backgroundWindow()`, `false` dari
  `showWindow()`.
- `forceDeferReview()` (`background.ts`) — BG-4: mode `background` selalu menunda Review ke akhir
  run (`writeReviewMode: "before"` diabaikan).
- `activeRunCount()` (`src/server/chat/state.ts`) hanya menghitung run yang **benar-benar bekerja**:
  run yang menunggu persetujuan tulis (`pendingChanges`) atau sudah selesai tidak dihitung.
- Titik keputusan tunggal: `requestAppClose({ force })` di `src/desktop/window.ts`. Dipakai oleh
  event `close` OS, binding `windowControl: close` (title bar frameless), dan route `/quit`.
- `showMainWindow()` dipakai `POST /api/instance/open-window`.
- BG-5: `src/core/daemon.ts` — `parseDaemonFlag()`, `daemonRequested()`, `daemonSpawnArgs()`,
  `spawnDetachedDaemon()`, `installDaemonLog()`, `instanceUrl()`, `startDaemonKeepAlive()`,
  `shutdownInstance()`. Semua murni (tanpa `Deno.BrowserWindow`) sehingga bisa diuji `deno test`
  biasa.
- BG-5: `src/core/instance.ts` — `INSTANCE_SHUTDOWN_PATH`, `requestShutdown()`, dan
  `requestOpenWindow()` yang kini hanya `true` bila instance benar-benar menampilkan window
  (`{ ok: true }`).
- BG-5: `src/core/paths.ts` — `daemonLogPath()`.
- BG-5: `src/desktop/window.ts` — `setDaemonMode()` / `isDaemonMode()`, `setInstanceOwner()`,
  `createSecondaryWindow({ url })`, dan `attachWindowBindings()` (binding didaftarkan ulang per
  window).
- BG-7: `src/core/daemon.ts` — `thinClientSpawnArgs(execPath, mainModule)` (argumen thin client:
  kebalikan `--daemon`, dan `daemonSpawnArgs()` disusun darinya) serta `spawnDetachedThinClient()`
  (dipakai menu tray daemon **Show window**).
- BG-7: `src/desktop/window.ts` — `createTray(action)` / `ensureTrayFor(action)` ("satu tray per
  proses: pemanggil pertama menentukan handler menu"), `ensureDaemonTray()` (tray khusus daemon,
  `false` di luar mode daemon), `handleDaemonTrayAction()`, dan `openThinClientWindow()`.
- BG-7: `main.ts` — `void ensureDaemonTray()` di blok `if (DAEMON)` setelah
  `writeInstanceFile(info)` + `startDaemonKeepAlive(info)`, plus `setWindowHidden(true)` saat start
  agar notifikasi akhir run selalu dikirim.
- BG-8: `src/desktop/dock.ts` — `dockApi()`, `hasDock()`, `setDockVisible()`, `setDockBadge()`,
  `bounceDock()`, `setDockMenu()`, `installDockMenu()`, `onDockReopen()` (semua longgar: tanpa
  `Deno.dock` hasilnya `false`/no-op).
- BG-8: `src/desktop/window.ts` — `refreshTrayChrome()` (menu tray + badge/menu Dock),
  `installDockReopen()`, `installDockChrome()`, `destroyTray()`, `THIN_CLIENT_SPAWN_COOLDOWN_MS`;
  `main.ts` — `setDockVisible(false)` di blok `if (DAEMON)`; `src/server/chat/finish-notify.ts` —
  `bounceDock()` setelah gerbang `shouldNotifyRunEnd()`.

## Reattach: stream milik run, bukan milik koneksi

Langkah agent dulu hanya dikirim ke callback `emit` milik satu request NDJSON. Kalau koneksi itu
hilang (webview reload, devtools, window ditutup paksa), UI kehilangan seluruh riwayat langkah run
yang masih berjalan — dan tidak ada cara menempel kembali.

Sekarang setiap run punya `RunStream` (`src/server/chat/run-stream.ts`):

- `seq` monoton per run; `emitChatStep()` (`src/server/chat/steps.ts`) selalu menulis ke ring buffer
  **sebelum** mengirim ke klien,
- ring buffer dibatasi `MAX_RUN_STEPS = 400` dengan penanda `dropped`/`truncated` (pola sama dengan
  `TerminalRingBuffer`),
- run yang selesai atau dihapus diarsipkan 10 menit (`deleteRun()` → `archiveRunStream()`), jadi
  jawaban akhirnya tetap bisa diputar ulang.

Endpoint (`src/server/routes/chat-runs.ts`, dirangkai di `main.ts`):

| Method | Path                                                  | Fungsi                                                             |
| ------ | ----------------------------------------------------- | ------------------------------------------------------------------ |
| `GET`  | `/api/chat/runs/active`                               | ringkasan semua run aktif (dipakai badge UI)                       |
| `GET`  | `/api/projects/:id/chat/runs`                         | run aktif milik project (+ run `resumable` dari `chat_runs`, BG-6) |
| `GET`  | `/api/projects/:id/chat/runs/:runId`                  | snapshot: status, `lastSeq`, langkah terakhir, `result`            |
| `GET`  | `/api/projects/:id/chat/runs/:runId/stream?fromSeq=N` | NDJSON: `hello` → replay → live → `end`                            |
| `POST` | `/api/projects/:id/chat/runs/:runId/cancel`           | hentikan run (sama seperti `/chat/cancel`)                         |
| `POST` | `/api/projects/:id/chat/runs/:runId/resume`           | lanjutkan run `resumable` dari journal (BG-6)                      |

Frame stream memakai bentuk yang sama dengan `POST /chat` supaya klien bisa memakai parser yang
sama:

```json
{"type":"hello","runId":"…","sessionId":"…","lastSeq":12,"truncated":false,"finished":false}
{"type":"step","step":{"id":"…","seq":13,"kind":"tool","status":"running","title":"Menulis src/a.ts"}}
{"type":"end","result":{"status":"done","message":"…"},"lastSeq":20}
```

### Sisi UI (BG-1)

- `web/src/lib/chat-run-stream.ts` — helper murni: `pickRunningRun()` (run `running` milik session
  aktif; kalau sesi belum dipilih setelah reload → run `running` terbaru project) dan
  `parseChatRunFrame()`.
- `web/src/lib/chat-run-api.ts` — klien HTTP (`listChatRuns`, `streamChatRun`, `cancelChatRun`,
  `resumeChatRun`, `quitAppNow`).
- `web/src/lib/useChatRunStream.ts` — saat mount / project / sesi berubah dan panel chat terlihat:
  daftar run → buka stream `fromSeq=0` → frame `step` diumpan ke `mergeStep` (buffer per frame milik
  `ChatSidebar`), frame `end` → `resetSteps()` + transkrip dimuat ulang dari server. Koneksi
  dibatalkan saat unmount / ganti project / panel disembunyikan / stream `POST /chat` lokal aktif.
- `web/src/components/ChatBackgroundRunBanner.tsx` — banner di atas composer: "Run masih berjalan di
  background · N langkah" + **Hentikan run** + **Keluar sekarang** (`POST /quit?force=1`). i18n key
  `chat.backgroundRun.*`. Untuk run `resumable` (BG-6) banner yang sama menampilkan **Lanjutkan
  run**.

`POST /api/projects/:id/chat` tidak berubah: run tidak dibatalkan saat klien memutus koneksi, dan
langkahnya tidak hilang karena tersimpan di ring buffer run.

## Notifikasi akhir run (BG-4)

Run yang selesai saat tidak ada yang menonton dulu tidak memberi kabar apa pun. Sekarang hasilnya
dikirim ke channel notifikasi yang sudah ada (Global Settings → Notifications):

- `src/server/chat/finish-notify.ts` — `notifyRunFinished(run, result)` (pengirim, fire-and-forget)
  dan `runFinishedMessage(result, { projectName })` (teks murni, bisa diuji tanpa DB/jaringan).
- Dipanggil dari `src/server/chat/agent.ts` di `finishRun()` dan di blok `catch` (status `error`),
  jadi semua status akhir run ikut terkirim.

Kapan dikirim — ditentukan `shouldNotifyRunEnd()` (`src/server/chat/background.ts`): mode **bukan**
`off` **dan** window sedang tersembunyi.

| Mode                  | Window terlihat        | Window tersembunyi |
| --------------------- | ---------------------- | ------------------ |
| `off`                 | tidak dikirim          | tidak dikirim      |
| `park`                | tidak dikirim          | **dikirim**        |
| `background`          | tidak dikirim          | **dikirim**        |
| `daemon` (`--daemon`) | — (tidak punya window) | **dikirim**        |

Mode daemon **selalu** mengirim notifikasi: `main.ts` memanggil `setWindowHidden(true)` saat start
(BG-7), karena daemon tidak pernah punya window terlihat — tidak ada kondisi "window terlihat" yang
bisa membuat pengiriman dilewati.

"Window tersembunyi" dilaporkan lapisan desktop: `setWindowHidden(true)` dipanggil
`parkWindow()`/`backgroundWindow()`, `setWindowHidden(false)` dipanggil `showWindow()`
(`src/desktop/window.ts`). Jumlah subscriber stream **tidak** dipakai sebagai penanda — `hide()`
tidak memutus webview, jadi stream tetap menempel walau tak ada yang melihat layarnya.

Isi pesan (`runFinishedMessage()`, ringkasan jawaban dipotong 200 karakter):

| Status              | Teks                                       |
| ------------------- | ------------------------------------------ |
| `done`              | `✅ Chat selesai · <project>: <ringkasan>` |
| `error`             | `❌ Chat gagal · <project>: <error>`       |
| `cancelled`         | `⏹ Chat dihentikan · <project>`            |
| `approval_required` | `⏸ Chat menunggu persetujuan · <project>`  |

Tanpa nama project, `<project>` jatuh ke `project`.

Pengiriman memakai `broadcastNotification()` (baru) di `src/server/notifications/send.ts` →
**semua** channel aktif di Global Settings → Notifications (`enabled` + punya `webhookUrl`). Payload
notifikasi sekarang punya field opsional `event` (default `workflow.notification`), dan channel
`webhook` menerima `event: "chat.run.finished"` beserta `runId`, `projectId`, `projectName`. Channel
Discord tetap hanya `{ content }`.

Sifatnya **best-effort**: `notifyRunFinished()` tidak pernah melempar dan tidak ditunggu; kegagalan
satu channel hanya masuk log (`log.warn`), tidak menggagalkan atau memperlambat run.

Konsekuensi lain dari "tanpa penonton": `forceDeferReview()` (`background.ts`) dipakai di
`advance()` (`agent.ts`) sebagai
`deferReview = settings.writeReviewMode === "end" || forceDeferReview()`. Di mode `background`
pilihan `writeReviewMode: "before"` diabaikan — write langsung diterapkan lalu di-review di akhir,
supaya run bisa selesai tanpa ditunggui.

## Resume setelah crash (BG-6)

Run yang terputus karena proses mati (crash, `kill -9`, daemon dimatikan di tengah run) dulu hanya
menyisakan hunk Review: `rehydrateChatRuns()` → `markInterruptedChatRuns()` menandai run `running`
sebagai `interrupted`, dan riwayat langkahnya hilang bersama ring buffer memori. BG-6
(`LOCAL-487C4B`) menambahkan **journal langkah** + **re-entry loop** sehingga run seperti itu bisa
dilanjutkan.

### Yang di-journal

Setiap langkah agent ditulis ke tabel `chat_run_steps` (`src/db/db.ts`; skema:
[data-model.md](../data-model.md#chat_run_steps)), sinkron dengan frame yang di-publish
`run-stream.ts`:

| `type`         | Isi                                                              |
| -------------- | ---------------------------------------------------------------- |
| `step`         | frame `ChatStepEvent` — sumber replay ring buffer                |
| `turn`         | satu `ChatTurn` (percakapan)                                     |
| `tool_call`    | tool mulai dieksekusi (`tool_call_id` terisi)                    |
| `tool_result`  | tool selesai + hasilnya (baris `tool_call` yang sama, di-upsert) |
| `needs_review` | tool non-idempoten yang tidak diulang otomatis                   |

Konfigurasi run ikut disimpan di `chat_runs` lewat `ensureColumn` (`provider_id`, `model`, `mode`,
`skill_id`, `max_steps`, `temperature`), jadi re-entry tidak butuh request `POST /chat` aslinya.

### Aturan idempotency

- Satu baris per tool call (`UNIQUE (run_id, tool_call_id)`): step yang **sudah punya
  `tool_result`** di-skip saat resume — tool tidak dieksekusi dua kali.
- Tool **non-idempoten** — `write_terminal`, `create_ticket`, `sync_ticket`, `create_api_request`
  dkk — tidak pernah diulang otomatis: barisnya ditandai `needs_review`, hasilnya dilaporkan ke
  model dan ke UI (`ChatResponse.needsReview`
  - langkah `Butuh review: …` di stream), dan langkah itu harus dicek manual.
- tool tulis file (`write_file`/`edit_file`/`delete_file`) (semua `WRITE_TOOLS`) hanya diulang bila **hash** isi file di disk masih sama dengan hash sebelum eksekusi
  (file belum tersentuh); kalau isi di disk sudah sama dengan hasil tulis, langkah di-skip supaya
  tidak menulis dua kali.

### Re-entry, bootstrap, dan UI

- `resumeChatRun(runId)` (`src/server/chat/agent.ts`) memuat konfigurasi run + journal, menyusun
  ulang `turns`, lalu masuk lagi ke `advance()` dari langkah terakhir.
- Ring buffer run diisi ulang dari journal lebih dulu, jadi UI yang menempel (reattach BG-1) tetap
  menampilkan langkah lama — bukan mulai dari kosong.
- Bootstrap: run `running` yang prosesnya sudah mati ditandai **`resumable`** (bukan langsung
  `interrupted`), sehingga masih bisa dilanjutkan.
- Endpoint: `POST /api/projects/:id/chat/runs/:runId/resume` → `ChatResponse`
  (`done`/`approval_required`/`error`/`cancelled`); `404 run_not_found` bila run tidak ada,
  `409 run_already_running` bila run itu masih berjalan. `GET /api/projects/:id/chat/runs` ikut
  mengembalikan run `resumable` — dibaca dari `chat_runs`, bukan dari memory (jadi tetap ada setelah
  proses restart).
- UI: `ChatBackgroundRunBanner` menampilkan banner kuning "Run terhenti di tengah jalan · N langkah
  tersimpan" + tombol **Lanjutkan run** (berubah jadi "Melanjutkan…" saat diklik). Sumber datanya
  `useChatRunStream().resumable` (`pickResumableRun()` di `web/src/lib/chat-run-stream.ts`) dan
  `resumeChatRun()` (`web/src/lib/chat-run-api.ts`); setelah sukses hook menempel ke stream run yang
  kini berjalan. i18n key `chat.backgroundRun.resumableTitle`, `chat.backgroundRun.resumableHint`,
  `chat.backgroundRun.resume`, `chat.backgroundRun.resuming`
  (`web/src/lib/i18n/messages/{en,id}/chat.ts`).
- Journal tidak tumbuh selamanya: `pruneChatRunSteps(keepHours)` membuang step milik run yang sudah
  tidak ada di `chat_runs` dan lebih tua dari batas waktu, `deleteChatRun(runId)` ikut menghapus
  step-nya.

Batasan BG-6:

- Resume tetap butuh **proses ini hidup** — yang melanjutkan adalah server yang sama. Kalau run
  harus lanjut tanpa aplikasi sama sekali, itu wilayah BG-5 (daemon headless + `--spawn-daemon`).
- Run `interrupted` yang **tidak** punya konfigurasi provider (`provider_id` / `model` NULL, mis.
  baris lama sebelum BG-6) tidak bisa di-resume; hanya hunk Review-nya yang bisa dipakai.
- Tool non-idempoten yang ditandai `needs_review` tidak diulang otomatis dan tidak menghentikan run:
  hasilnya hanya dilaporkan (`needsReview`), jadi efek sampingnya tetap perlu diperiksa/dijalankan
  manual oleh user.

## Batasan

- `minimize()`/`hide()`/`show()` tidak terdokumentasi resmi di API `Deno.BrowserWindow`; semuanya
  dijaga `typeof` + `try/catch`.
- Mode `background` memakai `hide()` (bukan `win.close()` — programmatic close pernah SIGSEGV di
  macOS), jadi webview tetap hidup; memori tidak dilepas.
- Tray Linux butuh AppIndicator/KStatusNotifierItem; tanpa itu mode `background` otomatis jatuh ke
  `park`. Ikon tray dicari di disk dan di VFS `--include ./icons`; bila semua kandidat gagal, tray
  dianggap tidak tersedia (pakai `LULLABY_TRAY_ICON` untuk menunjuk berkas PNG sendiri).
- **Spike BG-5 lolos di macOS (Deno 2.9.8, `deno task desktop`).** Diverifikasi pada binary desktop
  `dist/Lullaby.app/Contents/MacOS/laufey_webview`: `--daemon` hidup tanpa window dan tetap hidup
  setelah shell peluncur keluar, `GET /api/health` di port dari `instance.json` menjawab
  `{ ok: true }` (runtime desktop memilih portnya sendiri, jadi port diambil dari `instance.json` —
  bukan `DENO_SERVE_ADDRESS` yang diset dari shell), proses tanpa flag menjadi thin client
  (`Lullaby thin client menempel ke daemon http://127.0.0.1:<port>/`, `window.json` tersimpan =
  window benar-benar dibuat), membunuh proses thin client tidak menyentuh daemon maupun
  `instance.json`, dan `POST /api/instance/shutdown` menghentikan daemon lalu menghapus
  `instance.json`. Mode daemon sekarang memanggil `hideDaemonStartupWindow()` supaya window startup
  implisit diadopsi lalu disembunyikan. Perilaku Windows/Linux masih perlu dicek di perangkat. Kalau
  salah satu platform gagal → batalkan BG-5 (kembali ke `park`/`background` + tray) dan catat
  batasannya di sini.
- Menutup thin client tidak menghentikan run, tetapi menutup **daemon** (Cmd+Q di terminalnya,
  `POST /api/instance/shutdown`, atau `POST /quit?force=1`) tetap mematikannya: run yang sedang
  berjalan ditandai `resumable` saat bootstrap berikutnya dan **bisa dilanjutkan** lewat tombol
  "Lanjutkan run" (BG-6) selama konfigurasi providernya tersimpan — tanpa itu (baris lama) run tetap
  `interrupted` dan tidak bisa di-resume.
- Membuka aplikasi desktop men-spawn daemon otomatis. Belum ada login item OS
  (launchd/systemd/Startup) maupun auto-shutdown saat idle: daemon tetap hidup setelah window
  ditutup sampai tray **Quit** / `POST /api/instance/shutdown`. BG-7 menambahkan tray daemon dengan
  **Show window** (men-spawn thin client) dan **Quit** (`forceProcessExit()`). Belum ada tombol UI
  di webview untuk men-spawn/mematikan daemon.
- Tray daemon juga best-effort: tanpa `Deno.Tray` / status area (Linux tanpa AppIndicator) / ikon
  yang gagal dibaca, `ensureDaemonTray()` mengembalikan `false` dan daemon berjalan tanpa indikator
  visual — jalan mematikannya tetap `POST /api/instance/shutdown` (atau `POST /quit?force=1`, atau
  `kill`). Sejak BG-8 daemon juga memanggil `setDockVisible(false)` (macOS: ikon Dock/Cmd-Tab
  hilang, docs pola "tray-only background app"); tanpa `Deno.dock` panggilan itu no-op dan tidak
  dicatat sebagai kegagalan.
- Thin client memakai cookie `app_token` dari respons HTML daemon; cookie berlaku per-host
  (`127.0.0.1`), bukan per-port, jadi window dari instance lain di mesin yang sama akan menimpa
  cookie itu saat halamannya dimuat.
- Run yang menunggu persetujuan tool saat tidak ada klien akan berhenti dengan `deny` setelah
  timeout izin 10 menit (`PERMISSION_TIMEOUT_MS`), bukan menggantung selamanya. Mode review `before`
  juga menunggu accept/reject tanpa penonton — pakai mode review `end` (default) untuk run yang
  ditinggal.
- Notifikasi akhir run **bukan** notifikasi OS/tray native: pesannya dikirim ke channel Global
  Settings → Notifications (Discord/webhook) dan **hanya** saat window tersembunyi
  (`shouldNotifyRunEnd()`), jadi run yang selesai sementara window terlihat tidak menghasilkan
  notifikasi apa pun.
- Mode `background` mengabaikan `writeReviewMode: "before"` (`forceDeferReview()`): write langsung
  diterapkan lalu di-review di akhir, karena tidak ada penonton yang bisa menyetujui hunk di tengah
  run.

## Verifikasi

```bash
deno task check                       # termasuk src/desktop/window.ts
deno test -A test/chat-run-stream.test.ts
deno test -A test/background-runs.test.ts   # termasuk shouldNotifyRunEnd, forceDeferReview, runFinishedMessage, flag --daemon, /api/instance/shutdown
deno test -A test/desktop-window.test.ts
deno test -A test/daemon-tray.test.ts        # BG-7: thinClientSpawnArgs + guard ensureDaemonTray/menu tray daemon
deno test -A test/desktop-dock.test.ts       # BG-8: dock.ts + guard setDockVisible/reopen/badge/bounce
npm --prefix web run test             # chat-run-stream.test.ts
```

Manual: set `chat_background_mode=background` (Global Settings → Tools → "Saat aplikasi ditutup",
atau `PUT /api/settings/chat-tools`) → mulai run panjang → tutup window → proses hidup + tray muncul
→ klik tray "Show window" (atau buka app lagi; instance kedua hanya menampilkan window) → langkah
baru tetap masuk → reload webview saat run berjalan → banner "Run masih berjalan" muncul dan langkah
lama diputar ulang → **Hentikan run** / **Keluar sekarang** / tray **Quit**.

Manual (BG-4): buka **Global Settings → Tools**, ganti mode di kartu "Saat aplikasi ditutup" (mis.
`park` → `background`) → pastikan teks bantuan di bawah `Select` ikut berubah dan nilainya tersimpan
tanpa restart → isi minimal satu channel aktif di **Global Settings → Notifications** → mulai run
panjang → tutup window (diparkir/di-hide) → saat run selesai, channel menerima
`✅ Chat selesai · <project>: …` (webhook: `event: "chat.run.finished"`) → klik tray "Show window" →
jalankan run lain **tanpa** menutup window → tidak ada notifikasi yang dikirim. Pada mode daemon
(`--daemon`) langkah "tanpa menutup window" tidak relevan: `setWindowHidden(true)` dipanggil saat
start, jadi notifikasi akhir run **selalu** dikirim.

Manual (BG-6, resume setelah crash):

1. mulai run panjang di mode Build → matikan proses paksa (`kill -9` pada proses window/daemon) di
   tengah run,
2. buka aplikasi lagi →
   `sqlite3 <appData>/data.db "select type, seq, tool_call_id from chat_run_steps where run_id = '<runId>' order by seq"`
   menunjukkan baris `step`, `turn`, `tool_call`, dan `tool_result` untuk tiap tool call, dan
   `select status from chat_runs where id = '<runId>'` = `resumable`,
3. banner kuning "Run terhenti di tengah jalan · N langkah tersimpan" + tombol **Lanjutkan run**
   muncul di atas composer,
4. klik **Lanjutkan run** → `POST /api/projects/:id/chat/runs/:runId/resume` → langkah lama tampil
   ulang (replay dari journal, bukan mulai dari kosong) dan run lanjut sampai `done`,
5. cek file yang sudah ditulis sebelum crash tidak ditulis dua kali (mtime / `git diff`), dan tool
   non-idempoten (`write_terminal`) yang terputus tampil sebagai langkah `needs_review`, tidak
   dijalankan ulang otomatis.

Manual (BG-5, setelah spike di atas lolos):

```bash
open ./dist/Lullaby.app                           # spawn daemon otomatis + window thin client
# atau manual: lullaby --daemon / lullaby --spawn-daemon
TOKEN=$(python3 -c 'import json,sys;print(json.load(open("<appData>/instance.json"))["token"])')
PORT=$(python3 -c 'import json;print(json.load(open("<appData>/instance.json"))["port"])')
python3 -c 'import json;print(json.load(open("<appData>/instance.json")).get("daemon"))'  # True
curl -s -H "x-app-token: $TOKEN" http://127.0.0.1:$PORT/api/health   # {"ok":true,...}
open ./dist/Lullaby.app                           # tanpa flag → thin client menempel ke daemon
```

1. window terbuka tanpa proses server kedua (`instance.json` tidak berubah pid),
2. mulai run chat panjang → tutup window / Cmd+Q → proses daemon **masih hidup** (`curl /api/health`
   tetap menjawab) dan run berlanjut sampai selesai (`<appData>/daemon.log` mencatat langkahnya),
3. `lullaby` lagi → window menempel ke daemon yang sama dan menempel ulang ke run yang sedang
   berjalan,
4. `curl -X POST -H "x-app-token: $TOKEN" http://127.0.0.1:$PORT/api/instance/shutdown` → daemon
   berhenti, `instance.json` hilang, `curl /api/health` gagal konek,
5. matikan daemon paksa (`kill -9`) → jalankan `lullaby` → berkas basi dihapus dan aplikasi start
   normal (single-instance tidak tertipu berkas basi).

Manual (BG-7, tray daemon):

1. `lullaby --daemon` → ikon tray muncul dengan menu **Show window**, **Running sessions (n)**,
   **Cancel all runs**, **Quit** (di Linux butuh AppIndicator; tanpa itu `<appData>/daemon.log`
   mencatat `tray daemon tidak tersedia: ...` dan daemon tetap hidup),
2. klik tray **Show window** → proses thin client **baru** muncul dan menempel ke daemon yang sama
   (`instance.json` tidak berubah pid, `daemon.log` mencatat
   `thin client di-spawn dari tray daemon`),
3. mulai run chat dari window itu → jumlah di **Running sessions (n)** ikut naik (disusun ulang
   timer 30 detik) → klik **Cancel all runs** → run berhenti dan menu kembali menunjukkan 0,
4. klik tray **Quit** → daemon mati, `<appData>/instance.json` hilang, dan `curl /api/health` gagal
   konek (sama seperti `POST /api/instance/shutdown`),
5. jalankan run lain di mode daemon tanpa membuka window → notifikasi akhir run tetap terkirim
   (daemon selalu `setWindowHidden(true)`).

Manual (BG-8, dock & klik tray):

1. `lullaby --daemon` di macOS → tidak ada ikon Dock/Cmd-Tab, tetapi ikon tray tetap muncul
   (`<appData>/daemon.log` mencatat `daemon: ikon Dock disembunyikan { ok: true }`),
2. klik **kiri** ikon tray (tanpa membuka menu) → thin client terbuka; klik beruntun dalam 3 detik
   diabaikan (`thin client baru saja dibuka: klik diabaikan`),
3. mode `chat_background_mode=background`: tutup window saat ada run → badge ikon Dock menunjukkan
   jumlah run; klik ikon Dock saat tidak ada window terlihat → window muncul lagi (`reopen`),
4. biarkan run selesai saat window tersembunyi → ikon Dock memantul (`bounceDock()`) bersamaan
   dengan notifikasi BG-4,
5. tray **Quit** / `/quit?force=1` → ikon tray hilang (dilepas `tray.destroy()`) dan `instance.json`
   terhapus.

## Terkait

- `docs/features/chat-agent.md` — loop agent, Review, approval.
- `docs/features/desktop-window.md` — siklus hidup window, `Deno.exit`, chrome.
- `docs/api.md` — daftar endpoint HTTP.
