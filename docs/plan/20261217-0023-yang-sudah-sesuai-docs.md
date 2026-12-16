# Yang sudah sesuai docs ✅

> Plan dari chat · 2026-12-16 17:23 UTC

Sudah saya buka halaman docsnya dan saya bandingkan dengan kode kita (`src/desktop/window.ts`, `main.ts`, `src/core/daemon.ts`, plus referensi vendored `.agents/skills/deno-desktop/references/tray_and_dock.md`, `last_modified: 2026-06-30` — isinya sama dengan halaman live, jadi tidak ada API drift).

## Yang sudah sesuai docs ✅

| Docs (`tray_and_dock`) | Implementasi kita |
| --- | --- |
| `new Deno.Tray()` tanpa argumen, ikon lewat `setIcon(pngBytes)` | `createTray()`: `new Ctor()` → `setIcon(icon)` dengan bytes dari `Deno.readFile` (`window.ts:617-644`) |
| `setTooltip(string \| null)` | `setTooltip?.(APP_NAME)` |
| `setMenu([{ item: { label, id, enabled } }, "separator", …])` | `trayMenuItems()` persis bentuk itu (`window.ts:597-607`) |
| `addEventListener("menuclick", e => e.detail.id)` | idem (`window.ts:636-638`), id `show/sessions/cancel/quit` |
| `trayId === 0` → backend tanpa status area, fallback | dicek + `destroy()` lalu `null` (`window.ts:622-626`) |
| `tray.destroy()` saat gagal | ada di dua jalur gagal |

## Yang belum ada di kita ❌ (isi halaman yang sama)

1. **`Deno.dock` sama sekali belum dipakai** — token `Deno.dock` = *no hits* di `main.ts`, `src/desktop/**`, `docs/**`. Padahal halaman itu punya seluruh bagian `Deno.dock` + pola "tray-only background app":
   - `Deno.dock.setVisible(false)` untuk proses daemon → sekarang daemon di macOS tetap muncul di Dock/Cmd-Tab tanpa window.
   - `Deno.dock.addEventListener("reopen", …)` — docs eksplisit: default "show last hidden window" **ditelan**, jadi harus ditangani sendiri. `docs/features/desktop-window.md:182` dan komentar `window.ts:753` sudah menyebut "dock reopen" seolah ada, tapi listener-nya **tidak ada** → di mode `background`, klik ikon Dock saat window di-hide kemungkinan tidak melakukan apa-apa.
   - `Deno.dock.setBadge(String(count))`, `Deno.dock.bounce()` (cocok dengan notifikasi BG-4 saat run selesai & window hidden), `Deno.dock.setMenu([...])`.
2. **Event `click` / `dblclick` tray belum dipasang** — kita hanya punya menu klik-kanan. Pola klasik di docs: `tray.addEventListener("click", () => win.show())`.
3. **Ikon tray belum sesuai anjuran** — kita pakai `icons/lullaby-512.png` (512px, ikon berwarna), docs minta *template image* siluet ±22×22 (macOS) / 16×16 (Windows) + opsional `setIconDark` (tidak ada).
4. **Lifecycle**: `destroy()` hanya dipanggil saat gagal; tidak ada `tray.destroy()` sebelum exit. `Deno.MenuItem` belum dipakai sebagai tipe (masih `unknown[]`, walau ini disengaja — lihat risiko).
5. **Opsional/besar**: `tray.attachPanel({url,width,height})` + `getBounds()` (popover daftar sesi di bawah ikon tray).

# Plan perbaikan

**Goal:** paritas tray/dock dengan Dens 2.9 docs, tanpa merusak `deno check --desktop`.

### Langkah 1 — modul dock baru (`src/desktop/dock.ts`)
- `type DockApi = { setBadge?(t: string \| null): void; bounce?(critical?: boolean): void; setVisible?(v: boolean): void; setMenu?(items: unknown[] \| null): void; addEventListener?(t: string, l: (e: { detail?: { id?: string; hasVisibleWindows?: boolean } }) => void): void }`
- Akses longgar `(Deno as unknown as { dock?: DockApi }).dock` + `typeof`/`try-catch` (pola sama seperti `TrayApi`, `window.ts:147-157`) → tidak pernah melempar di OS/versi tanpa dock.
- Helper: `setDockVisible`, `setDockBadge(n|null)`, `bounceDock`, `installDockMenu(action)`.

### Langkah 2 — wiring di `src/desktop/window.ts` + `main.ts`
- `main.ts` blok `if (DAEMON)`: `setDockVisible(false)` (setelah `ensureDaemonTray()`), log ke `daemon.log`; biarkan thin client yang membuat dock icon lagi.
- `backgroundWindow()` / `showWindow()`: satu helper `refreshTrayChrome()` = `refreshTrayMenu()` + `setDockBadge(count>0 ? String(count) : null)` (+ `dock.setMenu` yang sama dengan `trayMenuItems()`), jadi 30 s keep-alive refresh ikut memperbarui badge.
- Daftarkan `Deno.dock.addEventListener("reopen", …)` → `showMainWindow()` (daemon: `openThinClientWindow()`) saat window mode biasa start.
- Jalur notifikasi BG-4 (run selesai saat window hidden): tambah `bounceDock()`.
- `forceProcessExit()`: `tray?.destroy?.()` sebelum exit.

### Langkah 3 — tray click + anti-spawn ganda
- `createTray()`: tambah `addEventListener("click", () => action("show"))` (dan `dblclick` → `sessions`).
- Karena di daemon "show" = spawn thin client, tambahkan dedupe di `openThinClientWindow()` (abaikan klik dalam ±3 s / pakai promise in-flight, atau panggil `POST /api/instance/open-window` lebih dulu).

### Langkah 4 — ikon tray per docs
- Tambah `icons/tray-template.png` (22×22 siluet transparan) + `icons/tray-dark.png`; `readTrayIcon()` urutan kandidat: `LULLABY_TRAY_ICON` → `icons/tray-template.png` → `icons/lullaby-512.png`; panggil `setIconDark` kalau varian gelap ada. Perlu cek `scripts/build-assets.ts` / `deno desktop --icon ./icons/lullaby.png` agar file baru ikut ter-paket.

### Langkah 5 — test (source-guard, tanpa import modul desktop)
- `test/desktop-dock.test.ts` (baru): guard `Deno.dock` hanya diakses lewat helper ber-`typeof`+`try/catch`; guard `main.ts` memanggil `setDockVisible(false)` di blok daemon; guard ada listener `reopen`; guard regresi `window.ts` tetap **tidak** import `core/daemon.ts`.
- `test/daemon-tray.test.ts`: tambah guard `"click"` listener + dedupe spawn.
- `test/desktop-window.test.ts`: pastikan aturan lama (timer handle bukan `number`, dll) tetap lolos.

### Langkah 6 — docs
- `docs/features/desktop-window.md`: subbagian "Dock (`Deno.dock`) & tray — selaras docs Deno 2.9" + tabel kepatuhan di atas; **perbaiki klaim "dock reopen"** yang saat ini menyesatkan (baris ±182, 220, 336).
- `docs/features/background-runs.md`: daemon `setVisible(false)`, badge/bounce, klik tray; tambah tautan docs + catatan referensi vendored sudah mutakhir.

### Langkah 7 — verifikasi
```bash
deno task verify   # build, deno check --desktop main.ts, lint, fmt, test + coverage, web typecheck/test
```
Manual: daemon di macOS → tidak ada ikon Dock, tray ada; window mode `background` → klik Dock memunculkan window, badge = jumlah run, run selesai → bounce (BG-4).

## Risks
- **Tipe `Deno.dock`**: kalau versi Deno terpasang belum mengekspor `Deno.dock` di lib `--desktop`, panggilan langsung akan memicu ulang kelas error `TS2694` (31 error) seperti kasus import `core/daemon.ts`. Mitigasi: akses longgar via cast — wajib, bukan opsional.
- **`reopen` ditelan**: kalau kita pasang `setVisible(false)` tanpa listener `reopen` yang benar, dock click jadi mati. Harus satu paket.
- **Daemon + klik tray**: bisa spawn banyak thin client → butuh dedupe.
- **Ikon baru** harus ikut pipeline aset & packaging, kalau tidak tray jatuh ke fallback (`null` → mode `park`).
- **Test**: modul desktop tidak bisa di-import di `deno test` (tanpa lib desktop) → tetap pakai pola source-scan.

## Open questions
1. Dock: cukup macOS-first (`setVisible`/`reopen`/menu Dock), atau badge + bounce juga buat Windows taskbar?
2. Klik-kiri tray: langsung buka window/thin client (pola docs), atau tetap menu klik-kanan saja?
3. Ikon: kamu sediakan `tray-template.png` (22×22) + varian gelap, atau saya generate dari `lullaby-512.png` saat build?
4. `attachPanel()` (popover daftar sesi di bawah ikon tray) — mau dijadikan tiket terpisah (butuh route web panel + binding)? Saran saya: pisah, karena Langkah 1–6 sudah satu tiket utuh "BG-8 · Paritas tray & dock dengan docs Deno".
5. Mau saya buat tiket `BG-8` (+ `BG-9` untuk popover) sekarang dan lanjut implementasi di Build mode?
