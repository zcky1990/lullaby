# Tickets

## Sumber data

`GET /api/projects/:id/tickets` menggabungkan:

- Tiket **lokal** yang belum punya `jira_key` (atau belum muncul di remote)
- Issue **Jira** (bila integrasi `jira` dikonfigurasi) — `source: "jira"`
- Task **ClickUp** dari `listId` (bila integrasi `clickup` dikonfigurasi) — `source: "clickup"`
- Issue **Linear** dari `teamId` (bila integrasi `linear` dikonfigurasi) — `source: "linear"`

Respons menyertakan `providers: ["jira" | "clickup" | "linear", …]` dan `errors` per provider bila
ada.

## Status Kanban

Kolom kanonik: Backlog → To Do → In Progress → Test → Done.

Matcher status mentah (Jira/ClickUp/lokal) ada di `web/src/lib/ticket-columns.ts` dan
`src/tickets/status.ts` (mis. `Doing` → In Progress, `Open` → To Do). Linear memetakan state lewat
`mapLinearState` (`src/integrations/linear.ts`): `Todo` → To Do, `In Progress` → In Progress, `Done`
→ Done, `Canceled` → Backlog.

Drag card memanggil `moveTicket`:

- Lokal → `PATCH /local-tickets/:id` `{ status }`
- Jira / ClickUp / Linear → `POST .../tickets/:key/transition` `{ status, source? }`

## Tampilan board

Board dirender oleh `web/src/components/TicketKanbanBoard.tsx` (dimuat lazy dari `TicketKanban.tsx`,
PERF-7). Keputusan presentasional dipisah ke `web/src/lib/ticket-board.ts` supaya bisa dites tanpa
DOM (`web/src/lib/ticket-board.test.ts`, guard sumber di `ticket-board-ui.test.ts`):

| Helper                     | Peran                                                                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columnTone(column)`       | Dot + border atas + latar header per status kanonik (Backlog abu, To Do biru, In Progress amber, Test violet, Done emerald); status custom memakai tone netral |
| `priorityStyle(priority)`  | `rank` untuk urutan, `accent` (bar kiri kartu), `badge` (warna Badge). Urgent/Highest/Critical/Blocker → merah, High → oranye, Medium → biru, Low → muted      |
| `sortColumnTickets(items)` | Urut prioritas paling mendesak → key (`localeCompare`), menyalin array (tidak memutasi)                                                                        |
| `localBadge(ticket)`       | `local` / `error` untuk tiket lokal yang belum `synced`                                                                                                        |
| `externalProviderLabel`    | `Jira`, `ClickUp`, atau `Linear` untuk label link provider                                                                                                     |
| `providerLabel(kind)`      | Label provider dari kind integrasi (badge di `TicketPanel` + pilihan provider sync)                                                                            |
| `assigneeInitials(name)`   | Inisial avatar bulat (`Ada Lovelace` → `AL`, kosong → `?`)                                                                                                     |

Detail visual:

- **Kolom** — `w-72`, `border-t-2` beraksen status, header sticky di dalam kolom (`border-b`
  - latar tipis), nama status uppercase, dan Badge jumlah kartu (`tabular-nums`).
- **Kartu** — aksen prioritas 2 px di kiri, key mono + Badge prioritas di baris atas, judul
  `line-clamp-3` (`title` = judul lengkap), Badge status sync, footer assignee (avatar + nama) dan
  link provider. Hover: border primary + shadow; `focus-visible` ring 2 px.
- **Kolom kosong** — placeholder dashed berisi ikon `Inbox` + label `tickets.kanban.empty`.
- **Grip drag ke chat** tetap tombol terpisah di pojok kanan kartu (`pointerdown`
  di-`stopPropagation` agar sensor dnd-kit tidak aktif), sekarang muncul saat hover/fokus kartu.
- Urutan kartu hanya presentasional: reorder di dalam kolom tidak dipersist (hanya perpindahan kolom
  yang memanggil `onMove`), sehingga sorting prioritas aman.

## Tiket lokal

- Dibuat dari UI (`TicketCreateDialog`) atau tool chat `create_ticket`
- Edit deskripsi rich text di `TicketDetailDialog`
- Hapus hanya selama belum punya `jira_key` (remote key)
- Sync manual → Jira issue, ClickUp task, atau Linear issue; set `jira_key`, `sync_provider`,
  `sync_status`
- Body sync: `{ provider?: "jira" | "clickup" | "linear" }` (default: Jira → ClickUp → Linear)
- Route sync: `POST /api/projects/:id/local-tickets/:id/sync` (dipakai UI) dan
  `PUT /api/projects/:id/tickets/:id` (menerima UUID lokal atau `LOCAL-xxxxxx`)

## Hierarki & grafik dependensi (PROD-8 · LOCAL-8703B4)

Tiket lokal punya dua kolom baru (di-`ensureColumn` idempotent di `src/db/db.ts`, jadi DB lama
otomatis ikut):

| Kolom        | Isi                                                                   |
| ------------ | --------------------------------------------------------------------- |
| `parent_id`  | id tiket induk — epic (1) → story (2) → task (3), **maks 3 level**     |
| `depends_on` | JSON array id tiket yang harus selesai lebih dulu (blocker → dependent) |

Semua aturan graf ada di `src/tickets/graph.ts` (pure, dites di `test/ticket-graph.test.ts`):
`validateParentLink` (kedalaman + siklus `parent_id`), `validateDependencies` (DFS siklus),
`topologicalOrder`, `analyzeTicketGraph` (blocker + jalur kritis), `validateBreakdownBatch`.

Tool chat `create_ticket` menerima `parentKey` + `dependsOn: string[]` (key `LOCAL-xxxxxx`, UUID,
atau key remote). Referensi di-resolve ke id lokal sebelum disimpan, lalu siklus & kedalaman
divalidasi; `update_ticket` menerima `parentId`/`dependsOn` dengan validasi yang sama. Yang
tersimpan di DB selalu kolom — **bukan** ditulis di deskripsi.

Breakdown PRD → epic/story: `src/tickets/breakdown.ts` (`POST /api/projects/:id/ticket-breakdown`
dengan `{ content, title?, providerId?, variant? }`). Prompt (`app_settings.breakdown_prompt`,
default `DEFAULT_BREAKDOWN_PROMPT`) meminta JSON `{ tickets: [{ ref, title, parentRef,
dependsOnRefs, … }] }`; batch divalidasi utuh lalu ditulis sekali jalan lewat
`createLocalTicketsBatch` — satu transaksi, **rollback total** bila ada satu baris gagal.

Grafik dependensi di UI: tombol **Board / Grafik** di atas `TicketKanbanBoard` (dimuat lazy:
`web/src/components/tickets/TicketDependencyGraph.tsx`, React Flow — pustaka + chunk vendor
`xyflow` yang sama dengan tab Workflow). Node = tiket, edge = `depends_on`, badgenya: **Blocker**
(tiket memblokir tiket lain yang belum selesai) dan **Kritis** (bagian jalur kritis). Layout murni
di `web/src/lib/ticket-graph.ts` (`dependencyRanks`, `buildTicketFlow`, `graphSummary`). Datanya dari
`GET /api/projects/:id/ticket-graph` (modul `src/server/routes/ticket-graph.ts`, didaftarkan di
`main.ts` sebelum router inti).

Opsional: `deno task prod8:router --write` menambahkan `parentId`/`dependsOn` ke payload
`GET /api/projects/:id/tickets` + validasi di handler create/update (`scripts/apply-ticket-graph-router.ts`,
patch ber-anchor karena `router.ts` > batas baca tool).

## ClickUp

Konfigurasi: Project Settings → Integrations → Ticket → ClickUp (`apiToken`, `listId`, …). Client:
`src/integrations/clickup.ts`. Skill: `clickup-api`.

## Linear (PROD-6)

Konfigurasi: Project Settings → Integrations → Ticket → Linear (`apiKey`, `teamId`, `projectId?`).
Client: `src/integrations/linear.ts` — GraphQL ke `https://api.linear.app/graphql` dengan header
`Authorization: <apiKey>` (**tanpa** `Bearer`). Test koneksi memakai query `viewer`. Detail mapping
state + error 401/403: [integrations.md](integrations.md#linear-prod-6).

## Automation

Jika Global Settings → Automation aktif, drag **To Do → In Progress** memicu Chat Build. Detail:
[automation.md](../automation.md).
