# Salin jawaban chat & blok kode (tanpa block-select)

Sebelumnya menyalin satu jawaban assistant berarti block-select manual dari awal sampai
akhir — merepotkan pada jawaban panjang (streaming, banyak blok kode, langkah tool) karena
pengguna harus scroll sambil menahan seleksi.

## Perilaku sekarang

| Lokasi | Komponen | Yang disalin |
| --- | --- | --- |
| Setiap jawaban assistant (footer pesan) | `CopyButton` di `ChatMessageItem` (`web/src/components/chat/ChatMessageList.tsx`) | `entry.content` **mentah** (Markdown asli), bukan hasil render |
| Setiap blok kode Markdown (pojok kanan atas, muncul saat hover/focus) | `pre` override di `web/src/components/MarkdownView.tsx` | isi blok kode saja (teks hast dari `node`) |

- Tombol memberi umpan balik singkat: `chat.message.copied` ("Tersalin") /
  `chat.message.codeCopied` ("Kode tersalin"), dan `chat.message.copyFailed`
  ("Gagal menyalin") bila kedua jalur gagal. Umpan balik kembali ke label normal setelah ±1,6 s.
- Label diambil dari i18n (`chat.message.copy`, `chat.message.copyCode`) sehingga ikut bahasa
  antarmuka (lihat [i18n](i18n.md)).
- Tombol **disabled** saat teks kosong, dan `aria-label`/`title` selalu berisi status terkini.
- Tombol blok kode hanya tampil saat hover/focus agar tidak menutupi kode; keyboard: Tab ke
  tombol → otomatis terlihat (`focus-within:opacity-100`).

## Clipboard & fallback

`web/src/lib/clipboard.ts` → `copyText(text): Promise<boolean>`:

1. `navigator.clipboard.writeText` bila tersedia (secure context).
2. Fallback `document.execCommand("copy")` lewat `<textarea>` sementara — aplikasi desktop
   dan akses via `http://<host>` bukan secure context, sehingga `writeText` bisa tidak ada
   atau ditolak. Seleksi pengguna dikembalikan setelah copy.
3. `false` bila teks kosong atau kedua jalur gagal (UI menampilkan pesan gagal, bukan diam).

## Catatan performa

`CopyButton` hanya memakai state lokal (`copied`/`failed`), jadi klik salin **tidak** memicu
render ulang transkrip: `ChatMessageItem` tetap `memo` dengan props primitif (PERF-2, lihat
[chat-thinking.md](chat-thinking.md)). Tidak ada dependensi baru.

Guard: `web/src/lib/clipboard.test.ts` menguji jalur `clipboard`, fallback `execCommand`,
penolakan teks kosong, serta memastikan tombol salin tetap ada di pesan assistant dan blok
kode.

Arah sebaliknya — menyalin seleksi dari tab editor lalu paste **ke** chat — diringkas jadi
`file.ts:1-10`; lihat [chat-compact-paste.md](chat-compact-paste.md).
