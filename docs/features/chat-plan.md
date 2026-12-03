# Plan mode: lihat plan, Build, dan simpan ke `docs/plan`

Chat punya dua mode (`chat.composer.modeAria`): **Plan** dan **Build**. Di Plan mode agent hanya
boleh membaca (`DEFAULT_PLAN_PROMPT` di `src/server/prompts.ts`) dan menjawab dengan rencana.
Sebelum fitur ini, rencana itu hanya teks di transkrip: untuk melanjutkan implementasi pengguna
harus mengganti mode sendiri lalu menjelaskan ulang rencananya.

Sekarang setiap jawaban Plan mode punya tiga aksi (pola Cursor):

| Aksi | Yang terjadi |
| --- | --- |
| **Lihat plan** | Dialog berisi plan penuh (Markdown ter-render, bisa di-scroll) — tidak perlu scroll balik transkrip |
| **Build** | Mode otomatis pindah ke **Build** dan run baru langsung dijalankan memakai plan itu sebagai konteks |
| **Simpan ke docs/plan** | Plan diarsipkan sebagai Markdown di `docs/plan/<YYYYMMDD>-<HHmm>-<slug>.md`, lalu tab file-nya dibuka |

Tombol **Salin jawaban** tetap ada seperti sebelumnya.

## Alur Build

1. `PlanActions` hanya mengirim niat lewat event `rnd:plan-build`
   (`web/src/lib/plan-events.ts`) — bukan callback baru per pesan, supaya `ChatMessageItem`
   tetap `memo` (kontrak PERF-2).
2. `ChatSidebar` menangani event itu: `mode` diset ke `build`, plan dibungkus
   `buildPlanMarkdown()` lalu dikirim sebagai **lampiran teks** bernama
   `plan/<stamp>-<slug>.md` (pola yang sama dengan paste seleksi editor), sementara bubble
   user hanya berisi satu baris instruksi.
3. Run memakai sesi chat yang sama, jadi konteks percakapan plan tetap terbaca model.
4. Event untuk project lain, atau saat masih ada run berjalan / approval tertunda, diabaikan.

## Penyimpanan

- Folder tujuan **`docs/plan/`** (`PLAN_DOCS_DIR` di `web/src/lib/chat-plan.ts`) — bukan akar
  `docs/`, supaya dokumen fitur tidak bercampur dengan arsip plan.
- Nama file: cap waktu lokal + slug judul (`20250102-0304-rencana-cache-llm.md`).
  Judul diambil dari heading pertama plan, atau baris teks pertama bila plan tanpa heading.
- Nama bentrok diberi akhiran `-2`, `-3`, … (`uniquePlanPath` dengan indeks file workspace).
- Isi file: `# <judul>`, blok meta kecil, lalu isi plan apa adanya. Heading pertama dibuang bila
  sama dengan judul supaya tidak dobel.
- Penulisan memakai `PUT /api/projects/:id/files/content` (`api.writeFile`), yang otomatis
  membuat folder induk; setelah sukses `CHANGES_APPLIED_EVENT` membuka tab file tersebut.
- Header aksi menampilkan status singkat: *Menyimpan…* → *Tersimpan* (dan path-nya), atau
  *Gagal menyimpan* + pesan error dari API.

## Kapan tombol plan muncul

- **Selama sesi:** entri assistant ditandai `plan: true` bila run terakhir yang dikirim memakai
  mode `plan` (`lastModeRef` di `ChatSidebar`) — termasuk `/code-review` yang otomatis plan.
- **Setelah memuat riwayat:** `chat_messages` tidak menyimpan mode per pesan, jadi plan lama
  dikenali dengan `isPlanLike()`: butuh panjang ≥ 60 karakter **dan** salah satu penanda —
  heading yang menyebut plan/rencana/implementasi, baris pertama diawali “Plan …/Rencana …”,
  atau baris `Goal:`/`Tujuan:`/`Objective:`. Jawaban biasa tidak ikut tertandai.

## File terkait

- `web/src/lib/chat-plan.ts` — helper murni (judul, slug, path, markdown arsip, prompt build,
  deteksi plan, dedupe path).
- `web/src/lib/plan-events.ts` — `PLAN_BUILD_EVENT` + `dispatchPlanBuild()`.
- `web/src/components/chat/PlanActions.tsx` — tombol lihat/build/simpan + dialog plan
  (`MarkdownView` tetap `lazy()`).
- `web/src/components/chat/ChatMessageList.tsx` — `ChatEntry.plan`, render `PlanActions`.
- `web/src/components/ChatSidebar.tsx` — penanda plan, listener `PLAN_BUILD_EVENT`.
- `web/src/lib/chat-plan.test.ts` — uji helper + guard wiring UI.
- [`docs/plan/README.md`](../plan/README.md) — aturan folder arsip.
