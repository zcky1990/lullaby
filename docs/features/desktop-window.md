# Window desktop (`Deno.BrowserWindow`)

Ringkasan API window yang **diverifikasi** dari dokumentasi resmi
<https://docs.deno.com/runtime/desktop/windows/> (salinan vendored:
`.agents/skills/deno-desktop/references/windows.md`), lalu dipetakan ke kode
Lullaby. Tujuannya mencegah dua jenis kesalahan yang pernah terjadi:

- menganggap sebuah API tidak ada padahal terdokumentasi (lihat
  [Judul window](#judul-window) - `setTitle()`),
- memakai opsi yang hanya bisa diset saat window dibuat seolah bisa diubah
  runtime (`frameless`, `noActivate`, `transparentTitlebar`).

## Model dasar

- Aplikasi desktop = `Deno.serve()` biasa. Runtime memilih port loopback dan
  menavigasi webview ke situ begitu listener hidup (`DENO_SERVE_ADDRESS`).
- **Konstruksi pertama** `new Deno.BrowserWindow()` *mengadopsi* window yang
  sudah terbuka saat startup; konstruksi berikutnya membuka window baru. Karena
  itu `createMainWindow()` (`src/desktop/window.ts`) hanya boleh dipanggil sekali
  - `main.ts` memanggilnya tepat satu kali sebelum `Deno.serve()`.
- Type-check wajib `deno check --desktop`; API desktop tidak ada di type lib
  default. Task `deno task check` sudah memakai flag itu.

## Opsi konstruktor

| Opsi | Default | Catatan di Lullaby |
| ---- | ------- | ------------------ |
| `title` | - | `"Lullaby"` saat start; setelah project dipilih webview memanggil binding `setWindowTitle` |
| `width` / `height` | 800/600 | 1200x800 untuk window baru; sesudahnya dari `window.json` |
| `x` / `y` | tengah | dari `window.json` bila ada |
| `resizable` | `true` | tidak diubah |
| `alwaysOnTop` | `false` | tidak dipakai |
| `frameless` | `false` | **creation-only**; Lullaby memakai `true` (default) - lihat [Title bar kustom](#title-bar-kustom-frameless) |
| `noActivate` | `false` | **creation-only**; tidak dipakai |
| `transparentTitlebar` | `false` | **creation-only**; hanya dikirim pada mode ber-frame macOS |

## Title bar kustom (`frameless`)

Sejak LOCAL-C7E1A4 rev. 2, window dibuat **tanpa frame OS** dan chrome-nya
dirender webview. Alasannya: title bar OS + bar HTML berarti dua baris judul di
Windows/Linux, dan bar HTML terpisah 36 px memakan ruang di semua platform.

```
┌──────────────────────────────────────────────┬─────────────────────┐
│ [tab] [tab] [tab] ....... area drag ......   │ Rindu - …/deno-app  │ [💬][⤢] │ [–][×] │
└──────────────────────────────────────────────┴─────────────────────┘
   strip tab (35 px) = title bar kustom
```

| Bagian | Berkas | Catatan |
| ------ | ------ | ------- |
| Layout chrome | `web/src/chrome.css` | Tinggi `--tabbar-h: 35px`, style tombol, area drag |
| Tombol | `web/src/components/TabBarChrome.tsx` | Nama project, Chat, Focus, minimize, close |
| Area drag | `web/src/components/TabStrip.tsx` (`[data-tabbar-drag]`) | `pointerdown` -> binding `windowDrag` |
| Host state | `web/src/components/TitleBar.tsx` | Tanpa DOM; `useLayoutMode`, listener chat, judul, jembatan perintah |
| Bus | `web/src/lib/chrome.ts` | State satu arah + perintah balik |

Kembali ke frame OS bila perlu (mis. ingin tombol window bawaan OS):

```bash
LULLABY_FRAMED_WINDOW=1 deno task dev
```

`frameless` hanya bisa diset saat konstruksi, jadi env ini dibaca sebelum
`new Deno.BrowserWindow(...)`. Pada mode ber-frame, `transparentTitlebar` tetap
dikirim di macOS seperti sebelumnya.

### Kontrol jendela (binding)

| Binding | Isi | Perilaku |
| ------- | --- | -------- |
| `windowCapabilities()` | `{ frameless, minimize, maximize, close }` | Webview menyembunyikan tombol yang tidak didukung |
| `windowControl(action)` | `close` / `minimize` / `maximize` | `false` bila tidak didukung atau gagal; tidak pernah melempar |
| `windowDrag(payload)` | `{ phase: start\|move\|end, screenX?, screenY? }` | `setPosition()` selama drag |

**Penting dan jujur**: dokumentasi hanya memuat `close()`. `minimize()` dan
`maximize()` **tidak** terdaftar, jadi keduanya diprobe dengan `typeof` dan
dilaporkan lewat `windowCapabilities()`; tombolnya hanya dirender bila runtime
benar-benar punya API itu. Konsekuensi yang harus diketahui:

- bila runtime tidak menyediakan `minimize()`, versi frameless **tidak punya
  tombol minimize** (tidak ada cara aman: `hide()` tanpa tray = window tak bisa
  dipanggil kembali),
- `maximize()` (double-click area drag) bersifat best-effort.

### Drag window frameless

`-webkit-app-region: drag` **tidak** terdokumentasi untuk webview Deno
(properti itu milik Electron/Chromium PWA), sehingga drag dikerjakan eksplisit:

1. `pointerdown` di area kosong strip tab -> `windowDrag({ phase: "start", screenX, screenY })`,
2. `pointermove` -> `windowDrag({ phase: "move", ... })`; Deno menghitung
   `posisi_awal + (kursor - kursor_awal)` lalu `setPosition()`,
3. `pointerup` -> `windowDrag({ phase: "end" })`.

Delta per event dibatasi `MAX_DRAG_DELTA` (20.000) dan hanya angka finite yang
diterima, supaya payload aneh dari webview tidak melempar window keluar layar.
Di browser biasa (`deno run -A main.ts`) binding tidak ada, `hasWindowDrag()`
`false`, dan handler tidak `preventDefault` - tidak ada efek samping.

## Lifecycle, ukuran, posisi

Diverifikasi ada: `show()`, `hide()`, `focus()`, `close()`, `reload()`,
`isClosed()`, `isVisible()`, `windowId`, `getSize()`, `setSize()`,
`getPosition()`, `setPosition()`, `isResizable()`, `setResizable()`,
`isAlwaysOnTop()`, `setAlwaysOnTop()`, `navigate(url)`, `executeJs(code)`,
`openDevtools(opts)`, `getNativeWindow()`.

**Tidak** ada `minimize()` / `maximize()` di daftar terdokumentasi - lihat
[Kontrol jendela](#kontrol-jendela-binding) untuk konsekuensinya pada mode
frameless.

## Judul window

Dokumentasi memuat `win.setTitle("...")`. Alur sekarang (satu sumber teks:
`web/src/lib/window-title.ts`):

1. `TitleBar` menghitung `documentTitle(projectName)` -> `"<project> - Lullaby"`.
2. `document.title` di-set (dipakai webview + sebagian backend).
3. Binding `setWindowTitle` dipanggil agar judul window native ikut berubah saat
   project dipilih/diganti nama.

Binding selalu `Promise<boolean>` dan tidak pernah melempar. `false` berarti
runtime tidak punya `setTitle()` (atau panggilannya gagal) - **bukan** klaim
palsu bahwa judul berubah. Fallback lama yang menulis properti `title` lalu
membacanya kembali sudah dihapus karena selalu mengembalikan `true` tanpa
mengubah apa pun di OS.

Catatan mode frameless: judul OS tidak terlihat di window, tetapi tetap penting
untuk window switcher, dock, dan taskbar. Judul yang dilihat user ada di
`TabBarChrome` (teks nama project di ujung kanan strip tab).

## Geometri window (persistensi)

Dokumentasi menyatakan eksplisit: *"Deno does not remember a window's size or
position between runs"*, dan menyarankan aplikasi menyimpannya sendiri. Beberapa
window manager (mis. KDE) juga tidak memulihkannya.

| Bagian | Berkas |
| ------ | ------ |
| Path berkas (`<appData>/window.json`) | `src/core/paths.ts` -> `windowStatePath()` |
| Normalisasi + batas nilai (murni) | `src/desktop/window-state.ts` |
| Baca saat start, tulis saat berubah | `src/desktop/window.ts` -> `readSavedGeometry`, `trackGeometry` |
| Test | `test/window-state.test.ts` |

Perilaku:

- Baca **sinkron** saat konstruksi (berkas < 100 byte, window butuh ukuran
  awal). Berkas hilang / JSON rusak / izin ditolak -> default 1200x800 di tengah
  layar, tanpa error.
- Disimpan saat event `resize`, `move`, dan `close`, dengan debounce 400 ms.
  `resize`/`move` adalah `CustomEvent` ber-`detail`; kita membaca ulang lewat
  `getSize()`/`getPosition()` supaya tidak terikat bentuk payload.
- Nilai dinormalisasi: lebar 640..20000, tinggi 480..20000, posisi +-100000.
  Posisi tidak valid **dibuang** (bukan diganti 0) agar window kembali ke tengah,
  bukan ke pojok kiri atas.
- Penulisan bersifat best-effort: gagal menulis tidak pernah menggagalkan start.
- Batas monitor **tidak** diketahui (tidak ada API screen), jadi window yang
  tersimpan di monitor yang sudah dicabut bisa terbuka di luar layar. Mitigasi
  sementara: hapus `window.json`.

## Event

Diverifikasi: `resize`, `move`, `focus`, `blur`, `close`, `keydown`, `keyup`,
`mousemove`, `mouseenter`, `mouseleave`, `mousedown`, `mouseup`, `click`,
`dblclick`, `wheel`, `menuclick`, `contextmenuclick`. `resize`, `move`, dan
event menu adalah `CustomEvent`; sisanya meniru event browser.

`close` mendukung `preventDefault()` untuk dialog "simpan dulu". Belum dipakai:
menutup window saat ini langsung mematikan PTY terminal
(`src/server/terminal-sessions.ts`), jadi konfirmasi bisa ditambahkan nanti bila
diinginkan.

## Bindings (Deno <- webview)

Aturan yang relevan untuk `src/desktop/window.ts`:

- Data yang menyeberang hanya **JSON + `Uint8Array`**; `Date`, `Map`, `Set`,
  `RegExp`, typed array lain, dan `ArrayBuffer` rusak tanpa error. Semua binding
  Lullaby mengirim objek polos / string / boolean, jadi aman.
- Error handler sampai di webview sebagai `{ name, message, stack }`, bukan
  `Error`.
- Binding bersifat **per-window**; kalau nanti ada window kedua (mis. Settings),
  `appInfo`, `chooseDirectory`, `checkDirectory`, `setWindowTitle`,
  `windowCapabilities`, `windowControl`, `windowDrag` harus didaftarkan ulang di
  window itu.
- Handler berjalan dengan permission proses (`--allow-*` di-bake saat compile),
  jadi input webview wajib divalidasi di sisi Deno. Contoh: `setWindowTitle`
  memotong judul ke 200 karakter dan menolak string kosong; `windowControl`
  memakai daftar putih aksi (`isWindowAction`); `windowDrag` hanya menerima
  `phase` yang dikenal + angka finite.
- Handler **wajib** mengembalikan `Promise` (signature runtime:
  `(...args: any[]) => Promise<unknown>`). Lihat
  [Kendala type-check](#kendala-type-check-deno-check---desktop).

## Kendala type-check (`deno check --desktop`)

Dua kegagalan yang mudah terulang di berkas ini. Keduanya **tidak terlihat** oleh
`deno test` biasa, karena `Deno.BrowserWindow` tidak ada di runtime test:

| Gejala | Sebab | Perbaikan |
| ------ | ----- | --------- |
| `TS2322: Type 'Timeout' is not assignable to type 'number'` | `setTimeout` mengembalikan `number` pada type lib Deno, tetapi `Timeout` bila type lib lain (mis. dependency ber-`@types/node`) ikut termuat | handle timer ditulis `ReturnType<typeof setTimeout>` (`type TimerHandle`), bukan `number` |
| `TS2345: Type 'boolean' is not assignable to type 'Promise<unknown>'` | `win.bind()` bertipe `(this: BrowserWindow, ...args: any[]) => Promise<unknown>`; handler yang mengembalikan nilai primitif ditolak | jadikan handler `async` (atau bungkus `Promise.resolve(...)`) |

Penjaganya `test/desktop-window.test.ts`: membaca sumber `window.ts` dan gagal
bila pola lama kembali (handle timer `number`, handler `bind` mengembalikan
boolean literal, `new Deno.BrowserWindow()` lebih dari satu kali, atau guard
`typeof` untuk API opsional hilang).

## Pemakaian di Lullaby

`src/desktop/window.ts` mengekspor `isDesktopRuntime()` dan
`createMainWindow({ title })` (mengembalikan `null` di `deno run` biasa, sehingga
`deno task start` tetap jalan tanpa window). Binding yang terdaftar: `appInfo`,
`chooseDirectory`, `checkDirectory`, `setWindowTitle`, `windowCapabilities`,
`windowControl`, `windowDrag`. Klien tipenya di `web/src/lib/bindings.ts`, dengan
pembungkus `web/src/lib/window-controls.ts` dan `web/src/lib/window-drag.ts`.

## Matriks platform

| Platform | Frame | Chrome aplikasi |
| -------- | ----- | --------------- |
| macOS | `frameless: true` (default) | Strip tab = title bar kustom; tidak ada traffic light OS (minimize/close di kanan) |
| Windows | `frameless: true` (default) | Strip tab = title bar kustom; tidak ada bar ganda |
| Linux | `frameless: true` (default) | Sama seperti Windows |
| Semua | `LULLABY_FRAMED_WINDOW=1` | Frame OS kembali; strip tab tetap ada (chrome aplikasi tidak dihapus, tombol window disembunyikan bila kapabilitas `frameless` false) |

Risiko yang diketahui pada mode frameless:

- **Resize tepi jendela** bergantung pada backend webview; bila sudut resize
  tidak muncul, gunakan `LULLABY_FRAMED_WINDOW=1` (dicatat sebagai isu terbuka).
- Bila runtime tidak punya `minimize()`, tombol minimize tidak dirender
  (lihat [Kontrol jendela](#kontrol-jendela-binding)).

## Verifikasi

```bash
deno task check          # deno check --desktop main.ts
deno task test           # termasuk test/window-state.test.ts, test/desktop-window.test.ts
deno fmt --check && deno lint
npm --prefix web run test   # termasuk title-bar.test.ts, chrome.test.ts, window-controls.test.ts
deno task dev            # uji manual
```

Uji manual yang menentukan:

1. drag area kosong strip tab -> window ikut bergerak (bukan teks yang ter-select),
2. tombol minimize/close di ujung kanan strip tab berfungsi,
3. ganti project -> judul window (dock/taskbar) dan teks di strip tab ikut berubah,
4. resize + pindahkan window, tutup, buka lagi -> ukuran/posisi sama,
5. masuk focus mode -> chrome tetap terlihat (satu-satunya jalan keluar).
