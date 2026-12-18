# Test Explorer (panel Tests) + "Fix with AI"

Tiket: **NEXT-14 · LOCAL-94755A**. Menutup gap §7 "Test explorer" di
[editor-vscode-parity.md](editor-vscode-parity.md).

Sebelumnya tidak ada runner test terintegrasi: user harus mengetik perintah test sendiri di
terminal, membaca output mentah, lalu menyalin pesan kegagalan ke chat kalau mau minta AI
memperbaikinya. Sekarang ada satu tab **Tests** di activity bar yang mendeteksi runner workspace,
menjalankan test, mem-parse hasilnya per file, dan menyediakan tombol **Fix with AI**.

## 1. Deteksi runner

`src/server/tests/detect.ts` (murni, diuji `test/tests-runner.test.ts`) memindai **root workspace**
lalu **subdirektori satu tingkat** (untuk manifest monorepo seperti `web/`):

| Bukti di direktori                                 | Runner           | Command                        |
| -------------------------------------------------- | ---------------- | ------------------------------ |
| `deno.json` dengan `tasks.test` (atau `test:*`)     | `deno`           | `deno task test`               |
| `deno.json` tanpa task test                         | `deno`           | `deno test -A`                 |
| `package.json` + `vitest` (dep atau `scripts.test`) | `vitest`         | `npm --prefix <dir> run test`  |
| `package.json` + `jest` (tanpa script test)         | `jest`           | `npx jest`                     |
| `pytest.ini` / `conftest.py` / `[tool.pytest]`     | `pytest`         | `pytest -q`                    |
| `go.mod`                                            | `go`             | `go test ./...`                |
| `Cargo.toml`                                        | `cargo`          | `cargo test`                   |

`deno.json` boleh JSONC (komentar + trailing comma) — `parseJsoncLoose` melucuti komentar di luar
string lalu membuang trailing comma.

Repo ini terdeteksi sebagai dua runner: **`deno task test`** (root) dan **`npm --prefix web run test`**
(`web/package.json` → vitest).

## 2. Menjalankan test

`src/server/tests/run.ts` + route mandiri `src/server/routes/tests.ts` (dirangkai di `main.ts`,
`router.ts` tidak perlu disentuh):

| Endpoint                                | Fungsi                                             |
| --------------------------------------- | -------------------------------------------------- |
| `GET  /api/projects/:id/tests`          | runner terdeteksi + state run terakhir + `running` |
| `POST /api/projects/:id/tests/run`      | mulai run (`runnerId?`, `files?`)                  |
| `POST /api/projects/:id/tests/cancel`   | hentikan run aktif (SIGTERM → SIGKILL)             |

- Satu run per project; run kedua ditolak `409 test_run_active`.
- Output di-stream lewat **SSE yang sudah ada** (`/api/events`): event `tests.output`
  (`{ projectId, runId, chunk }`) dan `tests.finished` (`{ projectId, runId, status, exitCode,
  durationMs }`). Klien berlangganan lewat `useEventSubscription` (satu koneksi milik
  `EventsProvider`), bukan `EventSource` baru.
- Run terakhir disimpan di memori per project (output dipotong 400 KB) supaya panel yang baru
  dibuka bisa menyusul hasilnya lewat `GET .../tests`. Timeout keras 15 menit.
- Target "hanya yang gagal" memakai path file apa adanya dari output test (frame `runner.cwd`),
  lalu `buildTestCommand` menyusun command per runner: `deno test -A <files>`,
  `npm --prefix web run test -- <files>`, `pytest -q <files>`, `go test ./<dir>`, `cargo test <filter>`.

## 3. Panel Tests

- `TabKind: "tests"` (`web/src/lib/tab-types.ts`), menu rail `tests` (`nav.tests`), dibuka sebagai
  singleton tab dari `App.onMenuChange` (`openSingleton("tests", "Tests")`).
- Implementasi di `web/src/components/tests/TestsPanel.tsx`; shell hanya mengimpor wrapper lazy
  `web/src/components/TestsPanel.tsx` (Suspense + Skeleton) → **tidak menambah chunk utama**
  (dijaga `web/src/lib/tests-panel-lazy.test.ts`).
- Isi panel: pemilih runner + tombol **Jalankan** (semua) / **Yang gagal** (hanya file yang gagal)
  / **Stop**, ringkasan `n lulus · n gagal · n dilewati · durasi`, daftar hasil **per file**
  (tombol ▶ untuk menjalankan file itu saja, durasi, jumlah test), detail kegagalan terstruktur
  (nama test, baris, pesan), banner error runner, dan output mentah (collapsible).
- Klik path/kegagalan membuka file test di baris terkait (bus `lib/problems.requestOpenProblem` yang
  sudah dipakai panel Problems).

## 4. Parser output

`web/src/lib/tests-parse.ts` — modul murni (tanpa React/DOM), diuji `web/src/lib/tests-parse.test.ts`:

- `parseTestOutput(output, kind?)` → `{ runner, files, totals, summaryLine, errors }`.
  `kind` boleh kosong: bentuk output dideteksi otomatis (`detectOutputRunner`).
  - **Deno**: `running N tests from ./path`, `name ... ok|FAILED|ignored (Xms)`, pointer kegagalan
    `name => ./file:line:col` + blok `error: …` (maks 16 baris), ringkasan `ok|FAILED | n passed`.
  - **vitest/jest**: baris file (`✓ file (N tests) 3ms`, `❯ file (3 tests | 1 failed)`),
    kegagalan `× name` + pesan `→ …`, ringkasan `Test Files` / `Tests:?` / `Duration`.
  - **pytest / go / cargo**: hasil per file + ringkasan.
  - ANSI escape dilucuti; prefix `./` dinormalkan.
- `failedTestFiles(parsed)` → daftar file gagal (tombol "Yang gagal").
- `collectFailures(parsed)` → semua kegagalan lintas file.
- `guessSourceFile("src/lib/foo.test.ts")` → `src/lib/foo.ts` (juga `_test.ts`, `test_*.py`,
  `*_test.go`, `FooTest.java`).
- `buildFixTestPrompt` / `buildFixAllTestsPrompt` → prompt Build chat.

## 5. "Fix with AI"

Tombol **Fix with AI** ada di tiap kegagalan, per file, dan global ("Fix semua test gagal"). Alurnya
memakai jalur Build chat yang sudah ada (sama seperti aksi AI di PR Inbox):

1. `requestChatOpen()` (`lib/chat-drag`) membuka chat sidebar.
2. `dispatchAutoBuild({ projectId, key, summary, prompt })` (`lib/auto-build-events`) → `ChatSidebar`
   menyalakan mode **build** dan mengirim prompt sebagai pesan user.
3. Prompt memuat: file test, tebakan file sumber, command runner, daftar kegagalan (nama + baris +
   pesan), dan instruksi memakai tool `read_file`/`search_files` (NEXT-1) untuk membaca kedua file,
   memperbaiki kode sumber (bukan melunakkan test), lalu menjalankan ulang test lewat panel Tests.

## 6. i18n

Domain baru `web/src/lib/i18n/messages/{en,id}/tests.ts` (termasuk `nav.tests`), didaftarkan di
`messages/{en,id}/index.ts`. Kunci `tests.status.*` dipakai dinamis (`t(\`tests.status.${status}\`)`).

## 7. Verifikasi

```bash
deno task verify
# fokus:
deno test -A test/tests-runner.test.ts        # deteksi runner + command
npm --prefix web run test -- src/lib/tests-parse.test.ts src/lib/tests-panel-lazy.test.ts
```

Guard yang relevan: `web/src/lib/tests-parse.test.ts` (parser + prompt),
`web/src/lib/tests-panel-lazy.test.ts` (lazy boundary, wiring tab, SSE + Fix with AI),
`test/tests-runner.test.ts` (deteksi + command + route).

## Batasan saat ini

- Belum ada pencarian/filter test per nama, watch mode, atau test gutter per baris (dekorasi editor).
- Hasil run hanya disimpan di memori (hilang saat server restart) dan tidak ada riwayat run.
- Runner dideteksi dari manifest, bukan dari konfigurasi user; pilih runner lewat dropdown.
- Output yang sangat panjang dipotong 400 KB di server.
