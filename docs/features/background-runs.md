# Run chat yang tetap jalan saat window ditutup (REL-3)

Sejak REL-3, menutup window Lullaby saat masih ada run chat berjalan **tidak**
membunuh run itu. Window diparkir (minimize), proses tetap hidup, dan langkah
agent terus mengalir sampai run selesai.

Sebelumnya `close` selalu berakhir di `Deno.exit(0)`
(`src/desktop/window.ts`), sehingga run yang sedang memanggil model / menulis
file ikut mati di tengah jalan.

## Perilaku

| Aksi pengguna | Ada run aktif? | Yang terjadi |
| --- | --- | --- |
| X di title bar / Cmd+W / Alt+F4 | tidak | proses keluar seperti biasa (`Deno.exit(0)`) |
| X di title bar / Cmd+W / Alt+F4 | **ya** | window **minimize** (fallback `hide()`), proses tetap hidup, run lanjut |
| `POST /quit` | ya | sama: window diparkir, bukan keluar |
| `POST /quit?force=1` | ya | tetap keluar (dipakai tombol "Quit anyway") |
| `LULLABY_KEEP_RUNNING_ON_CLOSE=0` | ya | perilaku lama: selalu keluar |

Karena webview hanya di-minimize (tidak dihancurkan), stream NDJSON
`POST /api/projects/:id/chat` tetap terbuka dan UI terus menampilkan langkah baru
begitu window dipulihkan dari taskbar/Dock. **Tidak ada perubahan UI yang
dibutuhkan untuk kasus ini.**

Jika runtime tidak punya `minimize()`, `hide()` dipakai. Kalau keduanya tidak
tersedia, aplikasi memilih keluar (lebih baik daripada meninggalkan proses tanpa
window yang tidak bisa dipulihkan).

## Kebijakan & sumber kebenaran

- `src/server/chat/background.ts` — `shouldKeepProcessAlive()`:
  `keepRunningOnClose && activeRunCount() > 0`.
- `activeRunCount()` (`src/server/chat/state.ts`) hanya menghitung run yang
  **benar-benar bekerja**: run yang menunggu persetujuan tulis (`pendingChanges`)
  atau sudah selesai tidak dihitung, karena menutup window tidak menghentikan
  apa pun di sana (datanya sudah dipersist ke `chat_runs`).
- Titik keputusan tunggal: `requestAppClose({ force })` di
  `src/desktop/window.ts`. Dipakai oleh event `close` OS, binding
  `windowControl: close` (title bar frameless), dan route `/quit`.
- Lapisan desktop tidak menyentuh SQLite: `bootstrap()` membaca
  `app_settings['chat_keep_running_on_close']` sekali, lalu menyimpannya di
  cache modul. Global Settings (`PUT /api/settings/chat-tools` dengan
  `keepRunningOnClose`) memperbarui cache itu langsung (tanpa restart).
- Override env `LULLABY_KEEP_RUNNING_ON_CLOSE` selalu menang atas setting.

## Reattach: stream milik run, bukan milik koneksi

Masalah kedua yang diselesaikan: langkah agent dulu hanya dikirim ke callback
`emit` milik satu request NDJSON. Kalau koneksi itu hilang (webview reload,
devtools, window ditutup paksa), UI kehilangan seluruh riwayat langkah run yang
masih berjalan — dan tidak ada cara menempel kembali.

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

`POST /api/projects/:id/chat` tidak berubah: run tidak lagi dibatalkan saat
klien memutus koneksi (perilaku ini memang sudah ada), dan sekarang langkahnya
tidak hilang karena tersimpan di ring buffer run.

## Batasan

- `minimize()` tidak terdokumentasi resmi di API `Deno.BrowserWindow`; dijaga
  `typeof` + `try/catch`, dengan `hide()` sebagai fallback.
- Belum ada tray icon: window yang di-`hide()` (fallback saat `minimize()` tidak
  ada) dipulihkan lewat Dock/taskbar. Tray + "Quit" eksplisit adalah follow-up.
- Replay langkah **belum** di-wire ke `ChatSidebar`: setelah webview reload, UI
  belum otomatis menempel ke `/chat/runs/:runId/stream`. Datanya sudah tersedia
  di API.
- Run yang menunggu persetujuan tool saat tidak ada klien akan berhenti dengan
  `deny` setelah timeout izin 10 menit (`PERMISSION_TIMEOUT_MS`), bukan
  menggantung selamanya.
- Proses tetap hidup berarti SQLite tetap ditulis satu proses; tidak ada mode
  daemon terpisah.

## Verifikasi

```bash
deno task check                       # termasuk src/desktop/window.ts
deno test -A test/chat-run-stream.test.ts
deno test -A test/desktop-window.test.ts
```

Manual: mulai run panjang → tutup window (X) → window minimize, proses hidup →
pulihkan window → langkah baru tetap masuk; lalu `POST /quit?force=1` untuk
keluar.

## Terkait

- `docs/features/chat-agent.md` — loop agent, Review, approval.
- `docs/features/desktop-window.md` — siklus hidup window, `Deno.exit`, chrome.
- `docs/api.md` — daftar endpoint HTTP.
