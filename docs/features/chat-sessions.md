# Sesi chat: kelola & hapus banyak (bulk delete)

Sesi chat (`chat_sessions`) dikelola dari **tab Sesi** di sidebar kanan, sejajar dengan
tab **Chat**. Dari situ pengguna bisa mencari sesi, membuka sesi, menghapus satu baris,
dan menghapus **beberapa sesi sekaligus**.

## Alur (UI: `ChatSessionsMenu` di `ChatSidebar`)

1. Tombol **Chat** di title bar (`web/src/components/TitleBar.tsx`) membuka/menutup
   sidebar kanan. Di sidebar, tab **Chat** / **Sesi** (`role="tablist"`) mengganti isi
   panel. Tab Sesi merender `ChatSessionsMenu`.
2. Isi panel Sesi:
   - grup tombol **Chat** / **Agent** (sesi Cursor/Antigravity; lihat
     [cli-sessions.md](cli-sessions.md)),
   - header: judul, badge jumlah sesi (`{count} sesi`), dan **Chat baru**,
   - input **Cari sesi…** (filter judul/id, case-insensitive),
   - daftar sesi dikelompokkan **Hari ini / Kemarin / Lebih lama** dalam
     `<details>` yang bisa dilipat; **Lebih lama** tertutup kecuali sedang mencari,
   - tiap baris: checkbox, judul (klik untuk membuka di tab Chat), badge **Cursor**
     (sesi hasil mirror), badge **Terbuka**, waktu ringkas, dan tombol hapus
     per baris,
   - footer: **Pilih semua / Kosongkan pilihan** (hanya menyentuh baris yang terlihat oleh
     filter); tombol **Hapus {count} sesi** muncul setelah ada pilihan.
3. Semua penghapusan (satu baris maupun banyak) memakai satu jalur: konfirmasi → `POST
   /api/projects/:id/chat/sessions/bulk-delete` body `{ sessionIds: string[] }`. Baris yang
   terhapus langsung dibuang dari daftar lokal, dan `ChatSidebar` memuat ulang pemilih sesi.
4. Menutup sidebar membersihkan filter + pilihan (buka lagi = mulai bersih).

Helper murni daftar sesi (filter, toggle seleksi, pilih semua, prune id hilang, grup
waktu, format waktu) ada di `web/src/lib/chat-sessions-list.ts` supaya bisa diuji
tanpa React.

Perintah palette **Kelola sesi chat dan agent** membuka sidebar kanan pada tab Sesi
(tampilan Agent).

## Server

| Lapisan | Berkas |
| --- | --- |
| Query + transaksi | `src/db/chat-sessions-bulk.ts` → `deleteChatSessions(projectId, ids)` |
| Route | `src/server/routes/chat-sessions.ts` → `POST /api/projects/:id/chat/sessions/bulk-delete` (modul mandiri, dirangkai di `main.ts` sebelum router inti) |
| Klien | `web/src/lib/api.ts` → `api.deleteChatSessions(projectId, sessionIds)` |
| UI | `web/src/components/chat/ChatSessionsMenu.tsx` (dipasang di tab Sesi `ChatSidebar`) |
| Helper | `web/src/lib/chat-sessions-list.ts` |
| Alias lama | `web/src/components/chat/ChatSessionsManager.tsx` (re-export, `@deprecated`) |

Aturan:

- **Satu transaksi**: semua sesi terhapus, atau tidak sama sekali (gagal di tengah → rollback).
- **Kepemilikan**: hanya sesi milik `projectId` yang dihapus; id milik project lain diabaikan
  (tidak error, tidak dihitung di `deleted`) sehingga endpoint tidak bisa dipakai menghapus data
  project lain dengan menebak id.
- **Maks 200 sesi** per permintaan (`invalid_input` bila lebih).
- Id duplikat / kosong dinormalisasi; daftar kosong menjawab `{ ok: true, deleted: 0, sessionIds: [] }`.
- Event `chat.sessions_deleted` dicatat ke tabel `events` bila ada sesi terhapus.
- Ikut terhapus per sesi: `chat_messages`, `chat_runs` + journal `chat_run_steps` (supaya tidak ada
  run `resumable`/`review` yatim yang membuka banner "Lanjutkan run" untuk sesi yang sudah tidak
  ada), lalu `chat_sessions`.
- Sesi Cursor: trigger `chat_sessions_hide_cursor_agent` (`src/db/chat-tombstones.ts`) otomatis
  mencatat tombstone, jadi agent yang sama tidak di-mirror ulang pada refresh berikutnya.

## i18n

Key `chat.sidebar.tab.*` / `chat.sessions.manage*` / `count` / `searchPlaceholder` / `searchAria` /
`searchEmpty` / `selectAll` / `clearSelection` / `selectOne` / `selectedCount` / `deleteSelected` /
`deleteOneAria` / `deleteOneConfirm` / `deleteManyConfirm` / `deleting` / `manageEmpty` /
`manageFailed` / `currentBadge` ada di `web/src/lib/i18n/messages/{en,id}/chat.ts`.

## Test

- `test/chat-sessions-bulk-delete.test.ts` — hapus banyak sesi ikut menghapus pesan, run, dan
  journal; sesi lain + project lain tidak tersentuh; id duplikat / kosong / tidak dikenal dan
  daftar kosong tidak error.
- `web/src/lib/chat-sessions-menu.test.ts` — helper filter/seleksi, guard panel tab Sesi
  (bukan dialog/dropdown), title bar hanya toggle Chat, footer composer bersih dari tombol lama,
  kunci i18n ada di kedua bahasa.
