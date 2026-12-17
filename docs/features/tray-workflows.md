# Workflow di tray (BG-10)

Klik ikon tray membuka popover panel sesi di bawah ikon (`/panel/sessions`, BG-9). Di bawah
daftar sesi sekarang ada bagian **Workflow**: seluruh workflow yang ada di project ditampilkan
sebagai daftar, dan tiap baris punya tombol **Jalankan**. Workflow yang punya `params` membuka
**dialog params** dulu sebelum dijalankan.

## Alur

1. Panel memuat `GET /api/tray/workflows` (`src/server/routes/tray-workflows.ts` →
   `src/server/tray-workflows.ts`): project → workflow (`slug`, `name`, `params`,
   `requiresParams`). Workflow dengan YAML rusak dilewati karena item tray harus bisa dijalankan.
2. Tiap baris menampilkan nama workflow, `project · slug`, dan penanda `butuh params` untuk
   workflow yang punya parameter.
3. Tombol **Jalankan** (`web/src/components/TrayWorkflowList.tsx`):
   - tanpa parameter → `POST /api/projects/:id/workflows/:slug/run` dengan `{}` (langsung jalan),
   - dengan parameter → `WorkflowParamsDialog` (komponen yang sama dengan tab Workflows: nilai
     default tiap param sudah terisi, param bertipe `agent` ikut memilih provider/model) → baru
     `POST …/run` dengan `{ params }`.
4. Hasil tampil sebagai pesan di panel (`{name}: workflow dijalankan.` / gagal) dan hilang sendiri
   setelah 4 detik.

Tombol **Muat ulang** (ikon panah) mengambil ulang daftar — dipakai setelah menambah/mengubah
workflow di tab Workflows.

## Kontrak data

| Method | Path                     | Keterangan                                                       |
| ------ | ------------------------ | ---------------------------------------------------------------- |
| `GET`  | `/api/tray/workflows`    | `{ groups: [{ projectId, name, workflows: [{ projectId, slug, name, params, requiresParams }] }] }` |

- Auth sama dengan endpoint `/api/*` lain (cookie sesi atau `x-app-token`); panel web memakai
  cookie yang diset saat HTML disajikan.
- Tipe bersama: `src/desktop/tray-workflows.ts` (`TrayWorkflowGroup`, `TrayWorkflowItem`,
  `TrayWorkflowParam`, `trayWorkflowNeedsParams`). Modul itu murni supaya bisa di-import modul
  server **dan** diuji `deno test` tanpa `--desktop`.
- Menjalankan workflow tetap memakai endpoint yang sama dengan tab Workflows
  (`POST /api/projects/:id/workflows/:slug/run`), jadi validasi param (`invalid_params`),
  `run_in_progress` (409), dan `workspace_required` (400) berlaku apa adanya.

## Batasan

- Daftar workflow hanya ada di **popover panel** (`tray.attachPanel`). Bila runtime tidak
  mendukung panel (mis. Linux tanpa status area sehingga `trayId === 0`), tray tetap memakai menu
  native BG-2/BG-7 dan daftar workflow belum muncul di menu native tersebut — rencana lanjutannya:
  submenu "Workflows" di `trayMenuItems()` (`src/desktop/window.ts`) memakai kontrak data yang
  sama.
- Panel baru terpasang setelah aksi yang memanggil `toggleSessionsPanel()` (klik ganda ikon tray
  atau menu **Running sessions**). Sebelum itu klik tunggal tray masih menjalankan perilaku BG-2
  (Show window) — perilaku BG-9 yang belum diubah.
- Panel wajib punya cookie sesi; bila 401 panel menampilkan petunjuk untuk membuka window aplikasi.
- Tidak ada notifikasi khusus saat workflow mulai/selesai — hasil lengkap tetap di tab Workflows,
  dan workflow sendiri bisa mengirim notifikasi lewat step `action: notification`.

## Verifikasi manual

1. `deno task dev` (atau `deno task start` + buka window), pastikan minimal satu project punya
   `.workflows/<slug>.yaml` (mis. `new-workflow` tanpa param dan `release-checklist` ber-param).
2. Klik ganda ikon tray (atau klik kanan → **Running sessions**) → panel terbuka → bagian
   **Workflow** menampilkan kedua workflow.
3. Klik **Jalankan** pada `new-workflow` → pesan "{name}: workflow dijalankan." dan run muncul di
   tab Workflows.
4. Klik **Jalankan** pada `release-checklist` → dialog params muncul (nilai default terisi, mis.
   `dry_run = 1`) → **Run** → workflow mulai dengan nilai yang diisi.

## Test

- `test/tray-workflows.test.ts` — builder grup (`requiresParams`, YAML rusak dilewati), guard
  route (GET + auth), dan guard wiring `main.ts` + panel.
- `web/src/lib/tray-workflows.test.ts` — parsing payload `GET /api/tray/workflows` dan guard
  komponen panel (`TrayWorkflowList` + `WorkflowParamsDialog`).
