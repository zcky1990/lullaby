# Gaya ikon (icon style)

Ikon antarmuka bisa diubah karakternya dari **Global Settings → Appearance & Editor → Icons**.
Selain *size* dan *weight* yang sudah ada, ada dimensi ketiga: **style**.

| Style     | Nama UI  | Karakter                                                                 |
| --------- | -------- | ------------------------------------------------------------------------ |
| `outline` | Garis    | Default lucide: garis 2 px, sambungan membulat, tanpa efek                |
| `rounded` | Lembut   | Garis lebih tipis (−0,35), sambungan membulat, tanpa bayangan             |
| `toon`    | Toon     | Garis tebal (+0,9) + halo `currentColor` + bayangan stiker (kartun)       |
| `pixel`   | Piksel   | Ujung kotak (`butt`), sambungan `miter`, `shape-rendering: crispEdges`    |
| `neon`    | Neon     | Sedikit lebih tebal (+0,4) + glow dua lapis dari warna teks               |

Pratinjau 6 ikon di bawah select memakai gaya yang sedang aktif, jadi perubahan langsung terlihat.

## Di mana state-nya

| Lapisan | Lokasi | Catatan |
| --- | --- | --- |
| Komponen | `web/src/components/ThemeProvider.tsx` | `iconStyle` + `setIconStyle` di context, sejajar `iconSize`/`iconWeight` |
| `<html>` | `data-icon-style="…"` | Ditulis effect `ThemeProvider`; **hanya** nilai dari daftar yang diizinkan |
| Cache awal | `localStorage` `rnd.iconStyle:v1` | Dipakai sebelum backend menjawab |
| Sumber kebenaran | `app_settings.ui_preferences.iconStyle` | Via `GET/PUT /api/settings/ui` |
| Validasi | `src/config/schema.ts` → `UiPreferencesInput` (strict) | Gaya tak dikenal → `400 invalid_input` |
| Tipe klien | `web/src/lib/api.ts` → `UiPreferences.iconStyle` | Harus sama dengan schema |
| CSS | `web/src/icons.css` | Diimpor setelah `index.css` di `web/src/main.tsx` |

Backend dipakai (bukan hanya `localStorage`) karena origin webview desktop memakai port loopback
yang bisa berubah tiap launch — `localStorage` per-origin bisa hilang. Pola ini sama dengan
`iconSize`/`iconWeight`.

## Cara CSS-nya bekerja

`index.css` lama menulis `stroke-width` langsung per weight
(`html[data-icon-weight="bold"] svg.lucide { stroke-width: 2.5 }`). Kalau gaya ditambahkan dengan
cara yang sama, dua aturan bertabrakan pada spesifisitas identik (0,2,2) dan **berkas yang diimpor
terakhir menang** — salah satu preferensi jadi tidak berefek.

`icons.css` memecahnya menjadi variabel:

```css
html[data-icon-weight="bold"] { --icon-stroke-base: 2.5; }
html[data-icon-style="toon"] { --icon-style-stroke-extra: 0.9; }

html[data-icon-style] svg.lucide {
  stroke-width: calc(var(--icon-stroke-base) + var(--icon-style-stroke-extra));
  stroke-linecap: var(--icon-style-cap);
  stroke-linejoin: var(--icon-style-join);
  filter: var(--icon-style-filter);
  shape-rendering: var(--icon-style-render);
}
```

- **Weight menambah/mengurangi dari base**, gaya menambah `extra`. Semua kombinasi valid
  (mis. `bold` + `toon` = 3,4).
- Cakupan selector hanya `svg.lucide`: logo brand, diagram Mermaid, dan ikon di dalam Monaco tidak
  ikut berubah.
- Tanpa `!important`. Aturan gabungan menang karena `icons.css` diimpor setelah `index.css`.
- `filter` hanya dipakai `toon` dan `neon`; gaya lain `filter: none` supaya ikon biasa tidak
  membayar biaya compositing.

## Batas yang perlu diketahui

- `toon`/`neon` memakai `drop-shadow` per ikon. Di layar dengan ratusan ikon sekaligus (mis. board
  besar) ini lebih mahal daripada `outline`; matikan lewat Global Settings bila terasa berat.
- `pixel` mematikan antialias (`crispEdges`) — memang tujuannya, tetapi garis diagonal jadi bergerigi.
- `neon` memakai `currentColor`, jadi di tema terang efeknya terbaca sebagai bayangan gelap, bukan
  glow. Paling pas di tema gelap.
- Gaya tidak mengubah ukuran ikon; `data-icon-size` (`sm`/`md`/`lg`) tetap berlaku.

## Menambah gaya baru

Empat tempat harus sinkron (dijaga `web/src/lib/icon-style.test.ts`):

1. `web/src/icons.css` — blok `html[data-icon-style="<id>"] { … }` dengan urutan yang sama seperti UI.
2. `web/src/components/ThemeProvider.tsx` — union `IconStyle` + daftar di `readString(ICON_STYLE_KEY, […])`.
3. `web/src/components/GlobalSettingsView.tsx` — entri `ICON_STYLE_OPTIONS` (+ label/hint di i18n).
4. `src/config/schema.ts` (`iconStyle: z.enum([…])`) dan `web/src/lib/api.ts` (`UiPreferences.iconStyle`).

Lalu tambah key `icons.style.<id>` + `icons.style.<id>Hint` di
`web/src/lib/i18n/messages/{en,id}/icons.ts` (parity id/en dijaga `i18n.test.ts`).

## Verifikasi

```bash
npm --prefix web run typecheck
npm --prefix web run test          # icon-style.test.ts, i18n.test.ts
deno task test                     # ui-preferences.test.ts
deno task verify
```

Manual: buka Global Settings → Appearance & Editor → Icons, ganti gaya, lalu reload aplikasi —
pilihan harus bertahan (berasal dari `ui_preferences`, bukan hanya `localStorage`).
