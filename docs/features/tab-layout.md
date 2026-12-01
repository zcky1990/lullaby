# Tab: urutan (drag & drop) dan split view ala VS Code

Dua kemampuan pada area utama:

1. **Ubah urutan tab** dengan drag & drop, `Alt+←/→`, atau context menu.
2. **Split view dua editor group** — dua pane, **masing-masing dengan strip tab sendiri**
   (mis. dokumen PRD di kiri + kode di kanan).

Melengkapi bagian **Area utama** di [../ui.md](../ui.md).

## Model: editor group (bukan "pin tab")

```
┌────────────────────────────────┬─┬────────────────────────────────┐
│ strip grup 1                   │⫼│ strip grup 2                   │
│ konten tab aktif grup 1        │ │ konten tab aktif grup 2        │
└────────────────────────────────┴─┴────────────────────────────────┘
        grip drag: role="separator", double-click = reset lebar
```

- Setiap tab **dimiliki satu** grup (`primary` kiri / `secondary` kanan). Sebuah tab tidak pernah
  dirender di dua pane sekaligus — tidak ada dua instance Monaco untuk file yang sama
  (dirty state, LSP, dan cursor tidak bisa berbeda).
- Model lama ("pin satu tab di pane kanan", satu strip) dihapus: strip kini dirender **per pane**,
  jadi memilih tab di pane kanan tidak lagi menukar isi pane kiri.
- **Tab aktif aplikasi** = tab aktif grup yang sedang fokus (konsep *active editor* VS Code). Itu yang
  dipakai `StatusBar`, explorer (penanda file terpilih), dan panel lain.
- Split terbuka/tertutup ditentukan isi grup kanan: kosong = tertutup. Menutup tab terakhir di pane
  kanan otomatis menutup split.

## Perilaku (mengikuti VS Code)

| Aksi | Hasil |
| ---- | ----- |
| `Cmd/Ctrl+\` | Tab aktif pindah ke pane kanan; tekan lagi = gabung kembali (toggle) |
| `Cmd/Ctrl+1` / `Cmd/Ctrl+2` | Fokuskan pane kiri / kanan |
| Klik di dalam pane | Pane itu jadi pane aktif (strip-nya lebih tegas) |
| Drag tab ke strip pane lain | Tab pindah pane; urutan mengikuti sisi drop (`before`/`after`) |
| Drag tab ke ruang kosong strip pane lain | Tab masuk ke akhir strip pane itu |
| `Alt+←` / `Alt+→` | Geser satu langkah **di dalam grupnya** (keyboard) |
| Klik kanan → Pindah ke pane kanan/kiri | Tab pindah pane (`nav.tab.splitToRight` / `splitToLeft`) |
| Klik kanan → Gabung ke pane kiri | Semua tab pane kanan kembali ke kiri (tidak ada tab ditutup) |
| Drag grip / `←` `→` saat grip fokus | Ubah lebar (langkah 24 px) |
| Double-click grip / `Enter` pada grip | Lebar kembali ke setengah area konten |
| Tutup tab terakhir pane kanan | Split tertutup otomatis |

Shortcut pane (`Cmd/Ctrl+\`, `Cmd/Ctrl+1|2`) diabaikan saat fokus ada di input/textarea/Monaco,
sehingga tidak mengganggu pengetikan (`isTypingTarget`).

Lebar pane kanan: `280–960 px` dan maksimum **60%** lebar area konten
(`clampSplitWidth(value, available)`), disimpan di `localStorage` `rnd.splitWidth:v1`
(`web/src/lib/tab-split.ts`). Saat area mengecil (chat dibuka, window di-resize) lebar di-clamp ulang
lewat `ResizeObserver`, jadi pane kiri tidak pernah hilang.

## Urutan tab

| Cara | Perilaku |
| ---- | -------- |
| Drag & drop | Seret tab; garis `bg-primary` menandai sisi sisip (setengah kiri = sebelum) |
| `Alt+←` / `Alt+→` | Geser satu langkah di grup yang sama |
| Klik kanan → Pindah … | **Pindahkan tab ke kiri** / **ke kanan** (nonaktif di ujung) |

- Implementasi memakai **HTML5 drag & drop native** (tanpa dependency baru); `draggable` dipasang di
  elemen tab, `setData("text/plain", id)` wajib agar Firefox memulai drag.
- Posisi sisip dihitung `dropEdgeAt(pointerX, rect)` → `before`/`after`. Perhitungan indeks ada di
  `web/src/lib/tab-groups.ts` (`moveTab`) untuk kedua kasus (dalam grup & antar grup), dengan
  semantik: indeks target dihitung pada array tujuan **tanpa** tab yang diseret.
- Komponen tab tidak memegang state: drag mengirim event `rnd:tab-order` (`requestTabReorder`) atau
  `rnd:tab-group` (`requestTabGroupMove`), context menu/keyboard mengirim `rnd:tab-menu`
  (`requestTabMenuAction`), dan `useEditorTabs` menerapkan semuanya.
- Urutan & pembagian pane hanya berlaku selama sesi (belum dipersist); yang dipersist hanya lebar
  pane kanan.
- `close-after`/`close-before` dihitung dari urutan **strip grup** tempat tab itu berada.

## Peta modul

| Berkas | Peran |
| ------ | ----- |
| `web/src/lib/tab-types.ts` | Tipe `EditorTab` + `TabKind` (dipakai strip, workspace, hook) |
| `web/src/lib/tab-groups.ts` | Model grup (pure): `moveTab`, `removeTab`, `addTab`, `syncTabs`, `isSplitOpen`, `tabsOfGroup` + bus `rnd:tab-group` |
| `web/src/lib/tab-order.ts` | Fungsi murni urutan (`dropInsertIndex`, `moveTabItem`, `moveTabByOffset`, `dropEdgeAt`) + bus `rnd:tab-order` |
| `web/src/lib/tab-menu.ts` | Bus `rnd:tab-menu` (`close-*`, `move-*`, `split`, `close-split`) |
| `web/src/lib/tab-shell.ts` | Ikon tab + kelas konten (`tabContentClass`, guard focus layout) |
| `web/src/lib/tab-split.ts` | Batas, reset, dan persistensi lebar pane kanan |
| `web/src/components/TabStrip.tsx` | Strip **satu pane**: tab, DnD, keyboard, context menu |
| `web/src/components/TabWorkspace.tsx` | Dua pane + grip resize + shortcut pane + empty state |
| `web/src/components/TabsBar.tsx` | Adapter tipis untuk shell yang belum dipatch (memakai `TabStrip`) |
| `web/src/hooks/useEditorTabs.ts` | Satu-satunya pemilik state: `tabs` + `groups`, aksi grup, `tabWorkspace` |

## Wiring ke shell (`App.tsx`)

`App.tsx` berukuran ±70 KB sehingga tidak bisa ditulis ulang utuh lewat tool chat (batas baca
±50.000 karakter). Perubahan shell memakai script ber-anchor, pola yang sama dengan
`ui:right-rail`:

```bash
deno task ui:tab-split          # dry-run: tampilkan 3 anchor + hasil
deno task ui:tab-split --write  # terapkan (atomik, hanya bila semua anchor cocok 1x)
```

Tiga langkah: import `TabWorkspace`, destructure `tabWorkspace` dari `useEditorTabs`, lalu strip lama
`<TabsBar … />` + blok area konten `cn(...)` diganti `<TabWorkspace workspace={tabWorkspace} … />`.

- Sebelum patch dijalankan, urutan tab, keyboard, dan context menu (termasuk "pindah ke pane lain")
  **sudah aktif**; hanya dua pane yang belum dirender, karena `App` masih memakai satu strip.
- Alternatif manual: terapkan tiga perubahan yang sama, lalu verifikasi dengan
  `cd web && npx tsc --noEmit`.

## Catatan: scroll

Pane konten memakai `tabContentClass()` yang selalu menyertakan `min-h-0 min-w-0 flex-1`; tanpa
`min-h-0` di rantai flex, `overflow-y-auto` tidak akan pernah aktif. Aturan scrollbar global dan
penjelasan "kenapa dulu kadang tidak terapply" ada di [ui-scroll.md](ui-scroll.md).

## Test

- `web/src/lib/tab-groups.test.ts` — model grup: pindah antar pane, urutan, hapus (tab aktif pindah
  ke tetangga), sinkronisasi dengan `setTabs`, bus `rnd:tab-group`.
- `web/src/lib/tab-order.test.ts` — `dropInsertIndex`, `moveTabItem`, `moveTabByOffset`,
  `dropEdgeAt`, bus `rnd:tab-order`.
- `web/src/lib/tab-shell.test.ts` — ikon semua `TabKind` + kelas konten (hanya `workspace` yang
  di-scroll shell).
- `web/src/lib/tab-split.test.ts` — clamp (min/max/rasio 60%), `resetSplitWidth`, persistensi.
- `web/src/lib/tab-ui.test.ts` — guard sumber: DnD native, dua bus, strip per pane, shortcut
  VS Code (`Cmd/Ctrl+\`, `1`, `2`), reset lebar, `TabWorkspace` tidak tersapu focus layout, script
  patch idempoten.
