# Tool chat Menu API — AI mengakses collection & menambah sample

Agent chat bisa membaca **Menu API** (tab API collection) dan langsung menambahkan **sample
request**, tanpa membuka tab API. Implementasi: `src/server/chat/api-tools.ts` + registrasi di
`src/server/chat/tools.ts`.

## Kenapa

Saat mengembangkan API di workspace, agent sering butuh menuliskan contoh request (sample) ke
collection yang sedang dipakai. Sebelumnya itu hanya bisa lewat UI. Sekarang agent bisa:

- menemukan collection yang ada (id/slug/nama, storage, branch, jumlah sample),
- membaca sample yang sudah tersimpan,
- menambah sample baru,
- memperbaiki sample yang salah ketik.

Penting: tool **bukan** hanya untuk storage `local`. Bila pilihan collection adalah **git**
(`worktree`, repo project, atau hasil `clone`), tool menulis file JSON langsung di folder collection
— sama seperti editor request di tab API.

## Tool

| Tool                   | Mode        | Fungsi                                                                 |
| ---------------------- | ----------- | ---------------------------------------------------------------------- |
| `list_api_collections` | Plan + Build | Daftar collection project + `storage`, `gitScope`/`gitSource`, branch, `requestCount` |
| `get_api_collection`   | Plan + Build | Detail satu collection + ringkasan sample + environment (secret dimask); kirim `slug` untuk detail satu request |
| `create_api_request`   | Build       | Tambah sample request (name, method, url, folder, headers, query, body, auth, docs) |
| `update_api_request`   | Build       | Patch sample by `slug` (partial; field yang tidak dikirim tidak berubah) |

Alamat collection boleh berupa **id**, **slug**, atau **nama** — agent tidak perlu hafal UUID.
Mutasi diterapkan langsung (tanpa tab Review), sama seperti tool dokumen/tiket.

## Dispatch storage

| `collection.storage` | Ditulis ke                                        | Catatan                                              |
| -------------------- | ------------------------------------------------- | ---------------------------------------------------- |
| `local`              | tabel `api_requests` (SQLite)                     | `slug` = slug nama; `folder` field terpisah          |
| `git`                | `<worktreePath>/<folder>/<slug>.json`             | `slug` memuat folder; commit/push lewat panel API/Git |

Collection git tanpa `worktreePath` (belum Setup Git) menghasilkan pesan jelas, bukan error 400
mentah: `Error: Collection git ini belum punya worktree/folder. Jalankan Setup Git di panel API dulu.`

## Aturan secret

- Nilai `secret` pada header/query dan `token`/`password`/`value` pada auth **dimask** `••••••`
  sebelum dikirim ke LLM.
- Saat `update_api_request`, nilai mask dikembalikan dari data tersimpan (dicocokkan per `key`,
  fallback index) sehingga rahasia tidak tertimpa placeholder.
- Environment hanya dibaca (nama + key + `secret`); tidak ada tool untuk menulis environment.

## Contoh alur agent

1. `list_api_collections` → pilih `Backend API` (`storage: git`, branch `api/backend`).
2. `get_api_collection { collection: "backend-api" }` → lihat sample `users/get-user`.
3. `create_api_request { collection: "backend-api", name: "Create user", method: "POST",
   url: "{{baseUrl}}/users", body: { mode: "json", raw: "{\"name\":\"A\"}" }, docs: "Contoh create" }`
   → file `users/create-user.json` muncul di collection git dan langsung tampil di tab API.
4. `update_api_request { collection: "backend-api", slug: "users/create-user", url: "{{baseUrl}}/v2/users" }`.

## Batasan

- Tidak ada tool `send` (request keluar tetap dari tab API; guard SSRF di `send.ts`).
- Tidak ada tool hapus request/collection, setup/migrasi git, import Postman, atau tulis environment.
- Response API tidak pernah disimpan, jadi tidak ada yang bisa dibaca agent.

## Test

```bash
deno test -A test/api-chat-tools.test.ts
```

Test mencakup catalog + `toolsFor`, CRUD sample di storage `local`, dispatch ke file worktree untuk
collection `git`, dan masking nilai secret.
