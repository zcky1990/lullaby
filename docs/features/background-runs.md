# Run chat yang tetap jalan saat window ditutup (REL-3 / BG-1…BG-3)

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
- Notifikasi OS saat run background selesai belum ada.

## Verifikasi

```bash
deno task check                       # termasuk src/desktop/window.ts
deno test -A test/chat-run-stream.test.ts
deno test -A test/background-runs.test.ts
deno test -A test/desktop-window.test.ts
npm --prefix web run test             # chat-run-stream.test.ts
```

Manual: set `chat_background_mode=background` (PUT /api/settings/chat-tools) →
mulai run panjang → tutup window → proses hidup + tray muncul → klik tray
"Show window" (atau buka app lagi; instance kedua hanya menampilkan window) →
langkah baru tetap masuk → reload webview saat run berjalan → banner
"Run masih berjalan" muncul dan langkah lama diputar ulang → **Hentikan run** /
**Keluar sekarang** / tray **Quit**.

## Terkait

- `docs/features/chat-agent.md` — loop agent, Review, approval.
- `docs/features/desktop-window.md` — siklus hidup window, `Deno.exit`, chrome.
- `docs/api.md` — daftar endpoint HTTP.
