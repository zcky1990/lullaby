# Doc Studio (dokumen terpandu AI)

Menu **Doc Studio** membuat dokumen kerja (PRD, BRD, RFC, RCA, dst.) dengan cara **AI
mewawancarai user dulu**, lalu menulis dokumennya sesuai kerangka tipe dokumen. Hasilnya
disimpan sebagai file `.md` di *document workspace* project, sehingga langsung muncul di menu
**Document** (tab Document).

## Alur

1. Pilih project (menu Doc Studio hanya aktif bila ada project).
2. Pilih tipe dokumen pada daftar (PRD, BRD, RFC, RCA, ADR, Tech Spec, Postmortem, Runbook,
   atau tipe kustom).
3. AI bertanya **satu pertanyaan per giliran** (maks 2 kalimat). Semua topik interview milik
   tipe dokumen harus terjawab.
4. Setelah topik cukup, AI menandai `ready` (badge **Siap** + hint). Tombol **Buat dokumen**
   juga bisa ditekan manual setelah ada minimal satu jawaban.
5. **Buat dokumen** → AI menulis markdown penuh mengikuti outline → file `.md` dibuat di
   document workspace project → path ditampilkan. Buka menu **Document** untuk melihat/menyunting.
6. Draft interview tersimpan (`doc_drafts`), jadi bisa dilanjutkan setelah aplikasi restart
   atau setelah pindah menu.

### NEXT-18: streaming, konteks repo, dan direct-to-epic

- **Streaming interview** — jawaban dikirim lewat SSE
  (`POST /api/projects/:id/doc-studio/drafts/:draftId/turns/stream`): event `delta`
  (`{ delta }`, token bertahap; sentinel `[[READY]]` disaring di server supaya tidak bocor),
  lalu `done` (`{ draft, reply, ready }`) atau `error`. Tombol **Hentikan** membatalkan fetch →
  stream ditutup dan transkrip draft tidak berubah. Endpoint non-stream (`.../turns`) tetap ada
  untuk klien lama.
- **Izinkan baca kode workspace** — checkbox di panel interview (tampil untuk tipe `rfc`,
  `tech-spec`, `adr`, `rca`, `runbook` bila project punya `workspace_path`). Nilainya dikirim
  sebagai `useWorkspace: true` pada `POST /drafts`, `/turns`(+`/stream`), dan `/finalize`.
  Model hanya boleh memakai tiga tool **read-only** (`list_files`, `read_file`, `search_files`)
  lewat allowlist `src/server/docstudio/workspace-tools.ts`; nama tool lain (termasuk
  `write_file`/`edit_file`/`delete_file`) selalu ditolak. Prompt interview/finalize ditambah
  aturan untuk mengutip path file nyata.
- **Direct-to-epic** — setelah dokumen tersimpan, panel menampilkan dua aksi: **Buka di Tab
  Document** dan **Breakdown ke Epic & Tiket**. Breakdown mengambil isi dokumen final
  (`GET /api/projects/:id/local-documents/content`) lalu memanggil PROD-8
  `POST /api/projects/:id/ticket-breakdown` (`src/tickets/breakdown.ts`, satu batch
  epic/story/task + dependency).

### Ketahanan breakdown (perbaikan "Model tidak mengembalikan daftar tiket JSON yang bisa dibaca")

Jawaban model yang tidak rapi tidak lagi menggagalkan breakdown:

1. **Mode JSON** — panggilan breakdown memakai `response_format: { type: "json_object" }` untuk
   provider OpenAI-compatible; bila provider menolak (`400`/`response_format`), panggilan diulang
   tanpa field itu (`completeBreakdownJson`).
2. **Parser toleran** (`parseBreakdownTickets`) — menerima pagar markdown, prosa pembuka/penutup,
   `tickets`/`items`/`issues`/`epics`/`tasks` atau array objek mana pun yang masuk akal, JSON per
   baris (JSONL), bentuk bersarang (`epics → stories → tasks` ditautkan otomatis ke `parentRef`),
   dan **JSON terpotong** (`finish_reason: length`) dengan menutup kontainer yang masih terbuka.
   `status`/`type` longgar (`in_progress` → `In Progress`, `epic` → `Story`).
3. **Sanitizer** (`sanitizeBreakdownBatch`) — ref duplikat dibuat unik, `parentRef` asing/siklik
   dilepas, rantai level ≥ 4 dinaikkan ke level 3, edge `dependsOnRefs` yang membentuk siklus
   dibuang. `validateBreakdownBatch` tetap penjaga terakhir sebelum DB ditulis.
4. **Satu giliran perbaikan** — bila parse/validasi tetap gagal, balasan sebelumnya dikirim balik
   sebagai giliran `assistant` + instruksi "hanya JSON" (menyebut batas output bila terpotong),
   maksimal `BREAKDOWN_MAX_ATTEMPTS = 2` panggilan LLM. Kegagalan akhir menyertakan cuplikan
   balasan model + membedakan balasan kosong (`EMPTY_BREAKDOWN_ERROR`) dari JSON tak terbaca.

`complete()` (`src/server/chat/llm.ts`) kini mengembalikan `finishReason` dan `reasoning` (teks
`reasoning_content`/blok `thinking`), dipakai untuk mendeteksi output terpotong dan menyelamatkan
JSON dari model reasoning.

## Tipe dokumen bawaan

| Id | Label | Outline (ringkas) |
| --- | --- | --- |
| `prd` | PRD | Problem, Goals, Target Users, Scope, User Stories, Requirements, UX, Dependencies, Risks, Rollout, Open Questions |
| `brd` | BRD | Business Context/Objectives, Scope, Stakeholders, As-Is/To-Be, Business Requirements, KPI, Risks, Cost & Benefit, Approval |
| `rfc` | RFC | Summary, Motivation, Guide/Reference-level Design, Alternatives, Drawbacks, Migration, Security, Observability, Open Questions |
| `rca` | RCA | Incident Summary, Impact, Timeline, Detection, Root Cause, Contributing Factors, Resolution, 5 Whys, Action Items |
| `adr` | ADR | Context, Decision, Options, Consequences, Status, References |
| `tech-spec` | Tech Spec | Overview, Goals/Non-Goals, Architecture, Data Model, API, Errors, Security, Testing, Rollout |
| `postmortem` | Postmortem | Summary, Impact, Timeline, Root Causes, Went Well/Wrong, Action Items, Lessons |
| `runbook` | Runbook | Service Overview, Preconditions, Symptoms, Diagnosis, Mitigation, Rollback, Escalation |

Tipe kustom (maks 20) bisa ditambahkan di **Global Settings → Doc Studio**; tipe kustom dengan id
sama menimpa tipe bawaan.

## Konfigurasi (Global Settings → Doc Studio)

Disimpan sebagai satu key `app_settings.doc_studio` (JSON):

| Field | Arti |
| --- | --- |
| `defaultRoleId` | Role default. Persona role di-*prepend* ke system prompt interview. |
| `defaultProviderId` | Provider default bila role terpilih tidak punya provider. |
| `language` | `auto` (ikut bahasa user) / `id` / `en` — bahasa output. |
| `types[<typeId>].roleId` | Override role per tipe dokumen. |
| `types[<typeId>].prompt` | Override system prompt interview per tipe (maks 20.000 karakter). |
| `customTypes[]` | Tipe dokumen kustom (`id`, `label`, `description`, `outline[]`, `interviewTopics[]`). |

Urutan resolusi provider: `role.provider_id` → `defaultProviderId` → provider pertama yang ada.
Urutan resolusi role: role draft → role tipe → role default.

Prompt bawaan interview ada di `src/server/docstudio/prompts.ts`
(`DEFAULT_DOC_STUDIO_PROMPT`); override menggantikan aturan bawaan, bukan menambahnya.
Prompt finalize selalu memakai aturan bawaan + outline tipe + override tipe (bila ada).

## Endpoint

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/doc-studio/templates` | Tipe dokumen (bawaan + kustom) + config efektif tipe |
| GET | `/api/settings/doc-studio` | Config + nama role + `defaultPrompt` + `customized` |
| PUT | `/api/settings/doc-studio` | Simpan config (partial-safe: field absen tidak menimpa) |
| POST | `/api/projects/:id/doc-studio/drafts` | Mulai interview `{ typeId, roleId? }` |
| GET | `/api/projects/:id/doc-studio/drafts` | Daftar draft (untuk resume) |
| GET | `/api/projects/:id/doc-studio/drafts/:draftId` | Detail draft + transkrip |
| POST | `/api/projects/:id/doc-studio/drafts/:draftId/turns` | Kirim jawaban `{ message, useWorkspace? }` |
| POST | `/api/projects/:id/doc-studio/drafts/:draftId/turns/stream` | Sama, tetapi SSE (`delta` → `done`/`error`) |
| POST | `/api/projects/:id/doc-studio/drafts/:draftId/finalize` | Tulis dokumen `{ title?, useWorkspace? }` → `document.path` |
| DELETE | `/api/projects/:id/doc-studio/drafts/:draftId` | Hapus draft |

Semua endpoint butuh token aplikasi (cookie/header yang sama dengan API lain).
Error penting: `401 unauthorized`, `400 document_workspace_missing` (document workspace project
belum diatur), `400 llm_not_configured` (belum ada provider LLM), `400 template_not_found`,
`400 draft_already_saved`.

### Catatan routing

Handler modul ini (`src/server/routes/doc-studio.ts`) memetakan **path + method** lewat
`matchDocStudioRoute()`. Koleksi `drafts` melayani dua operasi berbeda pada path yang sama —
`GET` = daftar draft, `POST` = mulai interview — sehingga mode-nya ditentukan di fungsi itu
(bukan ditebak dari path saja). Menambah operasi baru pada path yang sudah ada wajib lewat
fungsi tersebut; sebelumnya `POST /drafts` ikut dirutekan ke handler daftar sehingga memulai
interview selalu gagal dengan `405 method_not_allowed`.

## Penyimpanan

- Tabel `doc_drafts` (dibuat lazy di `src/db/doc-drafts.ts`, cascade delete saat project dihapus):
  `id, project_id, type_id, role_id, title, transcript (JSON), status, document_path, created_at, updated_at`.
- `status`: `interviewing` → `ready` → `saved`.
- Dokumen final = file `.md` di `projects.document_path` (dibuat via `createLocalDocument` lalu
  diisi dengan `updateLocalDocument`, batas 500 KB per dokumen).

## Batasan

- Pertanyaan pembuka (`POST /drafts`) masih **non-streaming**; hanya giliran jawaban yang
  di-stream (`turns/stream`). Transkrip dikirim maksimal 24 giliran terakhir (masing-masing
  ≤8.000 karakter).
- Tool workspace hanya **read-only** dan dibatasi 3 putaran per panggilan
  (`MAX_TOOL_ROUNDS` di `src/server/docstudio/engine.ts`). Run yang dibatalkan tidak menyimpan
  transkrip setengah jadi.
- Model kadang tidak mengikuti sentinel `[[READY]]`; karena itu tombol **Buat dokumen** selalu
  bisa dipakai manual setelah ada jawaban user.
- Dokumen dengan section yang datanya tidak ada tetap ditulis dengan `_TBD_` (tidak dikarang).
- Panel dirender dari `ActivityBar` (bukan `App.tsx`) supaya tidak menyentuh shell besar; karena
  itu tombol **Buka di Tab Document** hanya aktif bila `App.tsx` memberi prop
  `onSelectLocalDocument` (tanpa itu tombolnya disabled + tooltip). File baru tetap muncul di
  menu Document setelah panel ditutup/dibuka.
- Vitest `web/src/lib/doc-studio.test.ts` menguji helper murni (`supportsRepoContext`, parser SSE
  `lib/doc-studio-stream.ts`); Deno `test/doc-studio.test.ts` menguji parser SSE LLM, filter
  sentinel, guard tool read-only, dan prompt konteks repo.

## Terkait

- Dokumentasi dokumen lokal/remote: [`documents.md`](documents.md)
- Prompt chat/plan/ticket: [`settings.md`](settings.md)
- Model data: [`../data-model.md`](../data-model.md), endpoint: [`../api.md`](../api.md)
