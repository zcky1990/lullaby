# Template project (PROD-7 · LOCAL-CA872D)

Project baru bisa dibuat dari template: isi workspace awal, workflow starter,
skill, role, dan provider LLM disiapkan otomatis.

## Format folder `templates/<id>/`

```
templates/<id>/
  template.json      metadata (wajib)
  workspace/         isi workspace awal (boleh kosong)
  workflows/*.yaml   workflow starter — wajib lolos `parseWorkflow`
  skills/*.md        skill workspace → `.agents/skills/<slug>/SKILL.md`
  roles.json         array role awal (opsional) `[{ name, persona }]`
```

`template.json`:

```json
{
  "name": "Starter Project",
  "description": "Kerangka awal",
  "version": "1.0.0",
  "integrations": ["jira"],
  "workflows": ["hello.yaml"],
  "skills": ["project-guide.md"],
  "role": { "name": "Developer", "persona": "Kamu developer…" },
  "roles": [{ "name": "Reviewer", "persona": "Kamu reviewer…" }],
  "llm": [{ "name": "Default", "provider": "openai", "model": "gpt-4o-mini" }]
}
```

- `workflows` / `skills` opsional — bila tidak diisi, **semua** file di folder
  `workflows/` dan `skills/` dipakai.
- `integrations` hanya metadata "integrasi yang diminta" (rahasia tetap diisi
  manual di Project Settings).
- `role`/`roles` digabung dengan `roles.json`; role yang namanya sudah ada
  (dibandingkan tanpa peduli huruf besar/kecil) tidak dibuat ulang.
- Workflow yang invalid (`parseWorkflow` gagal) → template **ditolak** sebelum
  ada file/DB yang ditulis.

Template bawaan: `templates/starter/`.

## Batas & keamanan

| Aturan | Nilai |
| --- | --- |
| `.git` | tidak disalin |
| file > 1 MB | dilewati (`skipped`) |
| jumlah file | maks 500 (`MAX_TEMPLATE_FILES`) |
| total ukuran | maks 10 MB (`MAX_TEMPLATE_BYTES`) |
| symlink | dilewati |
| file yang sudah ada di workspace | **tidak ditimpa** — hanya ditulis bila belum ada |

Folder template dicari relatif modul (`src/server/templates.ts` → `../../templates`),
bisa dioverride lewat env `RND_TEMPLATES_DIR` atau opsi `root` (dipakai test).
Id template dibatasi `^[a-zA-Z0-9][a-zA-Z0-9_.-]*$` sehingga path tidak bisa
keluar dari folder `templates/`.

## Backend

`src/server/templates.ts`

- `listTemplates({ root? })` → `{ root, templates: TemplateSummary[] }`
  (template rusak tetap terdaftar dengan field `error`).
- `applyTemplate(templateId, { name, workspacePath?, root? })` →
  `createProject` + salin `workspace/` + tulis `.workflows/*.yaml` +
  `.agents/skills/*/SKILL.md` + seed role/LLM provider, lalu
  `record("project.created", { projectId, template })`.
  Workflow starter juga disinkronkan ke `workflow_schedules` (cron/event
  langsung aktif). Bila salah satu langkah gagal, project + file + role/provider
  yang sempat dibuat dibatalkan (kompensasi) — tidak ada project setengah jadi.
- `workspacePath` kosong → `appDataDir()/<slug-project>/workspace`.

## Route

Didaftarkan di `main.ts` (sebelum router inti), `router.ts` tidak berubah:

```
GET  /api/templates
POST /api/projects/from-template   body { templateId, name, workspacePath? }
POST /api/projects                 body { …, templateId }  ← dipakai UI
```

`POST /api/projects` dengan `templateId` ditangani handler template (request
di-clone agar router inti tetap bisa membaca bodi yang sama saat tidak ada
`templateId`). Dengan begitu dialog di UI cukup memakai `onCreate` milik
`WorkspacePanel`, sehingga daftar project + project aktif ikut diperbarui.

## UI

- Tombol **"Project dari template"** di panel Workspace
  (`web/src/components/WorkspacePanel.tsx`).
- Dialog `web/src/components/ProjectTemplateDialog.tsx`: daftar template
  (nama, versi, deskripsi, jumlah workflow/skill/file, integrasi, role) + nama
  project + folder workspace opsional.
- Klien API: `web/src/lib/project-templates-api.ts`.
- Teks UI: `web/src/lib/i18n/messages/{id,en}/templates.ts`.

## Test

`deno test -A test/templates.test.ts` — mencakup: template tanpa
`template.json` → error jelas, workflow invalid ditolak (tanpa menulis apa pun),
workspace tidak menimpa file yang ada, `.git`/file > 1 MB dilewati, serta seed
workflow/skill/role/LLM + event `project.created`.
