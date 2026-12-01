# Tab: urutan (drag & drop) dan split view A/B

Dua kemampuan pada tab strip area utama:

1. **Ubah urutan tab** dengan drag & drop, `Alt+←/→`, atau context menu.
2. **Split view A/B** — pin satu tab di pane kanan sehingga dua tab terlihat bersamaan
   (mis. dokumen PRD di kiri + kode di kanan).

Melengkapi bagian **Area utama (`TabsBar`)** di [../ui.md](../ui.md); bagian itu belum memuat dua
fitur ini.

## Urutan tab

| Cara                  | Perilaku                                                                   |
| --------------------- | -------------------------------------------------------------------------- |
| Drag & drop           | Seret tab; garis `bg-primary` menandai sisi sisip (setengah kiri = sebelum) |
| `Alt+←` / `Alt+→`     | Geser satu langkah saat tombol tab sedang fokus (keyboard-only)             |
| Klik kanan → Pindah … | **Pindahkan tab ke kiri** / **ke kanan** (nonaktif di ujung)                |

- Implementasi memakai **HTML5 drag & drop native** (tanpa dependency baru); `draggable` dipasang
  di elemen tab, `setData("text/plain", id)` wajib agar Firefox memulai drag.
- Posisi sisip dihitung `dropEdgeAt(pointerX, rect)` → `before`/`after`, lalu
  `dropInsertIndex(fromIndex, targetIndex, edge)` menggeser indeks karena tab yang diseret dicabut
  lebih dulu. Semua fungsi murni ada di `web/src/lib/tab-order.ts` (+ `tab-order.test.ts`).
- `TabsBar` **tidak** memegang state tab: drag mengirim event `rnd:tab-order`
  (`requestTabReorder`), tombol/keyboard mengirim `rnd:tab-menu` (`requestTabMenuAction`), dan
  `useEditorTabs` (`web/src/hooks/useEditorTabs.ts`) menerapkan `moveTabItem` / `moveTabByOffset`.
- Urutan hanya berlaku selama sesi (belum dipersist); urutan tidak memengaruhi `close-after` /
  `close-before` karena keduanya dihitung dari urutan terkini.

## Split view A/B

```
┌───────────────────────────────┬─┬──────────────────────┐
│ pane kiri: tab aktif          │⫼│ pane kanan: tab pin  │
│ (flex-1, min-w-0)             │ │ (width, shrink-0)    │
└───────────────────────────────┴─┴──────────────────────┘
        grip resize: role="separator"
```

- Buka: klik kanan tab → **Buka di split view**. Pane kanan menampilkan header sendiri (ikon, judul,
  dot *belum disimpan*, tombol **fokus panel**, tombol **tutup split**).
- Tutup: tombol ✕ / **Tutup split view** di context menu / menutup tab yang dipin.
- **Klik tab yang sedang dipin** = tukar pane (kiri ⇄ kanan), bukan merender isi yang sama dua kali
  (Monaco ganda). Logika tukar ada di `selectTab` (`App.tsx`), dipandu `splitTab`.
- Tab yang **sedang aktif** tidak bisa dipin: pane kanan hanya akan menduplikasi pane kiri. Aturan
  itu satu ekspresi di `TabsBar` (`canPin = !pinned && !active && total > 1`). Tab yang sudah dipin
  ditandai ikon `Columns2` + `data-pinned="true"`.
- Lebar pane kanan: `280–960 px` dan maksimum **60%** lebar area konten
  (`clampSplitWidth(value, available)`), disimpan di `localStorage` `rnd.splitWidth:v1`
  (`web/src/lib/tab-split.ts`). Grip `role="separator"` + `aria-orientation="vertical"`.
- Split view tetap hidup di **focus mode**: pembungkusnya `div.flex.min-h-0.flex-1` (tanpa
  `items-stretch`) sehingga tidak tersapu selector
  `html[data-layout="focus"] main > div.flex.items-stretch` di `web/src/focus-layout.css`.
- `splitTabId` disimpan di `useEditorTabs` dan **tidak** ikut direset saat ganti project; nilainya
  aman karena tab id memuat project id (`file:<project>:…`, `doclocal:<project>:…`). Satu-satunya id
  lintas project adalah `global` — mem-pin ulang Global Settings setelah pindah project bukan
  masalah, tetapi bisa mengejutkan; reset manual dengan **Tutup split view**.

## Peta modul

| Berkas                                | Peran                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `web/src/components/TabsBar.tsx`      | Presentasi tab, DnD, keyboard `Alt+←/→`, context menu (termasuk split) |
| `web/src/components/TabWorkspace.tsx` | Dua pane + grip resize; menerima `renderTab` dari shell                |
| `web/src/lib/tab-order.ts`            | Fungsi murni urutan + event bus `rnd:tab-order`                        |
| `web/src/lib/tab-menu.ts`             | Event bus `rnd:tab-menu` (`close-*`, `move-*`, `split`, `close-split`) |
| `web/src/lib/tab-shell.ts`            | Ikon tab + kelas konten (`tabContentClass`, guard focus layout)        |
| `web/src/lib/tab-split.ts`            | Batas & persistensi lebar pane kanan                                   |
| `web/src/hooks/useEditorTabs.ts`      | Satu-satunya pemilik state tab: urutan, `splitTab`, pin/lepas           |

## Wiring ke shell (`App.tsx`)

`App.tsx` berukuran ±70 KB sehingga tidak bisa ditulis ulang utuh lewat tool chat (batas baca
±50.000 karakter). Perubahan shell memakai script ber-anchor, pola yang sama dengan
`ui:right-rail`:

```bash
deno task ui:tab-split          # dry-run: tampilkan 5 anchor + hasil
deno task ui:tab-split --write  # terapkan (atomik, hanya bila semua anchor cocok 1x)
```

Lima langkah: import `TabWorkspace`, destructure `splitTab`/`openInSplit`/`closeSplit`, tukar pane di
`selectTab`, prop `splitId` pada `<TabsBar>`, dan blok area konten `cn(...)` diganti `<TabWorkspace>`.

- Sebelum patch dijalankan, urutan tab, keyboard, dan context menu split **sudah aktif**; hanya pane
  kanan yang belum dirender (state `splitTab` belum dipakai). Status pin tetap terlihat di strip tab
  (ikon `Columns2`), jadi tidak ada aksi yang "hilang tanpa jejak".
- Alternatif manual: terapkan lima perubahan yang sama, lalu verifikasi dengan
  `cd web && npx tsc --noEmit`.

## Test

- `web/src/lib/tab-order.test.ts` — `dropInsertIndex`, `moveTabItem`, `moveTabByOffset`,
  `dropEdgeAt`, event bus (termasuk payload tidak lengkap).
- `web/src/lib/tab-shell.test.ts` — ikon semua `TabKind` + kelas konten (hanya `workspace` yang
  di-scroll shell).
- `web/src/lib/tab-split.test.ts` — clamp (min/max/rasio 60%), persistensi, nilai rusak.
- `web/src/lib/tab-ui.test.ts` — guard sumber: DnD native, bus `rnd:tab-order`/`rnd:tab-menu`,
  aturan `canPin`, `splitTabId` hanya di hook, `TabWorkspace` tidak tersapu focus layout, script
  patch idempoten.
