# Code hosting: GitHub · GitLab · Bitbucket (NEXT-8 · LOCAL-5E7F94)

Sejak NEXT-8, tombol **Buat PR** di tab Git/Review, sub-tab **Pull Requests**
(PR Inbox), dan Automation `autoOpenPrAfterReview` tidak lagi hardcode GitHub.
Semuanya lewat satu interface `CodeHostIntegration`, dengan provider yang
dipilih per project (**Project Settings → Code**).

## Berkas

- **Interface + helper** — `src/integrations/code-host.ts`: `CodeHostIntegration`,
  `CodeHostResult`, `checksFromCounts`, `emptyChecksReport`, `normalizeLimit`,
  `normalizeRequestNumber`.
- **GitHub** — `src/integrations/github.ts`: fungsi lama tetap ada (tanpa
  regresi) plus adapter `createGithubCodeHost(cfg)`.
- **GitLab** — `src/integrations/gitlab.ts`: `createMergeRequest`,
  `getMergeRequest`, `listMergeRequests`, `listMergeRequestsWithChecks`,
  `mergeMergeRequest`, `listMergeRequestNotes`, `getMergeRequestChecksReport`,
  `testGitlab`, adapter `createGitlabCodeHost`.
- **Bitbucket** — `src/integrations/bitbucket.ts`: `createBitbucketPullRequest`,
  `getBitbucketPullRequest`, `listBitbucketPullRequests`,
  `listBitbucketPullRequestsWithChecks`, `mergeBitbucketPullRequest`,
  `listBitbucketPullRequestComments`, `getBitbucketChecksReport`, `testBitbucket`,
  adapter `createBitbucketCodeHost`.
- **Resolusi provider** — `src/server/code-host.ts`: `resolveCodeHost`,
  `activeCodeHostProvider`, `listCodeHostProviders`, `readCodeHostProvider` /
  `writeCodeHostProvider`.
- **Route** — `src/server/routes/github-pr.ts`: `handleGithubPrRequest(req)`
  melayani path `…/code-host/…` maupun `…/github/…`.
- **Automation** — `src/server/automation.ts`: `openPullRequest()` memakai
  `resolveCodeHost` dan mencatat event `${provider}.pull_request_created`.
- **Klien web** — `web/src/lib/code-host.ts` + hook `web/src/hooks/useCodeHost.ts`.
- **UI** — `web/src/components/CodeHostSettings.tsx` (pemilih provider di Project
  Settings → Code), `GitPrButton.tsx`, `GitPrInbox.tsx`, `GitTab.tsx`,
  `ReviewTab.tsx`, `WorktreePanel.tsx`.
- **Form integrasi** — `web/src/lib/integrations.ts`: singleton `github`,
  `gitlab`, `bitbucket`.
- **Test** — `test/code-host.test.ts` (Deno, mock fetch),
  `web/src/lib/code-host.test.ts` (vitest).

## Pemilihan provider

Urutan resolusi (`src/server/code-host.ts`):

1. override eksplisit `?provider=gitlab|bitbucket|github` pada request,
2. setelan project `code_host_provider:<projectId>` di `app_settings` (ditulis
   pemilih provider di Project Settings → Code),
3. provider pertama yang integrasinya ada: **GitHub → GitLab → Bitbucket**.

Bila provider terpilih tidak punya integrasi, resolusi jatuh ke langkah 3.
`resolveCodeHost` mengembalikan `{ ok: false, error }` berisi pesan yang siap
ditampilkan (mis. "Token GitLab belum diisi (butuh scope `api`).").

## API

```
GET  /api/projects/:id/code-host                # { active, providers[...] }
POST /api/projects/:id/code-host  { provider }  # simpan provider aktif project
```

Alur PR/MR (path lama `…/github/…` tetap jalan; `…/code-host/…` adalah alias):

```
POST /api/projects/:id/code-host/pull-request   body { title?, body?, head?, base?, draft?, generate?, ticketId? }
GET  /api/projects/:id/code-host/pull-request?number=15
GET  /api/projects/:id/code-host/pull-request?head=branch
GET  /api/projects/:id/code-host/pulls?state=open&limit=10&checks=1
POST /api/projects/:id/code-host/pulls/15/merge     body { method?, commitTitle?, commitMessage?, sha? }
POST /api/projects/:id/code-host/pulls/15/checkout
GET  /api/projects/:id/code-host/pulls/15/comments
GET  /api/projects/:id/code-host/pulls/15/checks
```

Respons daftar/detail menyertakan `provider` dan `requestKind` (`PR`/`MR`)
supaya UI bisa memakai istilah yang benar. Kegagalan upstream tetap dipetakan
jadi HTTP 502 + `upstreamStatus` + `detail`, konfigurasi belum lengkap → 400.

## GitLab (`src/integrations/gitlab.ts`)

- Base URL default `https://gitlab.com` (self-hosted: isi `baseUrl`, endpoint
  menjadi `<baseUrl>/api/v4/...`).
- `projectId` menerima id numerik (`12345`) **atau** path (`group/project`) —
  keduanya di-`encodeURIComponent` menjadi `:id`.
- Token (scope `api`) dikirim sebagai `PRIVATE-TOKEN` sekaligus
  `Authorization: Bearer` (kompatibel PAT maupun OAuth token).
- `POST /projects/:id/merge_requests` dengan `source_branch`, `target_branch`,
  `remove_source_branch: true`; **draft** memakai prefix judul `Draft: …`
  (GitLab tidak punya field draft).
- Nomor MR = `iid` (bukan `id`).
- **Status pipeline** diambil dari `GET …/merge_requests/:iid/pipelines?per_page=1`:
  `success`/`skipped` → lulus, `failed`/`canceled` → gagal, status lain →
  pending. Job gagal diambil dari
  `GET /projects/:id/pipelines/:pipeline_id/jobs?scope[]=failed`.
- `mergeable` dari `has_conflicts` + `detailed_merge_status` (`mergeable` →
  `mergeable: true`, konflik → `false` + `dirty`, status lain → `mergeable: null`
  + nama statusnya sehingga UI menandai "terblokir").
- Merge: `PUT …/merge_requests/:iid/merge` — hanya `squash` yang dikenali
  GitLab; metode `rebase` diperlakukan sebagai merge biasa.
- Komentar: `GET …/merge_requests/:iid/notes` (note `system` dilewati).

## Bitbucket (`src/integrations/bitbucket.ts`)

- Base URL default `https://api.bitbucket.org/2.0`; butuh `workspace` + `repo`
  (slug).
- Auth: access token → `Authorization: Bearer`, atau app password dengan
  `username` terisi → `Authorization: Basic base64(username:token)`.
- `POST /repositories/:workspace/:repo/pullrequests` dengan `source.branch.name`
  / `destination.branch.name`.
- **Status check** = `GET …/commit/:sha/statuses`: `SUCCESSFUL` lulus,
  `INPROGRESS` pending, sisanya gagal.
- Bitbucket tidak punya `mergeable`: PR `OPEN` dianggap `mergeable: true`
  (`clean`); konflik baru ketahuan saat merge (409/400 dari API).
- Merge: `POST …/pullrequests/:id/merge` dengan `merge_strategy` (`merge_commit`
  / `squash` / `fast_forward`).
- Komentar: `GET …/pullrequests/:id/comments`; komentar dengan `inline.path`
  dipetakan ke `kind: "review"`.

## Token & secret

Token disimpan di integrasi project (`project_integrations.config`) dan
dienkripsi otomatis oleh `src/secrets/fields.ts` (`enc:v1:`) karena field
`token` ada di `SECRET_CONFIG_KEYS`. `getIntegration()` mendekripsi saat dibaca;
respons API ke renderer selalu di-masking (`maskConfigSecrets`, `?secrets=1`).

## UI

- **Project Settings → Code**: tambah integrasi GitHub/GitLab/Bitbucket, lalu
  pilih **Provider code hosting aktif** (`CodeHostSettings.tsx`). Pemilih hanya
  muncul bila minimal satu integrasi code hosting terpasang.
- **Tab Git**: `useCodeHost(projectId)` mengambil provider aktif; tombol berubah
  jadi **Buat MR** untuk GitLab, dan sub-tab PR Inbox memakai label
  "Merge Requests" + "Buka di GitLab/Bitbucket".
- `GitPrButton`/`GitPrInbox` tetap memanggil endpoint yang sama — server yang
  memilih provider.

## Batasan yang diketahui

- Workflow release (`src/server/workflow/release.ts`, `pr_link`) masih khusus
  GitHub.
- Komentar inline GitLab (discussions dengan `position`) belum dipetakan ke
  `path`/`diffHunk` — baru notes percakapan.
- Bitbucket Server/Data Center (API 1.0) belum didukung; modul ini untuk
  Bitbucket Cloud REST 2.0.

## Test

- `test/code-host.test.ts`: payload & header GitLab/Bitbucket, pemetaan error
  (401/404/409/422), pipeline/status → `checks`, `mergeable`, merge per metode,
  komentar, adapter GitHub tanpa regresi, resolusi provider, dan route
  `/code-host` (termasuk tautan MR ke deskripsi tiket lokal).
- `web/src/lib/code-host.test.ts`: label provider, `MR` vs `PR`, daftar provider
  siap pakai.
