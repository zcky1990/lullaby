# Arsip plan dari chat (`docs/plan/`)

Folder ini menampung hasil **Plan mode** yang diarsipkan lewat tombol
**Simpan ke docs/plan** pada jawaban plan di panel chat.

- Nama file: `<YYYYMMDD>-<HHmm>-<slug>.md` (cap waktu lokal + slug judul plan),
  mis. `20250102-0304-rencana-cache-llm.md`.
- Isi: `# <judul>`, satu blok meta (`> Plan dari chat · <waktu> UTC`), lalu isi
  plan apa adanya (list/heading/tabel tidak diubah).
- Nama bentrok otomatis diberi akhiran `-2`, `-3`, … (tidak menimpa arsip lama).
- Setelah tersimpan, tab file-nya langsung dibuka sehingga plan bisa dibaca,
  diedit, atau di-commit seperti file workspace lain.

Catatan:

- Plan mode tidak menulis file. Arsip hanya dibuat saat pengguna menekan tombol
  simpan (lihat [`features/chat-plan.md`](../features/chat-plan.md)).
- Folder ini ikut workspace, jadi arsip plan akan terlihat di Explorer dan bisa
  ikut ter-commit bila diinginkan. Tambahkan `docs/plan/` ke `.gitignore` bila
  arsip plan tidak ingin di-commit.
