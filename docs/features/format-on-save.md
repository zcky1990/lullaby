# Format on save (VSX-4)

Rutinitas harian VS Code: file diformat **sebelum** disimpan.

Sebelum VSX-4 format hanya manual: `Shift+Alt+F` / aksi Monaco (`features/format` + LSP), atau
provider bawaan CSS/HTML/JSON/TS.

## Setelan

| | |
| --- | --- |
| Key | `app_settings.editor_format_on_save` (`"true"` / `"false"`, default **off**) |
| API | `GET /api/settings/editor` → `{ formatOnSave }`, `PUT /api/settings/editor` |
| UI | Global Settings → **Appearance → Editor** → *Format file saat menyimpan* |
| Cache klien | `web/src/lib/editor-save-settings.ts` (dimuat sekali, dipakai jalur simpan) |

Default **off** = perilaku lama: `Cmd/Ctrl+S` menulis konten apa adanya.

## Alur simpan

```
Cmd/Ctrl+S / tombol Simpan
  → App.tsx: saveFile(path, content)
  → formatContentForSave(path, content)      web/src/lib/format-on-save.ts
      ├─ setelan off            → konten apa adanya
      ├─ bahasa tanpa formatter → dilewati (tanpa error)
      ├─ editor hidup dicari di registry per path (diisi MonacoViewer)
      ├─ editor.action.formatDocument dijalankan
      │    ├─ isi model terbaru → yang disimpan
      │    └─ gagal → konten asli + toast ringan (simpan tidak diblokir)
  → PUT /api/projects/:id/files/content
```

Simpan tidak pernah diblokir oleh format: kegagalan aksi hanya memunculkan notifikasi ringan
(`web/src/lib/save-notice.ts`, toast 4 detik) dan file tetap tersimpan.

## Kapan format dilewati

- setelan off;
- tidak ada editor hidup untuk path itu (tab preview, file biner, tab yang belum siap);
- bahasa tanpa formatter: `markdown`, `plaintext`, `makefile` (`SKIPPED_FORMAT_LANGUAGES`);
- formatter bawaan Monaco: `css`/`scss`/`less`, `html`, `json`, `typescript`/`javascript`;
- bahasa lain (mis. `python`, `go`) hanya diformat bila LSP-nya sudah tersambung (`ready`).

Pemilih "default formatter" ala VS Code **belum** ada: Monaco memilih provider sendiri (LSP menang
atas formatter bawaan).

## Test

`web/src/lib/format-on-save.test.ts` — guard bahwa aksi format hanya dipanggil saat setelan on,
dibatalkan bila aksi tidak tersedia, kegagalan tidak melempar, `*.md` dilewati, registry path
(absolut vs relatif), plus guard sumber bahwa `App.tsx` memformat sebelum `api.writeFile` dan
toggle-nya ada di Global Settings → Editor.

```bash
cd web && npx vitest run src/lib/format-on-save.test.ts
```

## Terkait

- Paritas editor: [editor-vscode-parity.md](editor-vscode-parity.md)
- LSP: [lsp.md](lsp.md)
