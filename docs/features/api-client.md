# Menu API — HTTP client lokal + git (worktree, repo project, atau clone)

HTTP client ala Bruno/Postman di dalam aplikasi: collection disimpan **lokal (SQLite)** atau
**di-commit ke git** — dengan **git berbeda** (worktree terpisah di luar repo), **git sama**
(folder di dalam repo project), atau **repo hasil `git clone`**.

Status implementasi: **epic LOCAL-A4010B** (API-00) beserta sub-tiket LOCAL-0647FA … LOCAL-D149ED.

## Ringkasan fitur

- Collection **tak terbatas** per project (dibedakan folder + mode storage + scope/sumber git).
- Satu request = satu editor tab (`api:${projectId}:${collectionId}:${slug}`).
- Kirim request + lihat response (Pretty / Raw / Headers / Preview).
- Import **Postman v2.1** (collection + environment). `.bru` Bruno = fase berikutnya.
- Commit dan Push adalah **dua aksi terpisah** di panel — hanya untuk scope `worktree` (termasuk
  collection hasil `clone`).
- Ganti/pilih **branch** kapan pun setelah setup (dialog branch di panel; bukan untuk `workspace`).

## Batasan v1 (disengaja)

| Area     | Didukung                                           | Belum                                               |
| -------- | -------------------------------------------------- | --------------------------------------------------- |
| Auth     | `none`, `bearer`, `basic`, `apiKey` (header/query) | OAuth2, AWSv4, digest, NTLM                         |
| Body     | `none`, `json`, `raw`, `urlencoded`                | `formdata`, file attach                             |
| Variabel | `{{var}}` (kompatibel Postman)                     | script pre-request/test                             |
| Riwayat  | —                                                  | response **tidak** disimpan (transien di state tab) |
| Import   | Postman v2.1                                       | Bruno `.bru`, OpenAPI/Swagger                       |
| Git      | folder lokal, worktree, repo project, clone        | submodule, sparse checkout, LFS                     |

Response **tidak** dipersist: menutup tab = response hilang. Tidak ada tabel `api_history`.

## Storage `local` — SQLite

Tabel `api_collections`, `api_requests`, `api_environments` (lihat `docs/data-model.md`). Nilai
variabel bertanda `secret` disimpan terenkripsi `enc:v1:` dan **tidak pernah** dikirim balik ke
klien (dimask; klien hanya menerima `hasValue`).

## Storage `git` — scope (`git_scope`) × sumber (`git_source`)

Wizard Setup Git menanyakan **sumber** lebih dulu, lalu (untuk sumber `existing`) **scope**:

| Sumber     | Scope       | Arti                                    | Lokasi file                                    | Commit / Push                       |
| ---------- | ----------- | --------------------------------------- | ---------------------------------------------- | ----------------------------------- |
| `existing` | `worktree`  | **git berbeda** dengan project          | `{appDataDir}/worktrees/<projectId>/<slug>`    | tombol Commit/Push/Repair panel API |
| `existing` | `workspace` | **git sama** dengan project (repo)      | `<workspace>/api-collections/<slug>`           | panel **Git project** (tombol API disembunyikan) |
| `clone`    | `worktree`  | **repo sendiri** hasil `git clone`      | `{appDataDir}/clones/<projectId>/<slug>`       | tombol Commit/Push/Repair panel API |

- Clone selalu memakai **repo sendiri di luar repo project** (`git_scope` disimpan `worktree`), jadi
  repo project tidak dibutuhkan — project tanpa workspace tetap bisa clone.
- Branch collection hasil clone **mengikuti hasil clone** (default branch remote) dan dicatat di
  kolom `branch`; setelah setup bisa diganti lewat dialog branch.
- Tidak ada commit otomatis setelah clone (isi repo milik remote); scaffold hanya ditulis bila repo
  belum punya `api-collection.json`, dan `.gitignore` hanya **ditambahi** baris `*.local.json`.

Layout isi collection sama untuk semua sumber/scope:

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
ikut alur commit/review project tanpa worktree tambahan; sumber `clone` ditambahkan supaya collection
bisa langsung diambil dari repo API yang sudah ada di remote.

### Konsekuensi scope `workspace`

- Setup **tidak** membuat commit otomatis (commit milik project; `commitAll` di repo project akan
  men-stage file lain milik user — itu tidak boleh terjadi).
- `git-commit`, `git-push`, `git-repair`, `git-branch` ditolak server (`400 git_error`, "lewat panel
  Git project") dan tombolnya tidak dirender panel API.
- `git-status` membaca status repo project lalu **memfilter** file ke prefix folder collection,
  jadi badge "belum di-commit" tetap akurat.
- Migrasi `git → local` **tidak** menghapus folder di repo project (file milik project). Folder
  hanya dihapus saat collection dihapus, dan hanya bila folder itu (a) di dalam workspace,
  (b) bukan workspace itu sendiri, (c) berisi `api-collection.json`.

### Konsekuensi sumber `clone`

- Remote URL disimpan di `remote_url` **tanpa kredensial**: URL yang memuat `user:token@host`
  ditolak dengan pesan jelas (token tidak pernah disimpan aplikasi). Pakai SSH key atau git
  credential helper.
- URL dinormalisasi ke protokol pilihan: `org/repo` + `ssh` → `git@github.com:org/repo.git`,
  `https://host/org/repo` + `https` → `https://host/org/repo.git`.
- Folder tujuan clone **wajib kosong** dan di luar workspace project (repo di dalam repo ditolak).
- `git-repair` untuk clone = **clone ulang** dari `remote_url` (`action: "recloned"`); tidak ada
  `worktree add` karena clone bukan worktree repo project.
- Migrasi `git → local` menghapus folder clone (bukan `worktree remove`) — sama seperti keputusan #8.

## Aturan secret

- Nilai secret **hanya** ada di SQLite terenkripsi.
- File git tidak pernah memuat nilai rahasia — hanya placeholder `{{var}}` yang ditulis user.
- `*.local.json` wajib ada di `.gitignore` (diverifikasi saat setup; scaffold menulis file ini di
  folder collection, dan untuk repo hasil clone baris `*.local.json` **ditambahkan** tanpa menimpa
  isi `.gitignore` milik repo).
- Test `test/api-client.test.ts` memindai seluruh file worktree dan gagal bila nilai secret muncul.

## Alur Setup Git (wajib sebelum mode git)

Wizard 4 langkah (`ApiGitSetupDialog`), backend `POST …/setup-git`:

1. **Sumber + prasyarat** — dropdown sumber:
   - **Buka folder/worktree lokal (`existing`)** → pilih scope (`workspace` = pakai git project,
     `worktree` = git berbeda). Checklist: `workspace_path` ada; workspace adalah git repo (kalau
     bukan: tawaran `git init` + commit awal); folder collection kosong atau berisi
     `api-collection.json` valid (mode **adopsi**); untuk `worktree` juga branch belum ter-checkout.
   - **Clone dari git remote (`clone`)** → pilih protokol **SSH** atau **HTTPS** + isi URL.
     Checklist: URL valid (tanpa kredensial) dan folder tujuan clone kosong. Repo project tidak
     diperiksa karena clone tidak memakainya.

   Tombol Lanjut disabled sampai semua hijau — mengganti sumber/scope langsung me-refresh preflight.
2. **Lokasi** — `existing` + `worktree`: base ref default `HEAD`, branch default `api/<slug>`, path
   default `{appDataDir}/worktrees/<projectId>/<slug>` (ditolak bila di dalam workspace).
   `existing` + `workspace`: folder relatif di dalam repo project, default
   `api-collections/<slug>`. `clone`: folder tujuan (default
   `{appDataDir}/clones/<projectId>/<slug>`) — branch **tidak** ditanyakan karena mengikuti hasil
   clone. Path bisa diketik atau dipilih lewat dialog folder native. Toggle "izinkan localhost" +
   peringatan SSRF.
3. **Pratinjau** — `existing`: daftar file yang dibuat + (hanya `worktree`) checkbox "commit
   sekarang"; `clone`: URL + folder tujuan + catatan bahwa isi diambil dari remote tanpa commit.
4. **Terapkan** — hasil (sumber, scope, branch/folder, path, commit). Scope `workspace` menampilkan
   catatan bahwa commit/push dikerjakan panel Git project.

Deteksi bentrok (scope `worktree`): branch yang sudah ter-checkout di worktree lain → error 409 +
saran nama branch (`suggestBranchName`). Flow **Repair** tersedia di panel bila worktree/clone
hilang atau detached; scope `workspace` yang foldernya hilang memakai **Setup** ulang.

### Ganti branch setelah setup

Panel menampilkan nama branch sebagai tombol (worktree/clone saja) → dialog branch
(`ApiBranchesDialog`, lazy-loaded):

- `GET …/git-branches` → `{ current, detached, dirtyCount, canSwitch, reason, local[], remote[] }`,
- `POST …/git-branch` body `{ name, create?: boolean }` → checkout (branch remote otomatis jadi
  branch lokal yang tracking) atau buat branch baru.

Aturan: worktree/clone harus **bersih** (perubahan belum di-commit memblokir checkout) dan bukan
scope `workspace`.

### Migrasi

- `local → git`: jalankan setup (sumber/scope apa pun), tulis seluruh request + environment, lalu
  commit **hanya** untuk scope `worktree` sumber `existing`.
- `git → local`: impor semua file ke SQLite, lalu:
  - scope `worktree` → **hapus worktree** (`git worktree remove` + `prune`);
  - sumber `clone` → hapus folder clone;
  - scope `workspace` → folder repo project **dibiarkan** (dilaporkan sebagai `preservedPath`).

`POST …/migrate` dengan body
`{ "to": "local" | "git", "setup": { "gitSource": "existing" | "clone", "gitScope": "worktree" | "workspace", … } }`.

## Commit vs Push

- `POST …/git-commit` — `git add` isi worktree + `commit`; **tidak** push.
- `POST …/git-push` — `git push -u origin <branch>`; kredensial memakai helper git user, token tidak
  disimpan aplikasi.
- Keduanya tersedia untuk `worktree` (baik `existing` maupun `clone`), tidak untuk `workspace`.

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

| Method         | Path                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------- |
| GET/POST       | `/api/projects/:id/api-collections`                                                          |
| POST           | `/api/projects/:id/api-collections/import` (import ke collection baru)                       |
| GET/PUT/DELETE | `/api/projects/:id/api-collections/:cid`                                                     |
| GET            | `…/:cid/preflight?gitSource=&cloneUrl=&cloneProtocol=&gitScope=&folder=&branch=&worktreePath=` |
| POST           | `…/:cid/setup-git` · `…/:cid/migrate`                                                        |
| GET/POST/PUT   | `…/:cid/requests` (PUT = reorder)                                                            |
| GET/PUT/DELETE | `…/:cid/requests/:slug`                                                                      |
| GET/PUT        | `…/:cid/environments`                                                                        |
| POST           | `…/:cid/send`                                                                                |
| GET            | `…/:cid/git-status` · `…/:cid/git-branches`                                                  |
| POST           | `…/:cid/git-commit` · `…/:cid/git-push` · `…/:cid/git-repair` · `…/:cid/git-branch`           |
| POST           | `…/:cid/import/postman` (`mode: preview \| apply`)                                            |

Error domain memakai `{ error, message, details? }` dengan `error` =
`not_found | invalid_input | conflict | git_error | url_not_allowed | timeout |
send_failed | storage_mismatch`.

## Frontend

| File                                              | Peran                                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `web/src/lib/api-collections.ts`                  | tipe + klien HTTP (tanpa React), termasuk `ApiGitScope`, `ApiGitSource`, `ApiBranchList`                      |
| `web/src/lib/api-collection-flow.ts`              | helper murni alur: `collectionHealth`, `usesProjectGit`, `isCloneCollection`, `canCommit/canPush/canSwitchBranch`, `cloneUrlError` |
| `web/src/lib/api-tab.ts`                          | helper murni: `apiTabKey`, `slugify`, `formatBytes`, `formatDuration`, `parseJsonBody`, `statusTone`           |
| `web/src/components/ApiPanel.tsx`                 | wrapper `lazy()` (chunk terpisah)                                                                            |
| `web/src/components/api/ApiPanel.tsx`             | tree collection → folder → request, badge git/scope/sumber, aksi                                              |
| `web/src/components/api/ApiRequestTab.tsx`        | editor request + response viewer                                                                             |
| `web/src/components/api/ApiGitSetupDialog.tsx`    | wizard setup/migrasi + dropdown sumber (existing/clone) + protokol & URL clone                                |
| `web/src/components/api/ApiBranchesDialog.tsx`    | pemilih/pembuat branch setelah setup                                                                         |
| `web/src/components/api/ApiEnvironmentDialog.tsx` | CRUD environment + secret                                                                                    |
| `web/src/components/api/ApiImportDialog.tsx`      | import Postman (preview/apply)                                                                               |
| `web/src/components/CurlIcon.tsx`                 | ikon tab API (wordmark `curl`), bukan ikon server                                                            |

Catatan implementasi:

- Dialog di-`lazy()` dari panel; panel di-`lazy()` dari `App.tsx` (guard: `api-lazy.test.ts`,
  `api-dialogs-ui.test.ts`).
- Monaco hanya dimuat saat sub-tab **Body** dibuka (fallback textarea bila gagal).
- Item request bisa diseret (dragstart mengisi `application/x-rnd-api-request`
  - `text/plain` dan membuka chat sidebar). Chat sidebar saat ini menangani MIME dokumen/tiket;
    payload API diperlakukan sebagai teks sampai ada renderer khusus.

## Troubleshooting

| Gejala                                  | Penyebab                                      | Solusi                                                                    |
| --------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------- |
| Badge `worktree hilang`                 | folder worktree/clone dihapus manual          | tombol **Repair** (worktree: re-add dari branch · clone: clone ulang)      |
| Badge `git project`                     | collection memakai repo project               | commit/push/branch dari panel **Git**, bukan panel API                     |
| Badge `clone`                           | collection hasil `git clone` remote           | branch bisa diganti dari panel API; push memakai kredensial git user       |
| Setup gagal "branch sudah ter-checkout" | branch dipakai worktree lain                  | pakai saran nama branch dari wizard (atau pilih sumber `clone`)            |
| Clone gagal auth                        | remote butuh token/SSH key                    | siapkan SSH key / credential helper; token di URL **ditolak**              |
| Clone gagal "folder harus kosong"       | folder tujuan sudah berisi                    | pilih subfolder yang ditawarkan wizard atau folder lain                    |
| Ganti branch ditolak                    | ada file belum di-commit                      | commit dulu dari panel API                                                 |
| Push gagal kredensial                   | remote butuh token/SSH key                    | perbaiki kredensial git user; aplikasi tidak menyimpan token               |
| `url_not_allowed`                       | target loopback/private/`.local`/API aplikasi | aktifkan "izinkan localhost" pada collection (host aplikasi tetap diblok)  |
| Response `truncated`                    | body > 2 MB                                   | naikkan batas di `send.ts` bila memang perlu                               |

## Verifikasi

```bash
deno task api:patch          # dry-run anchor App.tsx/backend
deno test -A test/api-client.test.ts test/api-client-git-scope.test.ts test/api-client-clone.test.ts
npm --prefix web run test    # api-tab + api-lazy + api-collection-flow + api-dialogs-ui guard
deno task check && deno task lint
npm --prefix web run build   # pastikan chunk utama tidak naik
```
