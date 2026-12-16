# Sesi chat: hapus banyak sekaligus (bulk delete)

Sesi chat (`chat_sessions`) sebelumnya hanya bisa dihapus satu per satu lewat tombol
sampah di header `ChatSidebar` (`DELETE /api/projects/:id/chat/sessions/:sid`). Fitur ini
menambahkan penghapusan **beberapa sesi sekaligus**.

## Alur

1. Tombol **Kelola sesi** (`ChatSessionsManager`) membuka dialog berisi daftar sesi project
   dengan checkbox, tombol **Pilih semua / Kosongkan pilihan**, dan penghitung `{count} dipilih`.
   Sesi yang sedang terbuka ditandai badge **Terbuka**; sesi hasil mirror Cursor diberi badge
   **Cursor**.
2. **Hapus {count} sesi** → konfirmasi (`confirm`) → `POST /api/projects/:id/chat/sessions/bulk-delete`
   body `{ sessionIds: string[] }`.
3. Respons `{ ok, deleted, sessionIds }`; daftar di dialog langsung memuat ulang.

## Server

| Lapisan | Berkas |
| --- | --- |
| Query + transaksi | `src/db/chat-sessions-bulk.ts` → `deleteChatSessions(projectId, ids)` |
| Route | `src/server/routes/chat-sessions.ts` → `POST /api/projects/:id/chat/sessions/bulk-delete` (modul mandiri, dirangkai di `main.ts` sebelum router inti) |
| Klien | `web/src/lib/api.ts` → `api.deleteChatSessions(projectId, sessionIds)` |
| UI | `web/src/components/chat/ChatSessionsManager.tsx` |

Aturan:

- **Satu transaksi**: semua sesi terhapus, atau tidak sama sekali (gagal di tengah → rollback).
- **Kepemilikan**: hanya sesi milik `projectId` yang dihapus; id milik project lain diabaikan
  (tidak error, tidak dihitung di `deleted`) sehingga endpoint tidak bisa dipakai menghapus data
  project lain dengan menebak id.
- **Maks 200 sesi** per permintaan (`invalid_input` bila lebih).
- Id duplikat / kosong dinormalisasi; daftar kosong menjawab `{ ok: true, deleted: 0, sessionIds: [] }`.
- Ikon `chat.sessions_deleted` dicatat ke tabel `events` bila ada sesi terhapus.
- Ikut terhapus per sesi: `chat_messages`, `chat_runs` + journal `chat_run_steps` (supaya tidak ada
  run `resumable`/`review` yatim yang membuka banner "Lanjutkan run" untuk sesi yang sudah tidak
  ada), lalu `chat_sessions`.
- Sesi Cursor: trigger `chat_sessions_hide_cursor_agent` (`src/db/chat-tombstones.ts`) otomatis
  mencatat tombstone, jadi agent yang sama tidak di-mirror ulang pada refresh berikutnya.

## i18n

Key `chat.sessions.manage*` / `selectAll` / `clearSelection` / `selectedCount` / `deleteSelected` /
`deleteManyConfirm` / `deleting` / `manageEmpty` / `manageFailed` / `currentBadge` ada di
`web/src/lib/i18n/messages/{en,id}/chat.ts`.

## Catatan pemasangan (batasan tool)

`ChatSidebar.tsx` berukuran ±62 KB — melebihi batas baca tool agen (±50.000 karakter), sehingga
tidak bisa disunting utuh tanpa memecah file. Karena itu dialog **Kelola sesi** dipasang dari
`ChatBackgroundRunBanner` (komponen kecil yang sudah dirender di footer composer `ChatSidebar`).

Konsekuensi yang diketahui: daftar sesi milik `ChatSidebar` (dropdown pemilih sesi) belum ikut
memuat ulang setelah bulk delete — daftar itu baru segar pada refresh berikutnya (setiap kirim chat
atau ganti project). Bila user memilih id yang sudah dihapus, server menjawab `404 session_not_found`
dan sidebar menampilkan pesan error. Perbaikan tuntas: pindahkan tombol ke header sesi di
`ChatSidebar` dan panggil `refreshSessions()` setelah `onDeleted`.

## Test

`test/chat-sessions-bulk-delete.test.ts`

- hapus banyak sesi → pesan, run, dan journal ikut hilang; sesi lain + project lain tidak tersentuh,
- id duplikat / kosong / tidak dikenal dan daftar kosong tidak error.
