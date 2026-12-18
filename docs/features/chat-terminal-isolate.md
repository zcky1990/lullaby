# Chat terminal isolate activity (`LOCAL-67BE3F`)

Isolate terminal milik satu chat session (`src/server/chat/terminal-isolate.ts`) adalah proses
sekali-pakai milik AI, terpisah dari sesi terminal pengguna (`src/server/terminal-sessions.ts`).
Dokumen ini menjelaskan bagaimana pengguna **melihat** apa yang terjadi di isolate tersebut.

## Ringkasan UX

- Tombol ikon terminal di header chat sidebar membuka panel **Isolate terminal AI** (overlay di
  dalam chat sidebar). Panel tidak menambah tab baru dan tidak mengubah shell.
- Panel diberi label jelas: judul "Isolate terminal AI", badge **Hanya-baca**, dan subjudul
  "Isolate milik sesi chat ini — terpisah dari terminal Anda sendiri."
- **Read-only**: tidak ada input, tidak memakai xterm, dan tidak memanggil endpoint tulis apa pun.
  Semua output dirender sebagai `<pre>`; panel menandai dirinya `data-readonly="true"` +
  `aria-readonly="true"`.
- Tiap perintah menampilkan: baris perintah, pelaku (**AI**), waktu mulai, exit code, durasi, cwd,
  status (Berjalan / Selesai / Gagal / Timeout / Dibatalkan / Error / Ditolak), dan output.
- Output **live** muncul selama perintah berjalan (event SSE), lalu status akhir + output final
  setelah selesai — tanpa refresh manual.
- State kosong dibedakan: belum ada sesi chat, belum ada isolate, atau isolate siap tetapi belum ada
  perintah.

## Alur data

1. Panel dibuka → `GET /api/projects/:id/chat/sessions/:sid/terminal-commands?limit=`
   (`src/server/routes/chat-terminal.ts`) mengembalikan `{ sessionId, isolate, retention, commands }`.
   `commands[].actor` selalu `"ai"` (satu-satunya penulis tabel `chat_terminal_commands`).
2. Selama panel terbuka, UI berlangganan event SSE lewat `useEventSubscription` (satu koneksi
   `/api/events` milik `EventsProvider`):
   - `chat.terminal.command_started` — perintah mulai (`commandId`, `command`, `cwd`, `isolateId`,
     `startedAt`),
   - `chat.terminal.output` — potongan stdout/stderr (`commandId`, `stream`, `text`),
   - `chat.terminal.command_finished` — status akhir, exit code, durasi, output final.

   Ketiganya dipublikasikan `runTerminalCommandTool` (`src/server/chat/terminal-tools.ts`);
   perintah yang ditolak gate izin tetap disiarkan sebagai `command_finished` berstatus `rejected`.
3. Penggabungan snapshot + event ada di modul murni `web/src/lib/chat-isolate-activity.ts`
   (`normalizeIsolateActivity`, `mergeIsolateSnapshot`, `applyIsolateEvent`) supaya bisa diuji tanpa
   DOM. Event sesi lain diabaikan; snapshot yang datang terlambat tidak menghapus perintah yang
   sudah masuk lewat event.
4. Komponen: `web/src/components/chat/ChatIsolateActivity.tsx`
   (`ChatIsolateActivity` = kontainer fetch + event, `ChatIsolateActivityView` = presentasional).
   Klien HTTP: `web/src/lib/chat-terminal-api.ts`. Teks UI: domain i18n `terminal.isolate.*`.

## Retensi

- Maksimal **200 perintah per sesi** (`CHAT_TERMINAL_COMMAND_RETENTION` di
  `src/db/chat-terminal.ts`); perintah paling lama dibuang saat perintah baru dicatat.
- Output per perintah dipotong ekornya di server (`MAX_COMMAND_OUTPUT_CHARS` = 60.000 karakter,
  `src/server/chat/terminal-isolate.ts`) dan di tampilan (`MAX_DISPLAY_OUTPUT_CHARS` = 20.000).
  Bila terpotong, UI menandai "Output dipotong mengikuti retensi isolate."
- Menghapus sesi chat menghapus riwayat perintahnya (`ON DELETE CASCADE`).

## Test

- `test/chat-terminal-activity.test.ts` — end-to-end: perintah dari tool AI
  `run_terminal_command` menyiarkan event live + terbaca lewat route, lalu view-model menampilkan
  perintah itu; penolakan akses tetap tampil sebagai perintah `rejected`; retensi 200 perintah.
- `web/src/lib/chat-isolate-activity.test.ts` — reducer snapshot/event, state kosong, retensi.
- `web/src/lib/chat-isolate-activity-view.test.ts` — komponen dirender dengan
  `renderToStaticMarkup` (tidak ada input, label AI/exit code/output tampil, semua state kosong).
