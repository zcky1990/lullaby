# Window desktop (`Deno.BrowserWindow`)

Ringkasan API window yang **diverifikasi** dari dokumentasi resmi
<https://docs.deno.com/runtime/desktop/windows/> (salinan vendored:
`.agents/skills/deno-desktop/references/windows.md`), lalu dipetakan ke kode Lullaby. Tujuannya
mencegah dua jenis kesalahan yang pernah terjadi:

- menganggap sebuah API tidak ada padahal terdokumentasi (lihat [Judul window](#judul-window) -
  `setTitle()`),
- memakai opsi yang hanya bisa diset saat window dibuat seolah bisa diubah runtime (`frameless`,
  `noActivate`, `transparentTitlebar`).

## Model dasar

- Aplikasi desktop = `Deno.serve()` biasa. Runtime memilih port loopback dan menavigasi webview ke
  situ begitu listener hidup (`DENO_SERVE_ADDRESS`).
- **Konstruksi pertama** `new Deno.BrowserWindow()` _mengadopsi_ window yang sudah terbuka saat
  startup (selalu ber-frame); konstruksi berikutnya membuka window baru. `frameless` /
  `transparentTitlebar` adalah **creation-only** dan diabaikan pada window adopsi
  (denoland/deno#35635 / #36119), jadi `createMainWindow()` — bila chrome membutuhkan opsi itu —
  mengadopsi window startup dan **`hide()`** (jangan `close()`), membuka window kedua dengan opsi
  yang benar, menavigasinya ke `DENO_SERVE_ADDRESS`, dan keluar lewat **`Deno.exit(0)`** (event
  `close` OS atau `POST /quit` dari tombol X). `main.ts` memanggil `createMainWindow` tepat satu
  kali sebelum `Deno.serve()`.
- Type-check wajib `deno check --desktop`; API desktop tidak ada di type lib default. Task
  `deno check` sudah memakai flag itu.

## Opsi konstruktor

| Opsi                  | Default | Catatan di Lullaby                                                                                                                                     |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`               | -       | `"Lullaby"` saat start; setelah project dipilih webview memanggil binding `setWindowTitle`                                                             |
| `width` / `height`    | 800/600 | 1200x800 untuk window baru; sesudahnya dari `window.json`                                                                                              |
| `x` / `y`             | tengah  | dari `window.json` bila ada                                                                                                                            |
| `resizable`           | `true`  | tidak diubah                                                                                                                                           |
| `alwaysOnTop`         | `false` | tidak dipakai                                                                                                                                          |
| `frameless`           | `false` | **creation-only**; dipakai di Windows/Linux — hanya efektif pada window _kedua_ setelah bootstrap di-hide; lihat [Title bar kustom](#title-bar-kustom) |
| `noActivate`          | `false` | **creation-only**; tidak dipakai                                                                                                                       |
| `transparentTitlebar` | `false` | **creation-only**; dipakai di macOS — sama, hanya efektif setelah bootstrap di-hide                                                                    |

## Title bar kustom

Aplikasi memakai **dedicated title bar** Cursor-style (`TitleBar`, ~36 px) di atas shell. Strip tab
di bawahnya hanya untuk tab + area drag sekunder.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ [sidebar] …… │ deno-app │ …… [focus][chat][settings] │ [–][×]                 │  ← TitleBar
├──────────────────────────────────────────────────────────────────────────────┤
│ [tab] [tab] [tab] ………………… area drag …………………                               │  ← TabStrip
└──────────────────────────────────────────────────────────────────────────────┘
```

Judul di kanan: nama project aktif, atau **Lullaby** bila belum ada project (`titleText()` di
`web/src/lib/window-title.ts`).

Supaya OS tidak menambah bar judul native kedua, gaya chrome dipilih per platform di
`src/desktop/window-chrome.ts` (modul murni, ada test-nya):

| Gaya (`windowCapabilities().titlebar`) | Platform                  | Opsi Deno                   | Tombol window                              |
| -------------------------------------- | ------------------------- | --------------------------- | ------------------------------------------ |
| `frameless`                            | Windows, Linux            | `frameless: true`           | dirender webview (`TitleBar`)              |
| `overlay`                              | macOS                     | `transparentTitlebar: true` | traffic light native (close/minimize/zoom) |
| `native`                               | `LULLABY_FRAMED_WINDOW=1` | tanpa dua opsi di atas      | milik OS sepenuhnya                        |

Alasannya:

- **Windows/Linux** - frame OS + bar HTML berarti dua baris judul. `frameless` menghapus frame, jadi
  hanya title bar kustom yang terlihat.
- **macOS** - `frameless` menghapus traffic light, dan window macOS tanpa traffic light terasa
  asing. `transparentTitlebar` menaruh traffic light di atas title bar kustom (inset kiri
  `--titlebar-native-inset`).
- **`LULLABY_FRAMELESS_WINDOW=1`** - paksa `frameless` di semua platform.

Escape hatch dibaca **sebelum** konstruksi, karena `frameless` dan `transparentTitlebar` hanya bisa
diset saat window dibuat:

```bash
LULLABY_FRAMED_WINDOW=1 deno task dev      # frame OS penuh
LULLABY_FRAMELESS_WINDOW=1 deno task dev   # paksa frameless (juga di macOS)
```

| Bagian                             | Berkas                                                               | Catatan                                                                   |
| ---------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Kebijakan gaya title bar (murni)   | `src/desktop/window-chrome.ts`                                       | `resolveWindowChrome()`, `envFlagEnabled()`                               |
| Penerapan ke konstruktor + binding | `src/desktop/window.ts`                                              | `frameless`, `transparentTitlebar`, `windowCapabilities`                  |
| Layout chrome                      | `web/src/chrome.css`                                                 | `--titlebar-h: 36px`, style bar, drag, inset overlay                      |
| Tombol + judul                     | `web/src/components/TitleBar.tsx`                                    | Sidebar, Focus, Chat, Settings, judul, minimize/close                     |
| Area drag sekunder                 | `web/src/components/TabStrip.tsx` (`[data-tabbar-drag]`)             | `onPointerDown` -> `useTitlebarDrag()` (drag + klik ganda maximize)       |
| Gestur area drag (murni)           | `web/src/lib/window-gesture.ts` + `web/src/hooks/useTitlebarDrag.ts` | aturan klik ganda & ambang drag (murni, ada test-nya)                     |
| Bus                                | `web/src/lib/chrome.ts`                                              | State + perintah (`toggle-chat` / `layout` / `sidebar` / `open-settings`) |
| Klien kapabilitas                  | `web/src/lib/window-controls.ts`                                     | `readWindowCapabilities()`, `runWindowAction()`                           |

`TitleBar` memasang `html[data-titlebar="frameless|overlay|native"]` dan - hanya untuk gaya
`frameless` - `html[data-frameless="1"]`. Atribut itu yang dipakai CSS untuk inset traffic light
pada `.app-titlebar` dan untuk membersihkan padding activity bar.

### Kontrol jendela (binding)

| Binding                 | Isi                                                           | Perilaku                                                               |
| ----------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `windowCapabilities()`  | `{ titlebar, frameless, overlay, minimize, maximize, close }` | `titlebar` menentukan chrome; tombol disembunyikan bila tidak didukung |
| `windowControl(action)` | `close` / `minimize` / `maximize`                             | `false` bila tidak didukung atau gagal; tidak pernah melempar          |
| `windowDrag(payload)`   | `{ phase: start\|move\|end, screenX?, screenY? }`             | `setPosition()` selama drag                                            |

**Penting dan jujur**: dokumentasi hanya memuat `close()`. `minimize()` dan `maximize()` **tidak**
terdaftar, jadi keduanya diprobe dengan `typeof` dan dilaporkan lewat `windowCapabilities()`;
tombolnya hanya dirender bila runtime benar-benar punya API itu. Selain itu
`minimize`/`maximize`/`close` hanya dilaporkan `true` pada gaya `frameless` - pada
`overlay`/`native` tombol window digambar OS, dan merender tombol kedua berarti kontrol ganda.
Konsekuensi:

- pada gaya `frameless`, bila runtime tidak menyediakan `minimize()`, tombol minimize tidak dirender
  (tidak ada cara aman: `hide()` tanpa tray = window tak bisa dipanggil kembali),
- `maximize()` (double-click area drag) bersifat best-effort: `maximize()` native diutamakan, lalu
  fallback `setSize`/`setPosition` ke `screen.avail*`, dan hint yang lebih kecil tidak pernah
  mengecilkan window,
- pada macOS (`overlay`) close/minimize/zoom memakai traffic light native.

### Drag window

`-webkit-app-region: drag` **tidak** dipakai: properti itu milik Electron/Chromium PWA dan **tidak**
terdokumentasi untuk webview Deno, sehingga drag dikerjakan eksplisit lewat binding `windowDrag`.
Satu implementasi dipakai bersama oleh `TitleBar` (seluruh `<header class="app-titlebar">`) dan
`TabStrip` (`[data-tabbar-drag]`) lewat hook `web/src/hooks/useTitlebarDrag.ts`:

1. `pointerdown` di area drag -> sampel `{ screenX, screenY }` disimpan;
   `windowDrag({ phase:
   "start", screenX, screenY })` **hanya** dikirim setelah pointer bergerak
   lebih dari 3 px (`DRAG_START_PX`),
2. `pointermove` -> `windowDrag({ phase: "move", screenX, screenY })`; Deno menghitung
   `posisi_awal + (kursor - kursor_awal)` lalu `setPosition()`,
3. `pointerup` / `pointercancel` -> `windowDrag({ phase: "end" })`.

Ambang 3 px ada supaya klik tunggal - dan klik pertama dari klik ganda - tidak memindahkan window.
Delta per event dibatasi `MAX_DRAG_DELTA` (20.000) dan hanya angka finite yang diterima, supaya
payload aneh dari webview tidak melempar window keluar layar. Di browser biasa
(`deno run -A main.ts`) binding tidak ada: `hasWindowDrag()` `false` dan seluruh handler menjadi
no-op (tanpa `preventDefault`, tanpa pergeseran window).

#### Klik ganda = maximize/restore

Klik ganda **tidak** lagi bergantung pada event `dblclick`. Maximize sempat "hilang" (regresi)
karena area drag memanggil `preventDefault()` pada `pointerdown` - supaya teks tidak ter-select dan
window tidak "melekat" ke kursor - dan window ikut bergeser saat di-drag; di webview Deno kombinasi
itu membuat `dblclick` tidak andal sampai ke React. Karena itu klik ganda dideteksi sendiri dari
**dua `pointerdown` berurutan** (`web/src/lib/window-gesture.ts`, modul murni, ada test-nya):

- jarak waktu ≤ `DOUBLE_PRESS_MS` (400 ms),
- jarak kursor ≤ `DOUBLE_PRESS_PX` (6 px) memakai `screenX`/`screenY` - **bukan**
  `clientX`/`clientY`, karena koordinat klien ikut berubah saat window bergeser sehingga kursor
  terlihat "melompat" padahal diam.

Klik kedua tidak memulai drag (langsung `toggleMaximizeWindow()`), jadi window tidak bergoyang di
antara dua klik; itu juga sebabnya klik tunggal tanpa gerak sama sekali tidak memindahkan window.
Target interaktif tidak pernah memulai drag maupun dihitung sebagai klik ganda: `NO_DRAG_SELECTOR`
mencakup `button`, `a`, `input`, `select`, `textarea`, `label`, `[role="button"]`, `[role="tab"]`,
`[role="menuitem"]`, `[role="separator"]`, ditambah opt-out eksplisit `[data-no-window-drag]` untuk
elemen baru yang belum tercakup selector itu.

Sisi Deno (`toggleMaximize` di `src/desktop/window.ts`): `maximize()` native dipakai lebih dulu bila
runtime menyediakannya dan benar-benar mengubah ukuran (lebih dari 8 px); bila tidak, jatuh ke
fallback `setSize`/`setPosition` dengan hint `screen.avail*` dari webview. Hint yang lebih kecil
dari ukuran window **tidak** mengecilkan window (`Math.max(current.width, hint)`), `setSize` dijaga
`typeof`, dan geometri sebelum maximize disimpan di `maximizeRestore` supaya klik ganda kedua
kembali ke ukuran/posisi sebelumnya.

## Lifecycle, ukuran, posisi

Diverifikasi ada: `show()`, `hide()`, `focus()`, `close()`, `reload()`, `isClosed()`, `isVisible()`,
`windowId`, `getSize()`, `setSize()`, `getPosition()`, `setPosition()`, `isResizable()`,
`setResizable()`, `isAlwaysOnTop()`, `setAlwaysOnTop()`, `navigate(url)`, `executeJs(code)`,
`openDevtools(opts)`, `getNativeWindow()`.

**Tidak** ada `minimize()` / `maximize()` di daftar terdokumentasi - lihat
[Kontrol jendela](#kontrol-jendela-binding) untuk konsekuensinya.

### Window diparkir / disembunyikan (BG-2, BG-4)

Menutup window saat masih ada run chat berjalan tidak mematikan proses: `parkWindow()` (minimize,
fallback `hide()`) dan `backgroundWindow()` (`hide()` ke tray) melaporkan `setWindowHidden(true)` ke
`src/server/chat/background.ts`, sedangkan `showWindow()` (menu tray, dock reopen, dan
`POST /api/instance/open-window` lewat `showMainWindow()`) melaporkan `setWindowHidden(false)`.
Laporan itu yang dibaca `isWindowHidden()` / `shouldNotifyRunEnd()` untuk memutuskan apakah
notifikasi akhir run chat dikirim — detail di `docs/features/background-runs.md` (BG-4). Sejak BG-8
klik ikon Dock memulihkan window lewat listener `reopen` (lihat
[Dock & tray](#dock-denodock--tray--selaras-docs-deno-29-bg-8)).

Tray dibuat lewat `Deno.Tray` (dijaga `typeof` + `try/catch`; `trayId === 0` = backend tanpa status
area, ikon gagal dibaca = tray dianggap tidak ada) dengan menu **Show window**, **Running sessions
(n)**, **Cancel all runs** (`cancelAllChatRuns()`), **Quit** (`Deno.exit(0)`). Tray disiapkan malas
— hanya saat mode `chat_background_mode=background` benar-benar dipakai — dan tanpa tray mode
`background` jatuh ke `parkWindow()` supaya tidak pernah ada proses tanpa window yang bisa
dipulihkan. Selama window tersembunyi, `setInterval` 30 detik menyegarkan menu tray sekaligus
menjaga runtime tetap hidup. Sejak BG-8 klik kiri ikon tray juga membuka window (klik ganda = daftar
sesi) dan ikon tray dilepas lewat `tray.destroy()` sebelum proses keluar.

Sejak BG-7 daemon headless memanggil `ensureDaemonTray()`, yang membuat `Deno.Tray` dengan handler
`handleDaemonTrayAction` plus keepalive + listener Dock `reopen`. Tray visual (ikon + menu) hidup di
proses daemon supaya ikon tetap ada setelah window thin client ditutup. `ensureTrayFor()` menjaga
satu tray per proses. Thin client menu **Show window** memanggil `showWindow()`. Detail di
[background-runs.md](background-runs.md#tray-daemon-bg-7). Launcher thin client
(`spawnDetachedThinClient()` di `src/core/daemon.ts`) **disuntik** dari `main.ts` lewat
`setThinClientLauncher()`: berkas ini tidak boleh meng-import `core/daemon.ts` (lihat
[Kendala type-check](#kendala-type-check-deno-check---desktop)).

### Startup cepat: splash window + tray dini (BG-12)

Sejak BG-5 membuka aplikasi desktop berarti: spawn daemon (`--daemon`), tunggu `instance.json` +
`/api/health`, baru membuat window thin client. Dua keluhan yang diperbaiki di sini: layar kosong
beberapa detik sebelum window muncul, dan ikon tray yang baru ada setelah `bootstrap()` +
`Deno.serve()` selesai.

- **Splash** — `src/core/splash.ts` menyediakan `startupSplashUrl()`: URL `data:` berisi halaman
  splash ringan (CSS inline, tanpa aset/jaringan). `main.ts` menjalankan
  `spawnDaemonForAppOpen()` -> `openSplashWindow()` -> `awaitDaemonForAppOpen()` ->
  `joinLiveInstance(info, splash)`.
- **Satu window, bukan dua** — splash dibuat lewat `createSecondaryWindow({ url })` (mengadopsi
  window startup implisit sehingga langsung terlihat), lalu window yang sama diarahkan ke UI daemon
  oleh `navigateAppWindow()` di `attachThinClient()`.
- **Fallback in-process** — bila daemon gagal siap, `createMainWindow()` membuka window
  sebenarnya, lalu `hideAppWindow(fallbackSplash)` menyembunyikan splash (`hide()`, bukan
  `close()`) hanya bila splash bukan window utama (`isCurrentMainWindow()`).
- **Tray dini** — `warmDaemonTray()` (`src/desktop/window.ts`) dipanggil di blok `if (DAEMON)`
  `main.ts` **sebelum** `bootstrap()`, memakai `ensureTrayFor()` yang sama dengan
  `ensureDaemonTray()`, jadi tidak ada tray ganda; `ensureDaemonTray()` setelah listen hanya
  menambah keepalive + listener Dock `reopen`.
- **Klik tray sebelum siap** — karena ikon sudah tampil sebelum daemon selesai `Deno.serve()`,
  `openThinClientWindow()` menolak klik selama `instance.json` belum ada (tanpa itu thin client akan
  men-spawn daemon kedua).
- **Bootstrap lebih pendek** — `pruneEvents`, `markInterruptedWorkflowRuns`, `installDefaultSkills`,
  pembersihan worktree agent yatim, dan `app.started` (`src/core/bootstrap.ts`) pindah ke
  `bootstrapBackground()`, supaya `instance.json` cepat ditulis.
- **Test** — `test/startup-fast.test.ts` (guard sumber + uji `startupSplashUrl()`).

Uji manual: buka aplikasi → window splash muncul seketika, ikon tray muncul tanpa menunggu UI, lalu
window berganti ke UI tanpa window kedua.

### Dock (`Deno.dock`) & tray — selaras docs Deno 2.9 (BG-8)

Sumber: <https://docs.deno.com/runtime/desktop/tray_and_dock/> (salinan vendored
`.agents/skills/deno-desktop/references/tray_and_dock.md`, `last_modified: 2026-06-30`).

Semua akses `Deno.dock` ada di `src/desktop/dock.ts` — modul **murni** (tanpa `Deno.BrowserWindow`)
yang memakai cast longgar + `typeof` + `try/catch`. `Deno.dock` tidak dipanggil langsung di berkas
lain: belum tentu ada di type lib `--desktop` yang terpasang (kelas error `TS2694` di
[Kendala type-check](#kendala-type-check-deno-check---desktop)) maupun di `deno run` / `deno test`,
dan di sana setiap helper hanya `false`/no-op. Karena murni, modul itu juga boleh di-import dari
lapisan server: `notifyRunFinished()` (`src/server/chat/finish-notify.ts`) memanggil `bounceDock()`.

| Docs (`tray_and_dock`)                           | Implementasi Lullaby                                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `new Deno.Tray()` + `setIcon(pngBytes)`          | `createTray()` di `src/desktop/window.ts` (bytes dari `Deno.readFile`, bukan path)        |
| `setIconDark(pngBytes)`                          | `readTrayDarkIcon()` → `icons/tray-dark.png` (opsional)                                   |
| `setTooltip(string \| null)`                     | `trayTooltip()` (`Lullaby` atau `Lullaby · n`)                                            |
| `setMenu([{ item: { label, id, enabled } }, …])` | `trayMenuItems()`                                                                         |
| `menuclick` (`e.detail.id`)                      | `handleTrayMenuAction()` (window) / `handleDaemonTrayAction()` (daemon)                   |
| `click` / `dblclick`                             | klik kiri = Show window; setelah `attachPanel` klik dibiarkan ke runtime (toggle popover) |
| `trayId === 0` → fallback                        | tray dianggap tidak ada (`destroy()` lalu `null`)                                         |
| `tray.destroy()` sebelum keluar                  | `destroyTray()` di `forceProcessExit()`                                                   |
| `Deno.dock.setVisible(false)` (tray-only app)    | `main.ts`, blok `if (DAEMON)` setelah `void ensureDaemonTray()`                           |
| `Deno.dock.setBadge()`                           | `refreshTrayChrome()`: badge = jumlah run aktif, `null` saat 0                            |
| `Deno.dock.bounce()`                             | `bounceDock()` di `notifyRunFinished()` (BG-4: hanya saat window tersembunyi)             |
| `Deno.dock.setMenu()` + `menuclick`              | `installDockChrome()`: item sama dengan menu tray                                         |
| `Deno.dock.addEventListener("reopen")`           | `installDockReopen()` → `showMainWindow()` (daemon: `openThinClientWindow()`)             |
| ikon template 22×22                              | `icons/tray-template.png` (`deno run -A scripts/make-tray-icons.ts`)                      |

`reopen` wajib ditangani sendiri: menurut docs perilaku bawaan "tampilkan window tersembunyi
terakhir" **ditelan** runtime, jadi tanpa listener ini window yang di-`hide()` ke tray tidak bisa
dipulihkan lewat klik ikon Dock. Karena itu `setDockVisible(false)` (daemon) dan listener-nya
dipasang satu paket.

Klik kiri tray di daemon berarti `openThinClientWindow()`, dibatasi `THIN_CLIENT_SPAWN_COOLDOWN_MS`
(3 detik) dan PID thin client yang masih hidup, supaya klik beruntun tidak membuka banyak window.
Setelah popover `attachPanel` terpasang, klik tray dibiarkan ke runtime (toggle panel) dan tidak
ikut memanggil Show window. Ikon tray dicari di `LULLABY_TRAY_ICON`, `icons/tray-template.png`, lalu
`icons/lullaby-512.png` (cwd, relatif modul, dan VFS `deno desktop --include ./icons`); varian gelap
di `LULLABY_TRAY_ICON_DARK` lalu `icons/tray-dark.png`. `deno task dev` / `desktop` menyertakan
`--include ./icons` supaya binary packaged tetap menemukan PNG tray. Hanya PNG 8-bit RGB/RGBA yang
diterima (`isSafeTrayPng` di `src/desktop/tray-icon.ts`): PNG indexed (`color type` 3) bisa membuat
`NSImage` `SIGBUS` di main thread. Ikon tidak aman dilewati, lalu kandidat berikutnya
(`lullaby-512.png`) dipakai. Di macOS, `Deno.Tray.setIcon` PNG juga `SIGBUS` di proses laufey (Deno
2.9.8 / macOS 26), jadi ikon dikonversi ke BMP 32-bit (`sips`) lalu dipasang ke `NSStatusBarButton`
lewat `src/desktop/tray-icon-mac.ts`. Tray daemon memakai jalur ini, dan ikon diulang setelah window
thin client di-`hide()` serta setiap keepalive. Di Windows/Linux `setIcon` / `setIconDark` tetap
dipakai.

Test penjaganya `test/desktop-dock.test.ts` (guard sumber + helper `dock.ts` tanpa `Deno.dock`) dan
`test/daemon-tray.test.ts` (klik tray + anti-spawn ganda).

## Judul window

Dokumentasi memuat `win.setTitle("...")`. Alur sekarang (satu sumber teks:
`web/src/lib/window-title.ts`):

1. `TitleBar` menghitung `documentTitle(projectName)` -> `"<project> - Lullaby"`.
2. `document.title` di-set (dipakai webview + sebagian backend).
3. Binding `setWindowTitle` dipanggil agar judul window native ikut berubah saat project
   dipilih/diganti nama.

Binding selalu `Promise<boolean>` dan tidak pernah melempar. `false` berarti runtime tidak punya
`setTitle()` (atau panggilannya gagal) - **bukan** klaim palsu bahwa judul berubah. Fallback lama
yang menulis properti `title` lalu membacanya kembali sudah dihapus karena selalu mengembalikan
`true` tanpa mengubah apa pun di OS.

Catatan per gaya: pada `frameless` judul OS tidak terlihat di window, tetapi tetap penting untuk
window switcher, dock, dan taskbar. Judul yang dilihat user ada di `TitleBar` (nama project /
**Lullaby** di ujung kanan; dipotong elipsis).

## Geometri window (persistensi)

Dokumentasi menyatakan eksplisit: _"Deno does not remember a window's size or position between
runs"_, dan menyarankan aplikasi menyimpannya sendiri. Beberapa window manager (mis. KDE) juga tidak
memulihkannya.

| Bagian                                | Berkas                                                          |
| ------------------------------------- | --------------------------------------------------------------- |
| Path berkas (`<appData>/window.json`) | `src/core/paths.ts` -> `windowStatePath()`                      |
| Normalisasi + batas nilai (murni)     | `src/desktop/window-state.ts`                                   |
| Baca saat start, tulis saat berubah   | `src/desktop/window.ts` -> `readSavedGeometry`, `trackGeometry` |
| Test                                  | `test/window-state.test.ts`                                     |

Perilaku:

- Baca **sinkron** saat konstruksi (berkas < 100 byte, window butuh ukuran awal). Berkas hilang /
  JSON rusak / izin ditolak -> default 1200x800 di tengah layar, tanpa error.
- Disimpan saat event `resize`, `move`, dan `close`, dengan debounce 400 ms. `resize`/`move` adalah
  `CustomEvent` ber-`detail`; kita membaca ulang lewat `getSize()`/`getPosition()` supaya tidak
  terikat bentuk payload.
- Nilai dinormalisasi: lebar 640..20000, tinggi 480..20000, posisi +-100000. Posisi tidak valid
  **dibuang** (bukan diganti 0) agar window kembali ke tengah, bukan ke pojok kiri atas.
- Penulisan bersifat best-effort: gagal menulis tidak pernah menggagalkan start.
- Batas monitor **tidak** diketahui (tidak ada API screen), jadi window yang tersimpan di monitor
  yang sudah dicabut bisa terbuka di luar layar. Mitigasi sementara: hapus `window.json`.

## Event

Diverifikasi: `resize`, `move`, `focus`, `blur`, `close`, `keydown`, `keyup`, `mousemove`,
`mouseenter`, `mouseleave`, `mousedown`, `mouseup`, `click`, `dblclick`, `wheel`, `menuclick`,
`contextmenuclick`. `resize`, `move`, dan event menu adalah `CustomEvent`; sisanya meniru event
browser.

`close` mendukung `preventDefault()` untuk dialog "simpan dulu". Belum dipakai: menutup window saat
ini langsung mematikan PTY terminal (`src/server/terminal-sessions.ts`), jadi konfirmasi bisa
ditambahkan nanti bila diinginkan.

## Bindings (Deno <- webview)

Aturan yang relevan untuk `src/desktop/window.ts`:

- Data yang menyeberang hanya **JSON + `Uint8Array`**; `Date`, `Map`, `Set`, `RegExp`, typed array
  lain, dan `ArrayBuffer` rusak tanpa error. Semua binding Lullaby mengirim objek polos / string /
  boolean, jadi aman.
- Error handler sampai di webview sebagai `{ name, message, stack }`, bukan `Error`.
- Binding bersifat **per-window**; kalau nanti ada window kedua (mis. Settings), `appInfo`,
  `chooseDirectory`, `checkDirectory`, `setWindowTitle`, `windowCapabilities`, `windowControl`,
  `windowDrag` harus didaftarkan ulang di window itu.
- Handler berjalan dengan permission proses (`--allow-*` di-bake saat compile), jadi input webview
  wajib divalidasi di sisi Deno. Contoh: `setWindowTitle` memotong judul ke 200 karakter dan menolak
  string kosong; `windowControl` memakai daftar putih aksi (`isWindowAction`); `windowDrag` hanya
  menerima `phase` yang dikenal + angka finite.
- Handler **wajib** mengembalikan `Promise` (signature runtime:
  `(...args: any[]) => Promise<unknown>`). Lihat
  [Kendala type-check](#kendala-type-check-deno-check---desktop).

## Kendala type-check (`deno check --desktop`)

Dua kegagalan yang mudah terulang di berkas ini. Keduanya **tidak terlihat** oleh `deno test` biasa,
karena `Deno.BrowserWindow` tidak ada di runtime test:

| Gejala                                                                                          | Sebab                                                                                                                                                               | Perbaikan                                                                                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `TS2322: Type 'Timeout' is not assignable to type 'number'`                                     | `setTimeout` mengembalikan `number` pada type lib Deno, tetapi `Timeout` bila type lib lain (mis. dependency ber-`@types/node`) ikut termuat                        | handle timer ditulis `ReturnType<typeof setTimeout>` (`type TimerHandle`), bukan `number`                  |
| `TS2345: Type 'boolean' is not assignable to type 'Promise<unknown>'`                           | `win.bind()` bertipe `(this: BrowserWindow, ...args: any[]) => Promise<unknown>`; handler yang mengembalikan nilai primitif ditolak                                 | jadikan handler `async` (atau bungkus `Promise.resolve(...)`)                                              |
| `TS2694`/`TS2339: Namespace 'Deno' has no exported member 'BrowserWindow'` (31 error sekaligus) | `src/desktop/window.ts` meng-import `../core/daemon.ts`; modul itu menarik `node:url` sehingga namespace `Deno` yang dipakai graf `main.ts` kehilangan tipe desktop | jangan import `core/daemon.ts` di `window.ts`: suntik fungsinya (`setThinClientLauncher()` dari `main.ts`) |
| `TS2694`/`TS2339` untuk `Deno.dock`                                                             | `Deno.dock` belum tentu ada di type lib `--desktop` yang terpasang                                                                                                  | jangan panggil `Deno.dock` langsung: pakai `src/desktop/dock.ts` (cast longgar + `typeof` + `try/catch`)   |

Penjaganya `test/desktop-window.test.ts`: membaca sumber `window.ts` dan gagal bila pola lama
kembali (handle timer `number`, handler `bind` mengembalikan boolean literal,
`new Deno.BrowserWindow()` lebih dari satu kali, guard `typeof` untuk API opsional hilang, atau opsi
creation-only dikirim/diubah di luar kebijakan `window-chrome.ts`).

## Pemakaian di Lullaby

`src/desktop/window.ts` mengekspor `isDesktopRuntime()` dan `createMainWindow({ title })`
(mengembalikan `null` di `deno run` biasa, sehingga `deno task start` tetap jalan tanpa window).
Binding yang terdaftar: `appInfo`, `chooseDirectory`, `checkDirectory`, `setWindowTitle`,
`windowCapabilities`, `windowControl`, `windowDrag`. Klien tipenya di `web/src/lib/bindings.ts`,
dengan pembungkus `web/src/lib/window-controls.ts` dan `web/src/lib/window-drag.ts`.

## Matriks platform

| Platform | Gaya                                       | Chrome aplikasi                                                                  |
| -------- | ------------------------------------------ | -------------------------------------------------------------------------------- |
| macOS    | `overlay` (`transparentTitlebar: true`)    | `TitleBar` + inset traffic light; tombol minimize/close aplikasi tidak dirender  |
| Windows  | `frameless: true`                          | `TitleBar`; minimize/close dirender webview                                      |
| Linux    | `frameless: true`                          | Sama seperti Windows                                                             |
| Semua    | `LULLABY_FRAMED_WINDOW=1` (`native`)       | Frame OS penuh; title bar kustom tetap ada, tombol window aplikasi disembunyikan |
| Semua    | `LULLABY_FRAMELESS_WINDOW=1` (`frameless`) | Tanpa frame di semua platform (termasuk macOS); kontrol window dirender webview  |

Risiko yang diketahui:

- **Resize tepi jendela** pada gaya `frameless` bergantung pada backend webview; bila sudut resize
  tidak muncul, gunakan `LULLABY_FRAMED_WINDOW=1`.
- **Bila runtime tidak punya `minimize()`**, tombol minimize tidak dirender pada gaya `frameless`
  (lihat [Kontrol jendela](#kontrol-jendela-binding)).
- **Inset traffic light macOS** memakai `padding-left: var(--titlebar-native-inset)` pada
  `.app-titlebar` saat `data-titlebar="overlay"`. Bila build macOS tertentu ternyata tidak memakai
  full-size content view, gunakan `LULLABY_FRAMELESS_WINDOW=1`.

## Verifikasi

```bash
deno task check          # deno check --desktop main.ts
deno task test           # termasuk test/window-state.test.ts, test/window-chrome.test.ts, test/desktop-window.test.ts, test/desktop-dock.test.ts
deno fmt --check && deno lint
npm --prefix web run test   # termasuk title-bar.test.ts, chrome-css.test.ts, window-controls.test.ts, window-gesture.test.ts
deno task dev            # uji manual
```

Uji manual yang menentukan:

1. drag area kosong strip tab -> window ikut bergerak (bukan teks yang ter-select),
2. macOS: traffic light native terlihat dan berfungsi (close/minimize/zoom),
3. Windows/Linux: tombol minimize/close di ujung kanan strip tab berfungsi,
4. ganti project -> judul window (dock/taskbar) dan teks di strip tab ikut berubah,
5. resize + pindahkan window, tutup, buka lagi -> ukuran/posisi sama,
6. masuk focus mode -> chrome strip tab tetap terlihat (satu-satunya jalan keluar),
7. klik dua kali di title bar (dan di area kosong strip tab) -> window maximize, klik dua kali lagi
   -> restore ke ukuran/posisi sebelumnya; klik satu kali (tanpa gerak) tidak memindahkan window.

## Popover panel sesi di bawah ikon tray (BG-9)

Setelah BG-8 (paritas tray/dock), bagian docs `tray_and_dock` yang belum dipakai adalah pola
**popover panel**:

```ts
const panel = tray.attachPanel({ url: `http://127.0.0.1:${port}/panel`, width: 360, height: 480 });
panel.window.bind("doThing", async () => {});
panel.show();
panel.hide();
panel.toggle();
console.log(panel.visible);
panel.destroy();
```

### Berkas

| Berkas                                 | Isi                                                                                                                                                                                                                          |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/desktop/tray-panel.ts`            | modul **murni** (tanpa `Deno.BrowserWindow`): `attachTrayPanel()`, `bindPanelWindow()`, `trayPanelUrl()`, `trayPanelAvailable()`, `trayBounds()`, `panelPositionUnderTray()`, `parsePanelAction()`, konstanta `TRAY_PANEL_*` |
| `src/desktop/window.ts`                | `panelBaseUrl()`, `handlePanelAction()`, `ensureSessionsPanel()`, `toggleSessionsPanel()`, fallback `createSessionsWindow()`; `destroyTray()` ikut melepas panel                                                             |
| `web/src/components/SessionsPanel.tsx` | panel ringan: daftar run aktif (`GET /api/chat/runs/active`) + tombol Cancel / Cancel all / Quit / Close                                                                                                                     |
| `web/src/main.tsx`                     | path `/panel/*` merender `SessionsPanel` (bukan shell `App`); `serveAsset()` sudah menyajikan `index.html` sebagai SPA fallback                                                                                              |
| `web/src/lib/bindings.ts`              | binding `panelAction(action)` + `hasPanelBindings()`                                                                                                                                                                         |
| `web/src/lib/chat-run-api.ts`          | `listActiveChatRuns()`                                                                                                                                                                                                       |
| `test/desktop-tray-panel.test.ts`      | guard sumber + uji fungsi murni (tanpa `--desktop`)                                                                                                                                                                          |

### Alur

1. Menu tray **Running sessions** (atau klik ganda ikon tray, BG-8) → `action("sessions")` →
   `toggleSessionsPanel()`.
2. `ensureSessionsPanel()` memasang `tray.attachPanel({ url, width: 360, height: 480 })`; base URL
   diambil dari `instance.json` (port sebenarnya) lalu `serveAppUrl()` (`DENO_SERVE_ADDRESS`).
3. Binding `panelAction` didaftarkan di **window panel** — `win.bind()` bersifat per-window, jadi
   tidak diwarisi dari window utama.
4. Aksi panel: `cancel` → `cancelAllChatRuns()`, `quit` → `forceProcessExit()` (ikut menghapus
   `instance.json`), `close` → panel disembunyikan.
5. Panel juga memanggil HTTP langsung untuk daftar run (`/api/chat/runs/active`) dan cancel per run
   (`POST /api/projects/:id/chat/runs/:runId/cancel`); **Cancel all / Quit** memakai binding
   `panelAction` lebih dulu.

### Guard & fallback

- `attachPanel` tidak ada, `trayId === 0` (backend tanpa status area), atau runtime menolak →
  `attachTrayPanel()` mengembalikan `null`, kegagalan dicatat (`console.warn`), dan menu tray
  BG-2/BG-7 tetap dipakai.
- Fallback docs ("alternatif manual"): window `frameless` + `noActivate` di bawah ikon tray,
  posisinya dari `tray.getBounds()` lewat `panelPositionUnderTray()` (ikon di paruh bawah layar →
  panel dibuka ke atas, lalu di-clamp ke dalam layar).
- Linux: posisi ikon tidak bisa di-query → `trayBounds()` mengembalikan `null` → perilaku lama (Show
  window / thin client).
- Daemon (`--daemon`) tidak boleh punya window sendiri (BG-5), jadi `createSessionsWindow()`
  langsung `null` di sana: daemon hanya memakai `attachPanel`, dan tanpa itu klik **Running
  sessions** tetap membuka thin client (BG-7).

### Catatan auth

Panel memuat URL yang sama dengan window utama, jadi cookie sesi `app_token` diharapkan datang dari
respons HTML (`serveAsset()`). Karena webview popover bisa saja belum membawa cookie itu (terutama
saat menempel ke daemon lewat thin client), panel menampilkan petunjuk
`panel.sessions.unauthorized`, dan tombol **Cancel all / Quit / Close** tetap berfungsi karena
memakai binding `panelAction` (IPC, tanpa HTTP).
