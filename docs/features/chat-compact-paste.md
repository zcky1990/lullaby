# Seleksi ringkas dari tab editor ke chat (`file.ts:1-10`)

Memblok baris 1–10 di tab editor lalu mengirimkannya ke chat dulu menempelkan **10 baris
kode** ke kotak pesan dan transkrip. Untuk pertanyaan singkat ("kenapa ini error?") chat jadi
panjang dan sulit dibaca.

Sekarang keduanya — paste maupun shortcut `Cmd/Ctrl+L` — diringkas menjadi satu referensi:
`src/file-a.ts:1-10`. Isi kode tetap dikirim ke model sebagai lampiran teks, jadi jawaban tetap
konteks-lengkap.

## Perilaku

| Langkah | Hasil |
| --- | --- |
| Block baris 1–10 di tab editor (`Tab A`), `Cmd/Ctrl+L` | **Tanpa dialog**: chat langsung terbuka, composer menerima token `src/file-a.ts:1-10` + satu chip lampiran bernama sama. Kursor siap di akhir composer untuk mengetik pertanyaan |
| Block baris 1–10, `Cmd/Ctrl+C` lalu `Cmd/Ctrl+V` di composer | Composer menerima token yang sama + chip lampiran (jalur paste) |
| Kirim pesan | Transkrip menampilkan chip + token (bukan 10 baris kode); model menerima blok `--- Seleksi: src/file-a.ts:1-10 ---` berisi kode persis yang diblok |
| `Shift+Ctrl/Cmd+V` (Shift+Paste) | **Opt-out**: teks mentah ditempel seperti biasa |
| Seleksi tanpa file/baris (preview markdown, seleksi DOM) | `Cmd/Ctrl+L` membuka dialog "Add to chat" seperti sebelumnya (perlu prompt) |
| Seleksi satu baris | Label `src/file-a.ts:7` |
| Multi-kursor / seleksi ganda | Tidak diringkas (rentang tidak tunggal), paste mentah |

- Pencocokan membandingkan isi clipboard dengan **seleksi editor yang sedang aktif** setelah
  normalisasi `CRLF/CR → LF`, spasi di ujung baris, dan newline di tepi — jadi salinan dari
  Windows tetap cocok. Tidak perlu menangkap event `copy` (Monaco bisa memakai Clipboard API
  yang tidak memicu event DOM).
- Karena yang dibandingkan adalah seleksi aktif, blok yang dipilih harus masih sama seperti saat
  disalin. Kalau seleksi di editor sudah berubah (klik baris lain, `Esc`), paste kembali mentah —
  tidak ada referensi yang salah.
- Bila kuota lampiran (`6` per pesan) sudah penuh dan snippet belum terlampir, paste jatuh kembali
  ke teks mentah supaya kode tidak hilang tanpa jejak.
- Chip lampiran bisa dihapus (`×`) bila pengguna hanya ingin menyebut path tanpa mengirim kodenya.

## Implementasi

| File | Peran |
| --- | --- |
| `web/src/lib/editor-snippet.ts` | `matchEditorSnippet` (cocokkan clipboard ↔ seleksi aktif), `planAutoAddToChat` (jalur `Cmd/Ctrl+L`), `snippetLabel`, `insertSnippetToken`, batas `MAX_SNIPPET_CHARS` (400k) |
| `web/src/lib/selection-to-chat.ts` | `SelectionSnapshot` membawa `path`/`startLine`/`endLine`; `listSelectionSnapshots()` untuk pencocokan |
| `web/src/components/MonacoViewer.tsx` | Provider seleksi melaporkan path + rentang baris (+ guard multi-kursor) |
| `web/src/components/AddToChatDialog.tsx` | Seam shortcut: kalau seleksi bisa diringkas → dispatch `ADD_TO_CHAT_EVENT` + `requestChatOpen()` lalu tutup (dialog tidak dirender, chunk dialog tidak diunduh). StrictMode-safe lewat sidik aksi terakhir |
| `web/src/components/ChatSidebar.tsx` | `onPaste` composer: kalau cocok → sisipkan label + lampiran teks; listener `ADD_TO_CHAT_EVENT` menempelkan token sebagai teks composer + chip lampiran |

Catatan soal seam `Cmd/Ctrl+L`: handler shortcut-nya ada di `web/src/App.tsx` (70 KB, hanya ditulis
lewat script ber-anchor), jadi keputusan "langsung vs dialog" ditaruh di lazy wrapper
`components/AddToChatDialog.tsx`. App tetap mengirim seleksi aktif sebagai props; wrapper yang
menyimpulkan apakah perlu dialog. Bila `App.tsx` nanti diedit langsung, logika ini bisa dipindah
ke handler tanpa mengubah modul lain.

Server tidak perlu diubah: lampiran teks sudah diteruskan ke model oleh `attachmentText()`
(`src/server/chat/llm.ts`) dengan judul `--- <name> ---`, sehingga nama
`Seleksi: src/file-a.ts:1-10` sekaligus memberi tahu model file dan rentang barisnya. Lihat juga
[chat-agent.md](chat-agent.md).

## Catatan performa

Fitur ini tidak menambah dependensi dan tidak menyentuh jalur render transkrip: pencocokan hanya
jalan sekali saat `paste`/shortcut (bukan per ketikan), dan hasilnya hanya mengubah state
`input`/`attachments` milik composer. `ChatMessageItem` tetap `memo` (PERF-2). Jalur `Cmd/Ctrl+L`
bahkan melewati unduhan chunk dialog karena implementasinya tidak dirender saat auto-add.

Guard: `web/src/lib/editor-snippet.test.ts` menguji normalisasi clipboard, pencocokan kandidat
seleksi, `planAutoAddToChat` (termasuk fallback ke dialog), label, penyisipan token (spasi +
caret), batas ukuran, serta kontrak UI (Monaco melaporkan rentang baris, composer menyisipkan
token, Shift+Paste tetap mentah, wrapper `Cmd/Ctrl+L` tidak merender dialog). Terkait:
[chat-copy.md](chat-copy.md) untuk menyalin jawaban assistant.
