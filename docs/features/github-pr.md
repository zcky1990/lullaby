# Alur Pull Request GitHub (PROD-4 · LOCAL-82B8E0)

Tombol **Buat PR** di tab Git dan tab Review: satu klik membuat pull request di
GitHub memakai token integrasi GitHub project (butuh scope `repo`).

## Bagian

| Lapisan | Berkas |
| --- | --- |
| Integrasi GitHub | `src/integrations/github.ts` — `createPullRequest`, `getPullRequest`, `listPullRequests` |
| Route | `src/server/routes/github-pr.ts` — `handleGithubPrRequest(req)`, dimount di `main.ts` (`router.ts` tidak berubah) |
| Klien web | `web/src/lib/github-pr-api.ts` |
| UI | `web/src/components/git/GitPrButton.tsx` — dipakai `components/git/GitTab.tsx` (toolbar) dan `components/ReviewTab.tsx` (setelah semua perubahan chat Build diterima) |
| Test | `test/github-pr.test.ts` |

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

## Prasyarat

Token GitHub dengan scope `repo` diisi di Settings → Integrasi → GitHub
(`org`, `repo`, `defaultBranch`, `token`).
