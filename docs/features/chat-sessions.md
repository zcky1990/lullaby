# Sesi chat: kelola & hapus banyak (bulk delete)

Sesi chat (`chat_sessions`) sebelumnya hanya bisa dihapus satu per satu lewat tombol
sampah di header `ChatSidebar` (`DELETE /api/projects/:id/chat/sessions/:sid`). Fitur ini
menambahkan pengelolaan sesi lewat **satu menu** (bukan dialog) di title bar: cari sesi,
hapus satu baris, dan hapus **beberapa sesi sekaligus**.

## Alur (UI: `ChatSessionsMenu`)

1. Kontrol **Chat** di **title bar** (`web/src/components/TitleBar.tsx`) digabung dengan menu
   sesi: tombol kiri (`MessageSquare`) membuka/menutup panel chat, panah (`ChevronDown`)
   membuka dropdown sesi (`DropdownMenu` shadcn). Keduanya satu `ButtonGroup`. Isi panel
   memakai komponen shadcn: `ToggleGroup`, `InputGroup`, `Checkbox`, `Item`, `Empty`,
   `Alert`, `Separator`.
2. Isi panel:
   - grup tombol **Chat** / **Agent** (sesi Cursor/Antigravity; lihat
     [cli-sessions.md](cli-sessions.md)),
   - header: judul + badge jumlah sesi (`{count} sesi`),
   - input **Cari sesi…** (filter judul/id, case-insensitive),
   - daftar sesi: checkbox, judul, badge **Cursor** (sesi hasil mirror), badge **Terbuka**
     (hanya bila id sesi aktif diketahui pemanggil), waktu `updated_at`, dan tombol hapus
     per baris,
   - footer: **Pilih semua / Kosongkan pilihan** (hanya menyentuh baris yang terlihat oleh
     filter) + `{count} dipilih` + **Hapus {count} sesi**.
3. Semua penghapusan (satu baris maupun banyak) memakai satu jalur: konfirmasi → `POST
   /api/projects/:id/chat/sessions/bulk-delete` body `{ sessionIds: string[] }`. Baris yang
   terhapus langsung dibuang dari daftar lokal (tanpa reload penuh).
4. Menutup menu membersihkan filter + pilihan (buka lagi = mulai bersih).

Helper murni daftar sesi (filter, toggle seleksi, pilih semua, prune id hilang, format
waktu) ada di `web/src/lib/chat-sessions-list.ts` supaya bisa diuji tanpa React.

## Server

| Lapisan | Berkas |
| --- | --- |
| Query + transaksi | `src/db/chat-sessions-bulk.ts` → `deleteChatSessions(projectId, ids)` |
| Route | `src/server/routes/chat-sessions.ts` → `POST /api/projects/:id/chat/sessions/bulk-delete` (modul mandiri, dirangkai di `main.ts` sebelum router inti) |
| Klien | `web/src/lib/api.ts` → `api.deleteChatSessions(projectId, sessionIds)` |
| UI | `web/src/components/chat/ChatSessionsMenu.tsx` (trigger di `web/src/components/TitleBar.tsx`) |
| Helper | `web/src/lib/chat-sessions-list.ts` |
| Alias lama | `web/src/components/chat/ChatSessionsManager.tsx` (re-export, `@deprecated`) |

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

Key `chat.sessions.manage*` / `count` / `searchPlaceholder` / `searchAria` / `searchEmpty` /
`selectAll` / `clearSelection` / `selectOne` / `selectedCount` / `deleteSelected` /
`deleteOneAria` / `deleteOneConfirm` / `deleteManyConfirm` / `deleting` / `manageEmpty` /
`manageFailed` / `currentBadge` ada di `web/src/lib/i18n/messages/{en,id}/chat.ts`.

## Batasan yang masih diketahui

`web/src/components/ChatSidebar.tsx` (±62 KB) melebihi batas baca tool agen (±50.000 karakter),
jadi berkas itu belum bisa disunting. Konsekuensinya:

- Tombol sampah **hapus sesi tunggal** di header `ChatSidebar` masih ada (belum diganti tombol
  menu seperti yang direncanakan di `LOCAL-70286C`).
- `ChatSessionsMenu` di title bar belum tahu sesi mana yang sedang terbuka (badge **Terbuka**
  hanya muncul bila pemanggil mengirim `currentSessionId`), sehingga menghapus sesi yang sedang
  terbuka tidak menutup transkrip di sidebar.
- Setelah hapus banyak dari menu, dropdown pemilih sesi di `ChatSidebar` belum ikut memuat ulang
  (`refreshSessions()`), jadi id yang sudah terhapus masih tampil sampai refresh berikutnya
  (setiap kirim chat / ganti project) dan menjawab `404 session_not_found` bila dipilih.

Perbaikan tuntasnya: ganti tombol sampah header `ChatSidebar` dengan
`<ChatSessionsMenu projectId={projectId} currentSessionId={sessionId} variant="header"
onDeleted={() => void refreshSessions()} />` — seluruh bahannya sudah tersedia di komponen.

## Test

- `test/chat-sessions-bulk-delete.test.ts` — hapus banyak sesi ikut menghapus pesan, run, dan
  journal; sesi lain + project lain tidak tersentuh; id duplikat / kosong / tidak dikenal dan
  daftar kosong tidak error.
- `web/src/lib/chat-sessions-menu.test.ts` — helper filter/seleksi, guard menu (dropdown, bukan
  dialog), kontrol Chat+sesi di title bar antara Focus dan Settings, footer composer bersih dari tombol lama,
  kunci i18n ada di kedua bahasa.
