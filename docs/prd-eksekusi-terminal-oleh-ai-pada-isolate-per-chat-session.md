# PRD — Eksekusi Terminal oleh AI pada Isolate per Chat Session

## Problem

- Saat ini chat hanya bisa menjalankan perintah setelah user membuka sesi terminal lebih dulu, sehingga AI tidak bisa mengeksekusi perintah secara mandiri dari alur chat.
- Banyak command yang harus dijalankan manual oleh user.
- Banyak script yang harus dijalankan secara manual, alih-alih langsung mengubahnya di kode.

## Goals

- Chat AI selalu bisa mengakses isolate terminal selama akses sudah diberikan.
- Mengurangi ketergantungan pada eksekusi perintah secara manual.

## Success Metrics

- Sedikitnya manual run yang harus dilakukan user.
- Target: hampir 90% perintah/script dapat dijalankan otomatis tanpa manual.
- _TBD_ (definisi pengukuran dan periode pemantauan)

## Target Users

- Pengguna utama (paling prioritas): **developer**.
- Pengguna lain: semua pengguna (developer internal, tim ops, maupun pengguna eksternal).

## Scope (In / Out)

**In:**

- Membuat isolate terminal untuk setiap chat session.
- Menyimpan konfigurasi apakah isolate terminal di-allow atau tidak, dan konfigurasi tersebut bisa diubah nanti.
- Sesi terminal terpisah dari sesi terminal yang dibuka user.
- User dapat melihat apa yang terjadi pada isolate terminal tersebut.

**Out:**

- _TBD_

## User Stories

- Sebagai developer, saya ingin AI dapat menjalankan perintah terminal langsung dari chat tanpa saya harus membuka sesi terminal terlebih dahulu.
- Sebagai developer, saya ingin memberikan atau menolak akses terminal yang diminta oleh AI saat itu juga.
- Sebagai developer, saya ingin mengatur ulang apakah akses terminal di-allow atau tidak setelah konfigurasi tersimpan.
- Sebagai developer, saya ingin melihat apa yang terjadi di isolate terminal milik chat session saya meskipun sesi tersebut terpisah dari sesi terminal saya sendiri.

## Functional Requirements

Alur utama (dari user mengirim prompt sampai perintah dijalankan):

1. User melakukan prompt.
2. AI menjalankan proses untuk membuat kode.
3. AI membutuhkan eksekusi perintah terminal.
4. AI membuat session terminal sendiri untuk session yang sedang berjalan.
5. AI menanyakan apakah diberi akses untuk melakukan ini.
6. Perintah terminal dijalankan.

Aturan pendukung:

- Setiap chat session memiliki isolate terminal sendiri.
- Konfigurasi allow/not-allow disimpan dan dapat diubah di kemudian hari.
- Isolate terminal harus terpisah dari terminal session yang dibuka user.
- User dapat melihat aktivitas yang terjadi pada isolate terminal.

## Non-functional Requirements

- Isolasi sandbox untuk eksekusi terminal.
- Manajemen izin akses: AI hanya dapat mengeksekusi jika akses telah diberikan.
- Pengelolaan eksekusi terpisah per chat session (per session).

## UX Notes

- AI menanyakan izin akses terlebih dahulu sebelum menjalankan perintah terminal.
- User dapat melihat apa yang terjadi pada isolate terminal milik chat session.
- _TBD_ (detail tampilan dan mekanisme visibilitas)

## Dependencies

- Isolasi sandbox.
- Izin akses.
- Pengelolaan per chat session.

## Risks

- _TBD_

## Rollout Plan

- _TBD_

## Open Questions

- _TBD_ (misalnya: mode isolasi sandbox yang dipilih, cara user melihat aktivitas isolate terminal, mekanisme penyimpanan dan perubahan konfigurasi allow/not-allow)