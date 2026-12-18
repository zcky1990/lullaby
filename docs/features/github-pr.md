# Alur Pull Request GitHub (PROD-4 · LOCAL-82B8E0)

Tombol **Buat PR** di tab Git dan tab Review: satu klik membuat pull request di
GitHub memakai token integrasi GitHub project (butuh scope `repo`).

Sejak **NEXT-7 (`LOCAL-95E5B8`)** tab Git juga punya sub-tab **Pull Requests**
(PR Inbox): daftar PR terbuka + status CI, `mergeable`, Merge / Squash / Rebase,
checkout branch PR, viewer komentar review, dan dua aksi AI.

## Bagian

| Lapisan | Berkas |
| --- | --- |
| Integrasi GitHub | `src/integrations/github.ts` — `createPullRequest`, `getPullRequest`, `listPullRequests`, `listPullRequestsWithChecks`, `mergePullRequest`, `listPullRequestComments`, `listFailedCheckRuns` |
| Route | `src/server/routes/github-pr.ts` — `handleGithubPrRequest(req)`, dimount di `main.ts` (`router.ts` tidak berubah) |
| Klien web | `web/src/lib/github-pr-api.ts` (+ helper murni `web/src/lib/pr-inbox.ts`) |
| UI | `web/src/components/git/GitPrButton.tsx` (toolbar Git + tab Review), `web/src/components/git/GitPrInbox.tsx` (sub-tab Pull Requests di `GitTab.tsx`) |
| i18n | `web/src/lib/i18n/messages/{id,en}/git.ts` — domain `git.pr.inbox.*` |
| Test | `test/github-pr.test.ts` (Deno), `web/src/lib/pr-inbox.test.ts` (vitest) |

## API

```
POST /api/projects/:id/github/pull-request
     body { title?, body?, head?, base?, draft?, generate?, providerId?, ticketId? }
GET  /api/projects/:id/github/pull-request?number=12      # detail: state, mergeable, checks
GET  /api/projects/:id/github/pull-request?head=branch     # daftar PR (default: open)
```

- Token diambil dari integrasi GitHub project (`getIntegration(projectId, "github")`).
- `head` default = branch aktif workspace; `base` default = `defaultBranch`
  integrasi (`main`). `project.github_repo` (`org/repo`) dipakai sebagai fallback
  bila integrasi belum mengisi `org`/`repo`.
- `generate: true` → judul/body dibuat LLM dari `git diff`
  (`collectCodeReviewContext` + satu kali `chat/completions`); dilewati kalau
  belum ada provider LLM, jadi PR tetap bisa dibuat.
- `ticketId` → URL PR ditambahkan ke deskripsi tiket lokal (`updateLocalTicket`,
  idempoten).
- `?secrets=1` → respons menyertakan `integration` yang sudah di-masking
  (`maskConfigSecrets`), berguna untuk memastikan org/repo terbaca.

Kegagalan GitHub (401/403/404/422) dipetakan jadi `GithubResult` terstruktur —
tidak ada error mentah yang dilempar. Route mengembalikan HTTP 502 +
`upstreamStatus` untuk kegagalan upstream, dan 400 untuk konfigurasi yang belum
lengkap (mis. token kosong).

## PR Inbox (NEXT-7 · LOCAL-95E5B8)

```
GET  /api/projects/:id/github/pulls?state=open&limit=10&checks=1   # PR + checks + mergeable
POST /api/projects/:id/github/pulls/12/merge     body { method?: "merge"|"squash"|"rebase" }
POST /api/projects/:id/github/pulls/12/checkout                     # fetch + checkout branch PR
GET  /api/projects/:id/github/pulls/12/comments                     # komentar review + percakapan
GET  /api/projects/:id/github/pulls/12/checks                       # checks + check-run gagal (log)
```

- **Daftar** (`pulls`) memanggil `GET /repos/:org/:repo/pulls` lalu mengagregasi
  `check-runs` per commit head (`head.sha`) — `checks.state` =
  `success`/`failure`/`pending`/`none`. `checks=0` mematikan panggilan check-run.
  Respons daftar sering berisi `mergeable: null` (GitHub menghitungnya asinkron),
  jadi setelah PR dipilih `GitPrInbox` memakai `mergeable`/`mergeableState` dari
  `GET /pulls/:n/checks` lewat `applyMergeDetail()` (`web/src/lib/pr-inbox.ts`)
  sebelum menilai `canMergePullRequest` — tanpa itu tombol Merge tetap terkunci.
- **Merge** memakai `PUT /repos/:org/:repo/pulls/:n/merge`: 405 (belum bisa
  di-merge) dan 409 (head bergeser) diteruskan sebagai kegagalan upstream (502)
  dengan pesan GitHub. Aksi dicatat sebagai `github.pr_merged`.
- **Checkout** mengambil branch head PR dari detail GitHub lalu
  `git fetch origin <branch>` (best-effort) + `git checkout`/`git checkout -b`
  di workspace project; dicatat sebagai `github.pr_checked_out`.
- **Komentar** menggabungkan `GET /pulls/:n/comments` (inline, ada `diff_hunk` +
  path/line) dan `GET /issues/:n/comments` (percakapan), diurutkan terlama dulu.
- **Checks gagal** = check-run commit head yang `completed` tapi bukan
  `success`/`neutral`/`skipped`, beserta `output.title/summary/text` (dipotong
  4.000 karakter) dan annotation (`/check-runs/:id/annotations`, maks 20).

### Aksi AI

Kedua tombol di `GitPrInbox` memulai **Build chat** dengan konteks PR lewat event
`rnd:auto-build` (`web/src/lib/auto-build-events.ts`) yang sudah dipakai
auto-build tiket; `AutoBuildDetail.prompt` (opsional) berisi prompt siap pakai
sehingga `ChatSidebar` tidak perlu tahu soal PR:

| Tombol | Prompt (`web/src/lib/pr-inbox.ts`) | Isi |
| --- | --- | --- |
| **Tangani komentar dengan AI** | `buildReviewCommentsPrompt` | nomor/judul PR, branch head, tiap komentar (lokasi `path:line`, `@author`, body, `diff_hunk`) |
| **Analisis & perbaiki CI gagal** | `buildFailedChecksPrompt` | nomor/judul PR, tiap check gagal (nama, kesimpulan, `output.text`, annotation, `detailsUrl`) |

Prompt sengaja **tidak** diawali `Kerjakan tiket <KEY>:` supaya server tidak
menjalankan automation PROD-5 (`ticketKeyFromPrompt`); `key` event diisi
`PR-<number>` hanya sebagai penanda.

## Prasyarat

Token GitHub dengan scope `repo` diisi di Settings → Integrasi → GitHub
(`org`, `repo`, `defaultBranch`, `token`).
