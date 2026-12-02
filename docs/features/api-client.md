# Menu API — HTTP client lokal + git (worktree atau repo project)

HTTP client ala Bruno/Postman di dalam aplikasi: collection disimpan **lokal (SQLite)** atau
**di-commit ke git** — dengan **git berbeda** (worktree terpisah di luar repo) atau **git sama**
(folder di dalam repo project).

Status implementasi: **epic LOCAL-A4010B** (API-00) beserta sub-tiket LOCAL-0647FA … LOCAL-D149ED.

## Ringkasan fitur

- Collection **tak terbatas** per project (dibedakan folder + mode storage + scope git).
- Satu request = satu editor tab (`api:${projectId}:${collectionId}:${slug}`).
- Kirim request + lihat response (Pretty / Raw / Headers / Preview).
- Import **Postman v2.1** (collection + environment). `.bru` Bruno = fase berikutnya.
- Commit dan Push adalah **dua aksi terpisah** di panel — hanya untuk scope `worktree`.

## Batasan v1 (disengaja)

| Area     | Didukung                                           | Belum                                               |
| -------- | -------------------------------------------------- | --------------------------------------------------- |
| Auth     | `none`, `bearer`, `basic`, `apiKey` (header/query) | OAuth2, AWSv4, digest, NTLM                         |
| Body     | `none`, `json`, `raw`, `urlencoded`                | `formdata`, file attach                             |
| Variabel | `{{var}}` (kompatibel Postman)                     | script pre-request/test                             |
| Riwayat  | —                                                  | response **tidak** disimpan (transien di state tab) |
| Import   | Postman v2.1                                       | Bruno `.bru`, OpenAPI/Swagger                       |

Response **tidak** dipersist: menutup tab = response hilang. Tidak ada tabel `api_history`.

## Storage `local` — SQLite

Tabel `api_collections`, `api_requests`, `api_environments` (lihat `docs/data-model.md`). Nilai
variabel bertanda `secret` disimpan terenkripsi `enc:v1:` dan **tidak pernah** dikirim balik ke
klien (dimask; klien hanya menerima `hasValue`).

## Storage `git` — dua scope (`api_collections.git_scope`)

Wizard Setup Git menanyakan **sumber git** lebih dulu:

| Scope       | Arti                                | Lokasi file                                  | Commit / Push                       |
| ----------- | ----------------------------------- | -------------------------------------------- | ----------------------------------- |
| `worktree`  | **git berbeda** dengan project      | `{appDataDir}/worktrees/<projectId>/<slug>`  | tombol Commit/Push/Repair panel API |
| `workspace` | **git sama** dengan project (repo) | `<workspace>/api-collections/<slug>`         | panel **Git project** (tombol API disembunyikan) |

Layout isi collection sama untuk kedua scope:

```
api-collection.json          # meta: name, version, auth default, urutan folder
environments/dev.json        # variabel non-secret
environments/dev.local.json  # GITIGNORED — override mesin (non-secret)
users/get-user.json          # 1 request = 1 file; subfolder = folder tree
.gitignore                   # *.local.json
```

Contoh `api-collection.json`:

```json
{
  "name": "Contoh API",
  "version": 1,
  "folders": ["users"]
}
```

Contoh `users/get-user.json`:

```json
{
  "auth": { "in": "header", "token": "{{token}}", "type": "bearer" },
  "body": { "mode": "none", "raw": "" },
  "docs": "Ambil user berdasarkan id.",
  "headers": [],
  "method": "GET",
  "name": "Get user",
  "query": [],
  "url": "{{baseUrl}}/users/{{id}}"
}
```

JSON ditulis **deterministik** (key terurut) supaya diff git stabil.

Alasan default memilih worktree terpisah (bukan menulis di working tree project):
`docs/adr/api-collection-git-worktree.md`. Scope `workspace` ditambahkan supaya collection bisa
ikut alur commit/review project tanpa worktree tambahan.

### Konsekuensi scope `workspace`

- Setup **tidak** membuat commit otomatis (commit milik project; `commitAll` di repo project akan
  men-stage file lain milik user — itu tidak boleh terjadi).
- `git-commit`, `git-push`, `git-repair` ditolak server (`400 git_error`, "commit/push lewat panel
  Git project") dan tombolnya tidak dirender panel API.
- `git-status` membaca status repo project lalu **memfilter** file ke prefix folder collection,
  jadi badge "belum di-commit" tetap akurat.
- Migrasi `git → local` **tidak** menghapus folder di repo project (file milik project). Folder
  hanya dihapus saat collection dihapus, dan hanya bila folder itu (a) di dalam workspace,
  (b) bukan workspace itu sendiri, (c) berisi `api-collection.json`.

## Aturan secret

- Nilai secret **hanya** ada di SQLite terenkripsi.
- File git tidak pernah memuat nilai rahasia — hanya placeholder `{{var}}` yang ditulis user.
- `*.local.json` wajib ada di `.gitignore` (diverifikasi saat setup; file `.gitignore` selalu
  ditulis ulang oleh scaffold — di scope `workspace` file ini ada di folder collection, bukan root
  repo, jadi `.gitignore` project tidak disentuh).
- Test `test/api-client.test.ts` memindai seluruh file worktree dan gagal bila nilai secret muncul.

## Alur Setup Git (wajib sebelum mode git)

Wizard 4 langkah (`ApiGitSetupDialog`), backend `POST …/setup-git`:

1. **Sumber git + prasyarat** — pilih scope (`workspace` = pakai git project, `worktree` = git
   berbeda). Checklist menyesuaikan scope: `workspace_path` ada; workspace adalah git repo (kalau
   bukan: tawaran `git init` + commit awal, atau batal ke mode lokal); folder collection kosong
   atau berisi `api-collection.json` valid (mode **adopsi**); untuk `worktree` juga: branch belum
   ter-checkout. Tombol Lanjut disabled sampai semua hijau — mengganti scope langsung me-refresh
   preflight.
2. **Lokasi** — scope `worktree`: base ref default `HEAD`, branch default `api/<slug>`, path default
   `{appDataDir}/worktrees/<projectId>/<slug>` (ditolak bila di dalam workspace). Scope
   `workspace`: folder relatif di dalam repo project, default `api-collections/<slug>`. Toggle
   "izinkan localhost" + peringatan SSRF.
3. **Pratinjau** — daftar file yang dibuat + (hanya `worktree`) checkbox "commit sekarang".
4. **Terapkan** — hasil (scope, branch/folder, path, commit). Scope `workspace` menampilkan catatan
   bahwa commit/push dikerjakan panel Git project.

Deteksi bentrok (scope `worktree`): branch yang sudah ter-checkout di worktree lain → error 409 +
saran nama branch (`suggestBranchName`). Flow **Repair** tersedia di panel bila worktree
hilang/detached; scope `workspace` yang foldernya hilang memakai **Setup** ulang.

### Migrasi

- `local → git`: jalankan setup (scope apa pun), tulis seluruh request + environment, lalu commit
  **hanya** untuk scope `worktree`.
- `git → local`: impor semua file ke SQLite, lalu:
  - scope `worktree` → **hapus worktree** (`git worktree remove` + `prune`) dan set `storage='local'`;
  - scope `workspace` → folder repo project **dibiarkan** (dilaporkan sebagai `preservedPath`).

`POST …/migrate` dengan body `{ "to": "local" | "git", "setup": { "gitScope": "worktree" | "workspace", … } }`.

## Commit vs Push

- `POST …/git-commit` — `git add` isi worktree + `commit`; **tidak** push.
- `POST …/git-push` — `git push -u origin <branch>`; kredensial memakai helper git user, token tidak
  disimpan aplikasi.
- Keduanya hanya untuk scope `worktree` (lihat tabel scope di atas).

## Guard SSRF (LOCAL-7AD9D7)

Server lokal bisa menembak URL apa pun, termasuk API aplikasi sendiri (cookie `app_token`). Karena
itu `send.ts`:

1. hanya `http`/`https`; `ftp:`, `file:`, `javascript:` → `400 url_not_allowed`;
2. default **blokir** loopback (`127.0.0.0/8`, `::1`, `localhost`), private (`10/8`, `172.16/12`,
   `192.168/16`, `100.64/10`), link-local/metadata (`169.254/16`, `fe80::/10`), dan domain `.local`;
3. **host/port aplikasi sendiri selalu diblok**, walau `allowLocalhost = true` (alamat didaftarkan
   dari `main.ts` lewat `setAppAddress`);
4. cookie & authorization milik aplikasi tidak pernah diteruskan — header hanya berasal dari
   definisi request user (`cookie` dibuang);
5. body response dipotong **2 MB** (`truncated: true`), redirect maksimal 5 hop dan setiap hop
   divalidasi ulang;
6. timeout default **15 s** (override 1–60 s) → `504 timeout`.

Opt-in `allowLocalhost` diset per collection (wizard setup atau `PUT …/api-collections/:id`).

## Endpoint REST

Semua di belakang gate auth `/api/*`:

| Method         | Path                                                                   |
| -------------- | ---------------------------------------------------------------------- |
| GET/POST       | `/api/projects/:id/api-collections`                                    |
| POST           | `/api/projects/:id/api-collections/import` (import ke collection baru) |
| GET/PUT/DELETE | `/api/projects/:id/api-collections/:cid`                               |
| GET            | `…/:cid/preflight?gitScope=&folder=&branch=&worktreePath=`              |
| POST           | `…/:cid/setup-git` · `…/:cid/migrate`                                  |
| GET/POST/PUT   | `…/:cid/requests` (PUT = reorder)                                      |
| GET/PUT/DELETE | `…/:cid/requests/:slug`                                                |
| GET/PUT        | `…/:cid/environments`                                                  |
| POST           | `…/:cid/send`                                                          |
| GET            | `…/:cid/git-status`                                                    |
| POST           | `…/:cid/git-commit` · `…/:cid/git-push` · `…/:cid/git-repair`          |
| POST           | `…/:cid/import/postman` (`mode: preview \| apply`)                     |

Error domain memakai `{ error, message, details? }` dengan `error` =
`not_found | invalid_input | conflict | git_error | url_not_allowed | timeout |
send_failed | storage_mismatch`.

## Frontend

| File                                              | Peran                                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `web/src/lib/api-collections.ts`                  | tipe + klien HTTP (tanpa React), termasuk `ApiGitScope`                                              |
| `web/src/lib/api-collection-flow.ts`              | helper murni alur: `collectionHealth`, `usesProjectGit`, `canCommit/canPush/canRepairWorktree`       |
| `web/src/lib/api-tab.ts`                          | helper murni: `apiTabKey`, `slugify`, `formatBytes`, `formatDuration`, `parseJsonBody`, `statusTone` |
| `web/src/components/ApiPanel.tsx`                 | wrapper `lazy()` (chunk terpisah)                                                                    |
| `web/src/components/api/ApiPanel.tsx`             | tree collection → folder → request, badge git/scope, aksi                                            |
| `web/src/components/api/ApiRequestTab.tsx`        | editor request + response viewer                                                                     |
| `web/src/components/api/ApiGitSetupDialog.tsx`    | wizard setup/migrasi + pilihan scope git                                                             |
| `web/src/components/api/ApiEnvironmentDialog.tsx` | CRUD environment + secret                                                                            |
| `web/src/components/api/ApiImportDialog.tsx`      | import Postman (preview/apply)                                                                       |
| `web/src/components/CurlIcon.tsx`                 | ikon tab API (wordmark `curl`), bukan ikon server                                                    |

Catatan implementasi:

- Dialog di-`lazy()` dari panel; panel di-`lazy()` dari `App.tsx`.
- Monaco hanya dimuat saat sub-tab **Body** dibuka (fallback textarea bila gagal).
- Item request bisa diseret (dragstart mengisi `application/x-rnd-api-request`
  - `text/plain` dan membuka chat sidebar). Chat sidebar saat ini menangani MIME dokumen/tiket;
    payload API diperlakukan sebagai teks sampai ada renderer khusus.

## Troubleshooting

| Gejala                                  | Penyebab                                      | Solusi                                                                    |
| --------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------- |
| Badge `worktree hilang`                 | folder worktree dihapus manual                | tombol **Repair** (prune + re-add dari branch)                            |
| Badge `git project`                     | collection memakai repo project               | commit/push dari panel **Git**, bukan panel API                           |
| Setup gagal "branch sudah ter-checkout" | branch dipakai worktree lain                  | pakai saran nama branch dari wizard (atau pilih scope `workspace`)         |
| Push gagal kredensial                   | remote butuh token/SSH key                    | perbaiki kredensial git user; aplikasi tidak menyimpan token              |
| `url_not_allowed`                       | target loopback/private/`.local`/API aplikasi | aktifkan "izinkan localhost" pada collection (host aplikasi tetap diblok) |
| Response `truncated`                    | body > 2 MB                                   | naikkan batas di `send.ts` bila memang perlu                              |

## Verifikasi

```bash
deno task api:patch          # dry-run anchor App.tsx/backend
deno test -A test/api-client.test.ts test/api-client-git-scope.test.ts
npm --prefix web run test    # api-tab + api-lazy + api-collection-flow guard
deno task check && deno task lint
npm --prefix web run build   # pastikan chunk utama tidak naik
```
