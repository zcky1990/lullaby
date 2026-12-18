# @ Context Mention di composer chat (NEXT-3)

Menyertakan file, dokumen, tiket, diff git, diagnostics, atau request Menu API ke prompt sebelumnya
harus lewat drag-and-drop atau tombol lampiran. Sekarang cukup mengetik `@` di composer.

## Perilaku

| Yang diketik       | Popover                                                                   | Dipilih → hasil                                                                |
| ------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `@`                | 6 kategori: `@file:`, `@doc:`, `@ticket:`, `@git:`, `@problems:`, `@api:` | kategori disisipkan ke teks (`@file:`) lalu popover menampilkan daftar itemnya |
| `@file:src/ser`    | fuzzy path dari indeks workspace (`api.listFileIndex`)                    | chip `@file src/server/...`                                                    |
| `@doc:plan`        | dokumen lokal + remote (docmost/notion/confluence yang terkonfigurasi)    | chip `@doc plan.md`                                                            |
| `@ticket:6ebb`     | tiket lokal + remote (`api.listTickets`)                                  | chip `@ticket LOCAL-6EBB0E`                                                    |
| `@git`             | `@git diff`, `@git branch`                                                | chip `@git diff`                                                               |
| `@problems`        | satu entri + jumlah error/warning                                         | chip `@problems`                                                               |
| `@api:backend/get` | request dari koleksi Menu API (`<slug-koleksi>/<slug-request>`)           | chip `@api GET Get user`                                                       |

- Keyboard sama dengan `SkillMentionMenu`: `↑`/`↓` pindah, `Enter`/`Tab` pilih, `Esc` tutup. Popover
  `@` dan popover `/skill` tidak tampil bersamaan.
- Chip tampil ringkas (ikon kategori + `@kind value`) dan bisa dihapus (`×`) sebelum kirim — pola
  yang sama dengan [chat-compact-paste.md](chat-compact-paste.md).
- `@` **tidak** memicu popover di dalam blok kode berpagar (``` / ~~~), inline code (`` ` ``), URL
  (`https://situs/@user`), maupun email (`budi@example.com`).

## Resolve di backend

Chip hanya menyimpan referensi mentah (`{ kind, value, source }`) dan dikirim bersama pesan
(`ChatInput.mentions`). `resolveMentions()` (`src/server/chat/mentions.ts`) dipanggil di
`chatHandler` **sebelum** stream dibuka, lalu hasilnya ditempel ke turn user sebagai lampiran teks
(`--- <nama> ---`) sehingga `attachmentText()` di `llm.ts` meneruskannya ke model.

| Kategori    | Sumber data                                                              | Gagal bila                                    |
| ----------- | ------------------------------------------------------------------------ | --------------------------------------------- |
| `@file`     | `readWithinRoot(workspace, path)` (aman dari path traversal, cap 512 KB) | file hilang / biner / di luar workspace       |
| `@doc`      | `getDocumentTool` (lokal via `fs/documents.ts`, remote via integrasi)    | dokumen tidak ada / integrasi belum diatur    |
| `@ticket`   | `getTicketTool` (tiket lokal DB atau Jira/ClickUp/Linear)                | key/id tidak ditemukan                        |
| `@git`      | `getStatus` + `getDiff` (`src/integrations/git.ts`)                      | bukan repo git / nilai selain `diff`,`branch` |
| `@problems` | snapshot diagnostics dari webview (marker Monaco hanya ada di klien)     | tidak ada error/warning                       |
| `@api`      | `store-local`/`store-git` Menu API                                       | koleksi/request tidak ditemukan               |

Satu mention gagal → seluruh kirim gagal dengan **HTTP 400 + pesan jelas**
(`Context mention gagal di-resolve: @file src/hilang.ts: file tidak ditemukan di workspace.`), bukan
error di tengah run. Mention duplikat hanya di-resolve sekali.

Karena gagalnya sebelum run dimulai, composer **memulihkan draft** (teks + chip mention + `/skill`)
dan entri user yang sempat tampil di transkrip dibatalkan — mention yang itemnya sudah tidak ada bisa
langsung diperbaiki tanpa mengetik ulang. Ketikan baru yang sudah sempat dibuat user tidak ditimpa,
dan chip digabung lewat `restoreMentions()` tanpa duplikat.

### Data sensitif

- `@api` tidak pernah menuliskan kredensial: header/query bertanda `secret` atau bernama sensitif
  (`authorization`, `cookie`, `set-cookie`, `x-api-key`, `token`, `password`, …) diganti `***`, blok
  `auth` hanya disebut tipenya, body JSON diredaksi per key, dan pola `Bearer …` / `sk-…` di teks
  bebas diredaksi.
- `@problems` hanya memakai field yang di-whitelist (path, baris, kolom, severity, pesan, sumber);
  properti lain di payload klien dibuang zod + resolver.

## Implementasi

| File                                        | Peran                                                                                                                   |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `web/src/lib/context-mention.ts`            | murni: `detectMentionQuery`, `replaceMentionToken`, fuzzy `fuzzyMatch`, pembangun opsi, label chip                      |
| `web/src/lib/context-mention-sources.ts`    | pengumpul kandidat (file index, dokumen lokal/remote, tiket, request API, snapshot diagnostics) + `buildMentionOptions` |
| `web/src/components/ContextMentionMenu.tsx` | popover listbox + `MentionKindIcon` (dipakai juga oleh chip)                                                            |
| `web/src/components/ChatSidebar.tsx`        | state mention, sinkron popover di `onChange`, navigasi di `onKeyDown`, chip, `mentions` di payload kirim                |
| `src/config/schema.ts`                      | `ChatContextMentionInput` + `ChatInput.mentions`                                                                        |
| `src/server/chat/mentions.ts`               | resolver + `formatProblemsContext` / `formatApiRequestContext` (redaksi)                                                |
| `src/server/router.ts`                      | resolve mention di `chatHandler`, 400 `mention_resolve_failed` bila gagal                                               |

Guard: `web/src/lib/context-mention.test.ts` (deteksi `@`, blok kode/URL, penyisipan token, fuzzy,
opsi per kategori, chip) dan `test/chat-context-mentions.test.ts` (resolver tiap kategori, mention
invalid/path traversal, redaksi `@api`, whitelist `@problems`).

Catatan: `ChatSidebar` sengaja **tidak** mengimpor `@/lib/problems` (guard VSX-2: store diagnostics
tidak boleh menyentuh transkrip chat). Snapshot diagnostics dibaca di
`lib/context-mention-sources.ts`, sekali, saat user memilih `@problems`.
