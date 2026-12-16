# Release checklist (PROD-9)

Workflow builtin untuk merilis project: changelog dari `git log`, version bump, commit + tag, lalu
notifikasi ke channel. Semua dalam satu DAG dan **default `dry_run=1`** karena workflow ini menulis
git history.

- Workflow: `.workflows/release-checklist.yaml` (slug `release-checklist`)
- Helper/CLI: `src/server/workflow/release.ts` (`deno run -A src/server/workflow/release.ts`)
- Helper git: `src/integrations/git.ts` → `logRange`, `latestTag`, `stageAll`, `createTag`
- Skill: `.agents/skills/release-checklist/SKILL.md`
- Test: `test/release-workflow.test.ts`

## Step

```mermaid
flowchart LR
  commits[commits · git log] --> changelog[changelog · chat.completion]
  changelog --> version[version · bump deno.json]
  version --> commit_tag[commit_tag · add/commit/tag]
  commit_tag --> pr_link[pr_link · tautan PR]
  changelog --> notify[notify · notification]
  commit_tag --> notify
  pr_link --> notify
```

| Step | Jenis | Ringkasan |
| --- | --- | --- |
| `commits` | shell | `git log <from_ref>..HEAD` (default tag terakhir) → rencana + daftar commit per kategori |
| `changelog` | `chat.completion` | LLM meringkas ke Breaking Changes / Features / Fixes / Lainnya |
| `version` | shell | baca versi dari `deno.json` (fallback `package.json`), tulis kembali; `outputs.next` = versi baru |
| `commit_tag` | shell | `git add -A` → `git commit -m "chore(release): vX.Y.Z"` → `git tag vX.Y.Z` |
| `pr_link` | shell | tautan PR (PROD-4) dari param `pr_url` atau deteksi PR terbuka branch aktif |
| `notify` | `notification` | changelog + tautan PR ke channel terpilih |

## Param

| Param | Default | Keterangan |
| --- | --- | --- |
| `version` | `patch` | `major` \| `minor` \| `patch` \| `auto` atau versi eksplisit `X.Y.Z` |
| `dry_run` | `1` | `1` = cetak rencana saja; `0` = eksekusi (tulis file + commit + tag) |
| `from_ref` | `""` | Ref awal changelog (mis. `v0.1.0`); kosong = tag terakhir |
| `push` | `0` | `1` = izinkan `git push --follow-tags` (default **tidak** push) |
| `channel` | `release` | Channel Global Settings → Notifications |
| `pr_url` | `""` | Tautan PR manual; kosong = dideteksi otomatis |

## Keselamatan

- `dry_run` default `1` di workflow **dan** di helper (`RELEASE_DRY_RUN`/`dry_run` kosong → `1`;
  `commitAndTag` tanpa `dryRun` → dry run).
- `dry_run=1` tidak menulis file versi, tidak `git add`/`commit`/`tag`, dan tidak push.
- `push` hanya jalan bila `push=1` (atau `RELEASE_PUSH=1`).
- Tag yang sudah ada → step gagal (`Tag vX.Y.Z sudah ada`), tidak menimpa.
- `logRange` melempar error bila `git log <range>` gagal (mis. `from_ref` tidak dikenal) supaya
  changelog kosong tidak lolos diam-diam.
- Konfirmasi manual: baca log step `version` + `commit_tag` sebelum menjalankan ulang dengan
  `dry_run=0`.

## Version bump

- Sumber versi: `deno.json` lalu `package.json` (field `version` pertama).
- Penulisan hanya mengganti nilai `"version"` → format/indentasi file tetap.
- Level bump mengikuti semver (`major` → reset minor/patch, `minor` → reset patch).

## Changelog

- Kategori ditentukan dari subject commit: `type!:` / `BREAKING CHANGE` → `breaking`,
  `feat` → `feat`, `fix` → `fix`, sisanya `other` (`src/server/workflow/release.ts`).
- `renderChangelog` menghasilkan changelog deterministik (dipakai sebagai bahan prompt LLM dan
  fallback bila LLM tidak dipakai).

## CLI helper

```bash
RELEASE_ACTION=plan|changelog|bump|commit-tag|pr-link \
RELEASE_VERSION=minor|0.2.0 \
RELEASE_FROM_REF=v0.1.0 \
RELEASE_DRY_RUN=1 RELEASE_PUSH=0 \
deno run -A src/server/workflow/release.ts
```

Saat step punya `outputs:`, helper menulis `next=<versi>` ke `$DAGU_OUTPUT_FILE` sehingga
`commit_tag` memakai `${steps.version.outputs.next}` (tidak bump dua kali).

## Prasyarat

- Global Settings → **LLM Providers** (step `changelog`).
- Global Settings → **Notifications**: channel sesuai param `channel`.
- Integrasi **GitHub** project (opsional) untuk `pr_link` otomatis.
- Role `Release Manager` (opsional) — persona ada di skill `.agents/skills/release-checklist`.
