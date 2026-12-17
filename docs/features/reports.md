# Activity timeline, daily summary & backup rotation

Gelombang 1 roadmap fitur produk ([`../plan/roadmap-fitur-produk.md`](../plan/roadmap-fitur-produk.md)).
Semua data **lokal**: dibaca dari tabel `events`, `local_tickets`, `workflow_runs`, dan folder
`<data dir>/backups`.

## Membuka

Ikon **⧗ (Activity)** di **status bar** (kanan bawah, sebelum `UTF-8`) → dialog *Aktivitas & laporan*.
Dialog memakai bentuk `shell` (mengisi area kerja; title bar, sidebar, chat, dan status bar tetap
terlihat) dan dimuat `lazy()` supaya tidak menambah chunk utama.

## Tab Aktivitas

Sumber: tabel `events` — sama dengan yang dipakai SSE `/api/events`.

| Elemen | Keterangan |
| --- | --- |
| Filter | Semua / Tiket / Workflow / Backup / Chat (prefix tipe: `ticket`, `workflow`, `backup`, `chat`) |
| Baris | badge `type`, ringkasan dari payload (judul/nama file/workflow · status), nama project, jam lokal |
| Total | jumlah event yang cocok (bisa > yang ditampilkan) |
| Muat ulang | ambil ulang 150 event terbaru |

Event per-step (`workflow.step.*`, `chat.step`) **disembunyikan** di UI — satu run bisa menghasilkan
ratusan baris. Kirim `?noise=1` bila ingin melihatnya.

Heartbeat koneksi SSE (`hello`) bukan aktivitas pengguna, jadi **tidak pernah** masuk timeline
maupun ringkasan harian — termasuk saat `?noise=1` diminta (`isHeartbeatEvent()` di
`src/server/reports/timeline.ts`).

Tabel `events` dipangkas ke 1000 baris saat bootstrap (`pruneEvents(1000)`), jadi timeline adalah
riwayat aplikasi, bukan arsip permanen.

## Tab Ringkasan harian ("sleep report")

| Bagian | Isi |
| --- | --- |
| Tanggal | input `YYYY-MM-DD`, default hari ini **UTC** (sama dengan batas hari server) |
| Kartu total | event, tiket selesai, tiket diperbarui, run workflow, workflow gagal |
| Event tersering | maks 8 tipe teratas |
| Per project | event, tiket selesai, run workflow, workflow gagal (merah bila > 0) |
| Sorotan | maks 20 event terbaru pada hari itu |

Definisi hitungan:

- **tiket selesai** — `status = "Done"` **dan** `updated_at` di dalam rentang hari.
- **tiket diperbarui** — `updated_at` di dalam rentang hari (proxy "bergerak hari ini"; tabel belum
  punya `completed_at`).
- **workflow gagal** — `workflow_runs.status = "failed"` dengan `started_at` di rentang hari.

## Tab Backup

Menampilkan isi `<data dir>/backups` (nama file, ukuran, mtime) dan tombol **Backup + rotasi**:
membuat bundle global baru lalu menyisakan **N** file terbaru (default 7, batas 1..100).

Backup tetap menyamarkan rahasia kecuali `includeSecrets` diminta eksplisit.

## HTTP API

| Method | Path | Keterangan |
| --- | --- | --- |
| `GET` | `/api/reports/timeline?limit=&type=&project=&since=&noise=1` | `{ events, total, limit }`; `limit` 1..500 (default 100), `type` boleh daftar dipisah koma (`ticket,backup`), `since` ISO-8601 |
| `GET` | `/api/reports/daily?date=YYYY-MM-DD` | ringkasan harian (default hari ini UTC); tanggal tidak valid → `400 invalid_date` |
| `GET` | `/api/backup/files` | `{ dir, files: [{ name, bytes, modifiedAt }] }` |
| `POST` | `/api/backup/global/rotate` | body `{ keep?, includeSecrets? }` → simpan + pangkas + `{ saved, pruned, files }` |

Semua route butuh auth `app_token` seperti endpoint lain dan didaftarkan dari `main.ts`
(`handleReportsRequest`), jadi `src/server/router.ts` tidak diubah.

## Berkas

| Berkas | Peran |
| --- | --- |
| `src/server/reports/timeline.ts` | normalisasi timestamp, filter/limit timeline (murni) |
| `src/server/reports/daily.ts` | agregasi harian (murni) |
| `src/server/routes/reports.ts` | route timeline + daily |
| `src/server/backup-rotation.ts` | daftar/pangkas/simpan file backup |
| `src/server/routes/backup.ts` | route `/api/backup/files` + `/api/backup/global/rotate` |
| `web/src/lib/reports.ts` | klien + format (`formatBytes`, `formatClock`, `todayIso`) |
| `web/src/components/ReportsDialog.tsx` | dialog tiga tab |
| `web/src/components/StatusBar.tsx` | tombol pembuka + `lazy()` dialog |
| `web/src/lib/i18n/messages/{en,id}/reports.ts` | kamus `reports.*` |

Test: `test/reports.test.ts`, `test/backup-rotation.test.ts`, `web/src/lib/reports.test.ts`.

## Belum

- Backup **terjadwal** (cron) — butuh `action: backup` di workflow runner, lihat tiket `PROD-3`.
- Kirim ringkasan harian ke channel notifikasi otomatis (`PROD-2` lanjutan).
- Timeline per-project (saat ini global; event hanya membawa `projectId` di payload bila domain mengisinya).
