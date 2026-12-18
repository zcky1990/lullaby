# Command Palette & Keybinding Editor (NEXT-13)

`Cmd/Ctrl+Shift+P` membuka **Command Palette**: daftar aksi global yang bisa dicari dan
dijalankan. Semua pintasan aplikasi kini terdaftar di satu registry dan bisa diubah pengguna
lewat **Global Settings → Keybindings**.

## Modul

| Modul                                     | Isi                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `web/src/lib/keybindings.ts`              | Registry `COMMANDS` (id, `titleKey`, kategori, chord default), parsing chord, override, konflik, listener `keydown` global |
| `web/src/lib/commands.ts`                 | Bus eksekusi: `registerCommandHandler(id, fn)` + `runCommand(id, args)`                            |
| `web/src/lib/command-actions.ts`          | Handler default untuk aksi tanpa state shell (menu, focus mode, problems, Reports, zoom, preset chat) |
| `web/src/lib/command-palette.ts`          | Store buka/tutup palette (`useSyncExternalStore`)                                                  |
| `web/src/lib/command-palette-items.ts`    | Penyusun item palette (command statis + project/workflow/role/skill) dan filter fuzzy             |
| `web/src/lib/chat-preset-events.ts`       | Event `rnd:chat-preset` untuk "mulai chat dengan role/skill" (dikonsumsi `ChatSidebar`)             |
| `web/src/lib/reports-dialog.ts`           | Store dialog Reports (dipakai status bar + palette)                                                |
| `web/src/components/CommandPalette.tsx`   | Host lazy (dipasang di `main.tsx` sebagai sibling `App`)                                           |
| `web/src/components/commands/CommandPalette.tsx` | Dialog palette: input cari, navigasi `↑↓`, `Enter` jalankan, `Esc` tutup                     |
| `web/src/components/KeybindingsSettings.tsx` | Global Settings → Keybindings: ubah, reset, lepas (unbind), peringatan konflik                  |

## Pintasan default

| Aksi                                | Chord default        | Command id             |
| ----------------------------------- | -------------------- | ---------------------- |
| Command Palette                     | `Cmd/Ctrl+Shift+P`   | `palette.open`         |
| Quick Open (file)                   | `Cmd/Ctrl+P`         | `quickOpen.open`       |
| Focus Mode (deep work)              | `Cmd/Ctrl+Shift+D`   | `view.toggleFocusMode` |
| Panel Problems                      | `Cmd/Ctrl+Shift+M`   | `view.toggleProblems`  |
| Zoom in / out / reset               | `Cmd/Ctrl+=`, `-`, `0` | `zoom.in` / `zoom.out` / `zoom.reset` |
| Cari di editor / terminal           | `Cmd/Ctrl+F`         | `find.open`            |
| Cari di seluruh workspace           | `Cmd/Ctrl+Shift+F`   | `find.workspace`       |
| Simpan file                         | `Cmd/Ctrl+S`         | `file.save`            |
| Toggle preview markdown/HTML        | `Cmd/Ctrl+Shift+V`   | `file.togglePreview`   |
| Format dokumen                      | `Shift+Alt+F`        | `document.format`      |
| Tambah seleksi ke chat              | `Cmd/Ctrl+L`         | `chat.addSelection`    |

Aksi tanpa chord default (hanya lewat palette): buka menu activity bar (`menu.*`), Reports,
sync dokumen lokal (`document.sync`), sync tiket lokal (`ticket.sync`), pindah project, jalankan
workflow, mulai chat dengan role/skill.

## Alur

1. `main.tsx` memanggil `installDefaultCommandHandlers()` lalu `installKeybindings()`.
   `installKeybindings()` memasang **satu** listener `keydown` (capture) yang menerjemahkan
   chord → `runCommand(id)`. Event hanya di-`preventDefault` kalau handler command-nya ada.
2. `App.tsx` mendaftarkan handler untuk aksi yang butuh state shell (`quickOpen.open`,
   `find.workspace`, `file.save`, `file.togglePreview`, `chat.addSelection`, `document.format`,
   `document.sync`, `ticket.sync`, `workflow.run`, `project.switch`) lewat `registerCommandHandler`
   di dalam `useEffect` — jadi tidak ada lagi listener `keydown` tersebar di shell.
3. Aksi menu memakai jalur publik yang sama dengan `activateTicketBoard()`: klik tombol
   activity bar (`nav button[data-menu="…"]`), sehingga `App.onMenuChange` tetap satu-satunya
   pemilik state menu.
4. "Mulai chat dengan role/skill" mengirim `rnd:chat-preset` (`lib/chat-preset-events.ts`) dan
   `requestChatOpen()`; `ChatSidebar` memilih role/skill lalu memfokuskan composer.

## Override & konflik

- Override disimpan di `app_settings.ui_preferences.keybindings` (`Record<commandId, chord>`)
  dengan cache localStorage `rnd.keybindings:v1`, jadi sudah berlaku sebelum server menjawab
  (klik pertama setelah reload tetap memakai pintasan pilihan pengguna).
- Bentuk chord kanonik `Mod+Shift+P` (`Mod` = Cmd/Ctrl). String kosong berarti pintasan sengaja
  dilepas (unbind).
- `findKeybindingConflicts()` mengelompokkan chord yang dipakai lebih dari satu command; halaman
  Keybindings menampilkan banner peringatan + penanda di baris yang bentrok.
- Halaman Keybindings: `Ubah` masuk mode rekam (`Esc` batal, `Backspace` melepas), `Reset` per
  baris, dan `Reset semua`. Selagi merekam, listener global di-`suspend`
  (`setKeybindingCaptureSuspended(true)`) — tanpa itu listener yang terpasang lebih dulu di
  `window` capture menelan event lewat `stopImmediatePropagation()` dan chord yang sudah terpakai
  tidak bisa direkam.

## Test

- `web/src/lib/keybindings.test.ts` — parsing/serialisasi chord, pencocokan event (termasuk alias
  `=`/`+` dan `0`/Digit0), registry default tanpa konflik, override + persistensi
  (`ui_preferences`), deteksi konflik, serta perilaku `installKeybindings`.
- `web/src/lib/command-palette.test.ts` — item palette statis/dinamis, filter fuzzy, `runCommand`,
  `activateMenu`, dan preset chat.
