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

| Opsi                  | Default | Catatan di Lullaby                                            |
| --------------------- | ------- | ------------------------------------------------------------- |
| `title`               | -       | `"Lullaby"` saat start; setelah project dipilih webview memanggil binding `setWindowTitle` |
| `width` / `height`    | 800/600 | 1200x800 untuk window baru; sesudahnya dari `window.json`      |
| `x` / `y`             | tengah  | dari `window.json` bila ada                                    |
| `resizable`           | `true`  | tidak diubah                                                   |
| `alwaysOnTop`         | `false` | tidak dipakai                                                  |
| `frameless`           | `false` | **creation-only**; belum dipakai (lihat [Matriks platform](#matriks-platform)) |
| `noActivate`          | `false` | **creation-only**; tidak dipakai                               |
| `transparentTitlebar` | `false` | **creation-only**; `true` hanya di macOS                       |

## Lifecycle, ukuran, posisi

Diverifikasi ada: `show()`, `hide()`, `focus()`, `close()`, `reload()`,
`isClosed()`, `isVisible()`, `windowId`, `getSize()`, `setSize()`,
`getPosition()`, `setPosition()`, `isResizable()`, `setResizable()`,
`isAlwaysOnTop()`, `setAlwaysOnTop()`, `navigate(url)`, `executeJs(code)`,
`openDevtools(opts)`, `getNativeWindow()`.

**Tidak** ada `minimize()` / `maximize()` di daftar terdokumentasi. Ini yang
menahan kita dari memakai `frameless` di Windows/Linux: tanpa frame native,
tombol window hilang dan belum ada API pengganti.

## Judul window

Dokumentasi memuat `win.setTitle("...")`. Sebelumnya
`src/desktop/window.ts` berkomentar bahwa API ini "tidak ada di API publik" -
itu **salah** dan sudah diperbaiki.

Alur sekarang (satu sumber teks: `web/src/lib/window-title.ts`):

1. `TitleBar` menghitung `documentTitle(projectName)` -> `"<project> - Lullaby"`.
2. `document.title` di-set (dipakai webview + sebagian backend).
3. Binding `setWindowTitle` dipanggil untuk memastikan judul window native ikut.

Binding selalu `Promise<boolean>` dan tidak pernah melempar. `false` berarti
runtime tidak punya `setTitle()` (atau panggilannya gagal) - **bukan** klaim
palsu bahwa judul berubah. Fallback lama yang menulis properti `title` lalu
membacanya kembali sudah dihapus karena selalu mengembalikan `true` tanpa
mengubah apa pun di OS.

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
- Nilai dinormalisasi: lebar 640..20000, tinggi 480..20000, posisi
  +-100000. Posisi tidak valid **dibuang** (bukan diganti 0) agar window kembali
  ke tengah, bukan ke pojok kiri atas.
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
  `appInfo`, `chooseDirectory`, `checkDirectory`, `setWindowTitle` harus
  didaftarkan ulang di window itu.
- Handler berjalan dengan permission proses (`--allow-*` di-bake saat compile),
  jadi input webview wajib divalidasi di sisi Deno. Contoh: `setWindowTitle`
  memotong judul ke 200 karakter dan menolak string kosong.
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
boolean literal, atau `new Deno.BrowserWindow()` lebih dari satu kali).

## Pemakaian di Lullaby

`src/desktop/window.ts` mengekspor `isDesktopRuntime()` dan
`createMainWindow({ title })` (mengembalikan `null` di `deno run` biasa, sehingga
`deno task start` tetap jalan tanpa window). Binding yang terdaftar: `appInfo`,
`chooseDirectory`, `checkDirectory`, `setWindowTitle`. Klien tipenya di
`web/src/lib/bindings.ts`.

## Matriks platform

| Platform | Frame | Bar HTML 36 px (`web/src/titlebar.css`) |
| -------- | ----- | --------------------------------------- |
| macOS | `transparentTitlebar: true`, traffic light menimpa konten | Tampil, `padding-left: 78px` agar tidak tertimpa traffic light |
| Windows | frame native (default) | Tampil **di bawah** title bar OS -> dua bar |
| Linux | frame native (default) | Sama seperti Windows |

`frameless: true` + tombol window sendiri akan menghilangkan bar ganda, tapi
belum bisa dipakai: tidak ada `minimize()`/`maximize()` yang terdokumentasi, jadi
tombol minimize/maximize harus diakali lewat `setSize()`/`hide()` (rapuh dan
tidak konsisten antar-WM). Keputusan saat ini: **biarkan frame native di
Windows/Linux**, dan bar HTML hanya memuat judul + dua tombol kecil.

## Verifikasi

```bash
deno task check          # deno check --desktop main.ts
deno task test           # termasuk test/window-state.test.ts, test/desktop-window.test.ts
deno fmt --check && deno lint
deno task dev            # uji manual: judul ikut project, ukuran/posisi bertahan
```

Uji manual yang menentukan: ubah ukuran + pindahkan window, tutup aplikasi,
buka lagi -> ukuran/posisi harus sama; pilih project lain -> judul window native
ikut berubah.
