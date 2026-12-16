# Run chat yang tetap jalan saat window ditutup (REL-3 / BG-1…BG-4)

Menutup window Lullaby saat masih ada run chat berjalan **tidak** membunuh run
itu. Window diparkir atau disembunyikan ke tray, proses tetap hidup, dan langkah
agent terus mengalir sampai run selesai — lalu UI bisa menempel ulang (reattach)
ke run itu saat aplikasi dibuka/di-reload.

Sebelumnya `close` selalu berakhir di `Deno.exit(0)`
(`src/desktop/window.ts`), sehingga run yang sedang memanggil model / menulis
file ikut mati di tengah jalan.

## Mode background (`chat_background_mode`)

| Mode | Arti |
| --- | --- |
| `off` | menutup window = keluar (`Deno.exit(0)`), run ikut mati |
| `park` | **default**: REL-3 — window di-`minimize()` (fallback `hide()`) |
| `background` | window di-`hide()` ke tray; tray yang memulihkannya |

Bentuk efektifnya dihitung `chatBackgroundMode()`
(`src/server/chat/background.ts`):

1. env `LULLABY_KEEP_RUNNING_ON_CLOSE=0` → `off` (selalu menang),
2. `keepRunningOnClose === false` (sakelar lama) → `off`,
3. `app_settings['chat_background_mode']` bila di-set, kalau tidak → `park`.

Setting disimpan lewat `PUT /api/settings/chat-tools` (`chatBackgroundMode`) dan
langsung berlaku tanpa restart (nilainya di-cache di modul, tidak lewat SQLite —
lapisan desktop tidak boleh menyentuh DB). `GET /api/settings/chat-tools`
mengembalikan mode efektif.

Mode tidak lagi API-only: **Global Settings → Tools** punya kartu **"Saat aplikasi
ditutup" / "When the app is closed"** (`web/src/components/ChatToolsSettings.tsx`)
berisi `Select` (`id="chat-background-mode"`, `aria-label`
`settings.tools.backgroundModeAria`) dengan pilihan `park` (default),
`background`, `off`, plus teks bantuan yang ikut berubah sesuai pilihan. Perubahan
langsung dikirim lewat `PUT /api/settings/chat-tools`, jadi tidak perlu restart.
i18n key: `settings.tools.backgroundTitle`,
`settings.tools.backgroundDescription`, `settings.tools.backgroundModeAria`,
`settings.tools.backgroundMode.{off,park,background}` dan
`settings.tools.backgroundModeHint.{off,park,background}` di kamus
`web/src/lib/i18n/messages/{en,id}/background.ts`.

## Perilaku

| Aksi pengguna | Ada run aktif? | Mode | Yang terjadi |
| --- | --- | --- | --- |
| X di title bar / Cmd+W / Alt+F4 | tidak | apa saja | proses keluar (`Deno.exit(0)`) |
| X di title bar / Cmd+W / Alt+F4 | **ya** | `park` | window **minimize** (fallback `hide()`), proses hidup |
| X di title bar / Cmd+W / Alt+F4 | **ya** | `background` | window **hide** ke tray, proses hidup |
| X di title bar / Cmd+W / Alt+F4 | **ya** | `background`, tray tidak tersedia | fallback `park` (minimize) |
| `POST /quit` | ya | `park`/`background` | window diparkir/disembunyikan, bukan keluar |
| `POST /quit?force=1` | ya | apa saja | tetap keluar (tombol "Quit anyway") |

Menu tray: **Show window**, **Running sessions (n)**, **Cancel all runs**
(`cancelAllActiveRuns()`), **Quit** (`Deno.exit(0)`).

Tray tidak ada di semua backend/OS: `Deno.Tray` dijaga `typeof` + `try/catch`,
`trayId === 0` (backend tanpa status area) dan ikon yang gagal dibaca dianggap
"tray tidak tersedia" → aplikasi **tidak** meng-`hide()` window dan jatuh ke
`parkWindow()` (minimize), supaya tidak pernah ada proses tanpa window yang bisa
dipulihkan. Ikon dicari di `LULLABY_TRAY_ICON`, `icons/lullaby-512.png`
(relatif cwd), lalu relatif modul ini.

Selama window disembunyikan, `setInterval` 30 detik menyegarkan menu tray
(sekaligus menjaga runtime tetap hidup: window terakhir tersembunyi + tanpa async
work = proses keluar).

## Single-instance (BG-3)

Karena window bisa hidup tanpa terlihat, membuka aplikasi lagi tidak boleh
menjalankan server + penulis SQLite kedua:

- setelah listen, `main.ts` menulis `<appData>/instance.json`
  (`{ pid, port, token, startedAt }`, mode `0600` — berisi token sesi),
- saat start, `main.ts` membaca berkas itu **sebelum** `bootstrap()` (jangan buka
  DB): bila `GET /api/health` di port itu menjawab, proses baru memanggil
  `POST /api/instance/open-window` (auth `x-app-token`) supaya instance lama
  menampilkan window-nya, lalu keluar,
- berkas basi (proses mati / port dipakai hal lain) dihapus dan start normal,
- berkas dihapus di `forceProcessExit()` (`src/desktop/window.ts`).

## Kebijakan & sumber kebenaran

- `src/server/chat/background.ts` — `chatBackgroundMode()`,
  `shouldKeepProcessAlive()`, `shouldBackgroundWindow()`, `cancelAllChatRuns()`.
- `shouldNotifyRunEnd()` (`background.ts`) — BG-4: `true` hanya bila mode **bukan**
  `off` **dan** window sedang tersembunyi; satu-satunya penentu apakah notifikasi
  akhir run dikirim.
- `setWindowHidden()` / `isWindowHidden()` (`background.ts`) — dilaporkan lapisan
  desktop (`src/desktop/window.ts`): `true` dari `parkWindow()`/`backgroundWindow()`,
  `false` dari `showWindow()`.
- `forceDeferReview()` (`background.ts`) — BG-4: mode `background` selalu menunda
  Review ke akhir run (`writeReviewMode: "before"` diabaikan).
- `activeRunCount()` (`src/server/chat/state.ts`) hanya menghitung run yang
  **benar-benar bekerja**: run yang menunggu persetujuan tulis (`pendingChanges`)
  atau sudah selesai tidak dihitung.
- Titik keputusan tunggal: `requestAppClose({ force })` di
  `src/desktop/window.ts`. Dipakai oleh event `close` OS, binding
  `windowControl: close` (title bar frameless), dan route `/quit`.
- `showMainWindow()` dipakai `POST /api/instance/open-window`.

## Reattach: stream milik run, bukan milik koneksi

Langkah agent dulu hanya dikirim ke callback `emit` milik satu request NDJSON.
Kalau koneksi itu hilang (webview reload, devtools, window ditutup paksa), UI
kehilangan seluruh riwayat langkah run yang masih berjalan — dan tidak ada cara
menempel kembali.

Sekarang setiap run punya `RunStream` (`src/server/chat/run-stream.ts`):

- `seq` monoton per run; `emitChatStep()` (`src/server/chat/steps.ts`) selalu
  menulis ke ring buffer **sebelum** mengirim ke klien,
- ring buffer dibatasi `MAX_RUN_STEPS = 400` dengan penanda `dropped`/`truncated`
  (pola sama dengan `TerminalRingBuffer`),
- run yang selesai atau dihapus diarsipkan 10 menit (`deleteRun()` →
  `archiveRunStream()`), jadi jawaban akhirnya tetap bisa diputar ulang.

Endpoint (`src/server/routes/chat-runs.ts`, dirangkai di `main.ts`):

| Method | Path | Fungsi |
| --- | --- | --- |
| `GET` | `/api/chat/runs/active` | ringkasan semua run aktif (dipakai badge UI) |
| `GET` | `/api/projects/:id/chat/runs` | run aktif milik project |
| `GET` | `/api/projects/:id/chat/runs/:runId` | snapshot: status, `lastSeq`, langkah terakhir, `result` |
| `GET` | `/api/projects/:id/chat/runs/:runId/stream?fromSeq=N` | NDJSON: `hello` → replay → live → `end` |
| `POST` | `/api/projects/:id/chat/runs/:runId/cancel` | hentikan run (sama seperti `/chat/cancel`) |

Frame stream memakai bentuk yang sama dengan `POST /chat` supaya klien bisa
memakai parser yang sama:

```json
{"type":"hello","runId":"…","sessionId":"…","lastSeq":12,"truncated":false,"finished":false}
{"type":"step","step":{"id":"…","seq":13,"kind":"tool","status":"running","title":"Menulis src/a.ts"}}
{"type":"end","result":{"status":"done","message":"…"},"lastSeq":20}
```

### Sisi UI (BG-1)

- `web/src/lib/chat-run-stream.ts` — helper murni: `pickRunningRun()` (run
  `running` milik session aktif; kalau sesi belum dipilih setelah reload → run
  `running` terbaru project) dan `parseChatRunFrame()`.
- `web/src/lib/chat-run-api.ts` — klien HTTP (`listChatRuns`, `streamChatRun`,
  `cancelChatRun`, `quitAppNow`).
- `web/src/lib/useChatRunStream.ts` — saat mount / project / sesi berubah dan
  panel chat terlihat: daftar run → buka stream `fromSeq=0` → frame `step` diumpan
  ke `mergeStep` (buffer per frame milik `ChatSidebar`), frame `end` →
  `resetSteps()` + transkrip dimuat ulang dari server. Koneksi dibatalkan saat
  unmount / ganti project / panel disembunyikan / stream `POST /chat` lokal aktif.
- `web/src/components/ChatBackgroundRunBanner.tsx` — banner di atas composer:
  "Run masih berjalan di background · N langkah" + **Hentikan run** +
  **Keluar sekarang** (`POST /quit?force=1`). i18n key `chat.backgroundRun.*`.

`POST /api/projects/:id/chat` tidak berubah: run tidak dibatalkan saat klien
memutus koneksi, dan langkahnya tidak hilang karena tersimpan di ring buffer run.

## Notifikasi akhir run (BG-4)

Run yang selesai saat tidak ada yang menonton dulu tidak memberi kabar apa pun.
Sekarang hasilnya dikirim ke channel notifikasi yang sudah ada
(Global Settings → Notifications):

- `src/server/chat/finish-notify.ts` — `notifyRunFinished(run, result)` (pengirim,
  fire-and-forget) dan `runFinishedMessage(result, { projectName })` (teks murni,
  bisa diuji tanpa DB/jaringan).
- Dipanggil dari `src/server/chat/agent.ts` di `finishRun()` dan di blok `catch`
  (status `error`), jadi semua status akhir run ikut terkirim.

Kapan dikirim — ditentukan `shouldNotifyRunEnd()`
(`src/server/chat/background.ts`): mode **bukan** `off` **dan** window sedang
tersembunyi.

| Mode | Window terlihat | Window tersembunyi |
| --- | --- | --- |
| `off` | tidak dikirim | tidak dikirim |
| `park` | tidak dikirim | **dikirim** |
| `background` | tidak dikirim | **dikirim** |

"Window tersembunyi" dilaporkan lapisan desktop: `setWindowHidden(true)` dipanggil
`parkWindow()`/`backgroundWindow()`, `setWindowHidden(false)` dipanggil
`showWindow()` (`src/desktop/window.ts`). Jumlah subscriber stream **tidak** dipakai
sebagai penanda — `hide()` tidak memutus webview, jadi stream tetap menempel walau
tak ada yang melihat layarnya.

Isi pesan (`runFinishedMessage()`, ringkasan jawaban dipotong 200 karakter):

| Status | Teks |
| --- | --- |
| `done` | `✅ Chat selesai · <project>: <ringkasan>` |
| `error` | `❌ Chat gagal · <project>: <error>` |
| `cancelled` | `⏹ Chat dihentikan · <project>` |
| `approval_required` | `⏸ Chat menunggu persetujuan · <project>` |

Tanpa nama project, `<project>` jatuh ke `project`.

Pengiriman memakai `broadcastNotification()` (baru) di
`src/server/notifications/send.ts` → **semua** channel aktif di Global Settings →
Notifications (`enabled` + punya `webhookUrl`). Payload notifikasi sekarang punya
field opsional `event` (default `workflow.notification`), dan channel `webhook`
menerima `event: "chat.run.finished"` beserta `runId`, `projectId`, `projectName`.
Channel Discord tetap hanya `{ content }`.

Sifatnya **best-effort**: `notifyRunFinished()` tidak pernah melempar dan tidak
ditunggu; kegagalan satu channel hanya masuk log (`log.warn`), tidak menggagalkan
atau memperlambat run.

Konsekuensi lain dari "tanpa penonton": `forceDeferReview()` (`background.ts`)
dipakai di `advance()` (`agent.ts`) sebagai
`deferReview = settings.writeReviewMode === "end" || forceDeferReview()`. Di mode
`background` pilihan `writeReviewMode: "before"` diabaikan — write langsung
diterapkan lalu di-review di akhir, supaya run bisa selesai tanpa ditunggui.

## Batasan

- `minimize()`/`hide()`/`show()` tidak terdokumentasi resmi di API
  `Deno.BrowserWindow`; semuanya dijaga `typeof` + `try/catch`.
- Mode `background` memakai `hide()` (bukan `win.close()` — programmatic close
  pernah SIGSEGV di macOS), jadi webview tetap hidup; memori tidak dilepas.
- Tray Linux butuh AppIndicator/KStatusNotifierItem; tanpa itu mode `background`
  otomatis jatuh ke `park`. Ikon tray dicari di disk, sehingga pada build yang
  tidak menyertakan folder `icons/` tray dianggap tidak tersedia (pakai
  `LULLABY_TRAY_ICON` untuk menunjuk berkas PNG sendiri).
- Belum ada mode daemon: quit total (`Cmd+Q`, `Quit` tray, `POST /quit?force=1`)
  tetap mematikan proses, dan crash membiarkan run `running` ditandai
  `interrupted` saat bootstrap berikutnya (tidak di-resume).
- Run yang menunggu persetujuan tool saat tidak ada klien akan berhenti dengan
  `deny` setelah timeout izin 10 menit (`PERMISSION_TIMEOUT_MS`), bukan
  menggantung selamanya. Mode review `before` juga menunggu accept/reject tanpa
  penonton — pakai mode review `end` (default) untuk run yang ditinggal.
- Notifikasi akhir run **bukan** notifikasi OS/tray native: pesannya dikirim ke
  channel Global Settings → Notifications (Discord/webhook) dan **hanya** saat
  window tersembunyi (`shouldNotifyRunEnd()`), jadi run yang selesai sementara
  window terlihat tidak menghasilkan notifikasi apa pun.
- Mode `background` mengabaikan `writeReviewMode: "before"` (`forceDeferReview()`):
  write langsung diterapkan lalu di-review di akhir, karena tidak ada penonton yang
  bisa menyetujui hunk di tengah run.

## Verifikasi

```bash
deno task check                       # termasuk src/desktop/window.ts
deno test -A test/chat-run-stream.test.ts
deno test -A test/background-runs.test.ts   # termasuk shouldNotifyRunEnd, forceDeferReview, runFinishedMessage
deno test -A test/desktop-window.test.ts
npm --prefix web run test             # chat-run-stream.test.ts
```

Manual: set `chat_background_mode=background` (Global Settings → Tools →
"Saat aplikasi ditutup", atau `PUT /api/settings/chat-tools`) →
mulai run panjang → tutup window → proses hidup + tray muncul → klik tray
"Show window" (atau buka app lagi; instance kedua hanya menampilkan window) →
langkah baru tetap masuk → reload webview saat run berjalan → banner
"Run masih berjalan" muncul dan langkah lama diputar ulang → **Hentikan run** /
**Keluar sekarang** / tray **Quit**.

Manual (BG-4): buka **Global Settings → Tools**, ganti mode di kartu "Saat aplikasi
ditutup" (mis. `park` → `background`) → pastikan teks bantuan di bawah `Select`
ikut berubah dan nilainya tersimpan tanpa restart → isi minimal satu channel aktif
di **Global Settings → Notifications** → mulai run panjang → tutup window
(diparkir/di-hide) → saat run selesai, channel menerima
`✅ Chat selesai · <project>: …` (webhook: `event: "chat.run.finished"`) → klik tray
"Show window" → jalankan run lain **tanpa** menutup window → tidak ada notifikasi
yang dikirim.

## Terkait

- `docs/features/chat-agent.md` — loop agent, Review, approval.
- `docs/features/desktop-window.md` — siklus hidup window, `Deno.exit`, chrome.
- `docs/api.md` — daftar endpoint HTTP.
