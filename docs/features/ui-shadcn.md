# Komponen UI (shadcn)

Semua komponen visual aplikasi berasal dari registry **shadcn/ui** (`style: new-york`,
`baseColor: zinc`, `iconLibrary: lucide`, Tailwind v4 + CSS variables) dan hidup di
`web/src/components/ui/`. Tidak ada design system kedua: kalau sebuah bagian UI butuh tombol, badge,
dialog, atau alert, komponennya **ditambahkan ke folder itu** (bentuk registry) lalu dipakai —
bukan dirakit ulang dari `div` + kelas Tailwind di komponen fitur.

## Konfigurasi

| Hal               | Nilai                                                                        |
| ----------------- | ---------------------------------------------------------------------------- |
| Config            | `web/components.json`                                                        |
| Alias             | `@/components`, `@/components/ui`, `@/lib`, `@/hooks` (Vite + `tsconfig.json`) |
| CSS variables     | `web/src/index.css` (token `:root`, `.dark`, color preset per `data-theme`)   |
| Util class        | `cn()` di `web/src/lib/utils.ts` (`clsx` + `tailwind-merge`)                  |
| Primitif Radix    | `@radix-ui/react-*` untuk komponen yang dipakai; sisanya lewat paket `radix-ui` |
| Ikon              | `lucide-react` (ukuran/ketebalan global di `web/src/icons.css`)               |
| Layer & fullscreen | `web/src/layers.css` (`#root { isolation: isolate }`, `[data-fullscreen]`)   |

Menambah komponen baru: `npx shadcn@latest add <nama>` di folder `web/`, lalu periksa hasilnya —
dua kesalahan pernah masuk dan sekarang dijaga test (`web/src/lib/ui-imports.test.ts`):

1. `import { cn } from "cn"` (nama paket npm, bukan util project) → `tailwind-merge` tidak dipakai,
2. `React.ComponentProps` tanpa `import * as React` → TS2686 (UMD global).

## Inventaris

| Komponen                          | Dipakai untuk                                                        |
| --------------------------------- | -------------------------------------------------------------------- |
| `alert.tsx`                       | Callout error/sukses (`default`, `destructive`, `success`)            |
| `badge.tsx`                       | Status/label (`default`, `secondary`, `destructive`, `outline`, `success`) |
| `button.tsx`                      | Semua aksi (`default`, `destructive`, `outline`, `secondary`, `ghost`, `link`) |
| `button-group.tsx`                | Kontrol gabungan (Chat + menu sesi di title bar)                     |
| `card.tsx`                        | Panel bersekat: `CardHeader`/`CardTitle`/`CardDescription`/`CardContent`/`CardFooter` |
| `checkbox.tsx`                    | Pilihan multi (daftar sesi chat)                                      |
| `collapsible.tsx`                 | Blok yang bisa dilipat (proses berpikir chat, daftar perubahan file)  |
| `context-menu.tsx`                | Klik kanan (tab, explorer)                                            |
| `dialog.tsx`                      | Dialog modal + **layar penuh** lewat prop `fullscreen` (portal Radix)  |
| `dropdown-menu.tsx`               | Menu pilihan di toolbar/panel                                         |
| `empty.tsx`                       | State kosong (`EmptyMedia` + `EmptyHeader` + `EmptyDescription`)      |
| `field.tsx`                       | Kerangka form: `Field`, `FieldSet`/`FieldLegend`, `FieldLabel`, `FieldDescription`, `FieldError` |
| `input-group.tsx`                 | Input dengan addon (ikon cari di menu sesi)                           |
| `input.tsx`                       | Input satu baris (autocapitalize/autocorrect dimatikan untuk WKWebView) |
| `item.tsx`                        | Baris daftar: media, judul, deskripsi, aksi                           |
| `label.tsx`                       | Label aksesibel (dipakai juga oleh `FieldLabel`)                       |
| `select.tsx`                      | Pilihan tunggal                                                       |
| `separator.tsx`                   | Garis pemisah (bukan `<hr>` / `div.border-t`)                          |
| `skeleton.tsx`                    | Placeholder loading                                                   |
| `spinner.tsx`                     | Indikator proses berjalan (`Loader2Icon` + spin)                       |
| `switch.tsx`                      | Toggle on/off                                                          |
| `textarea.tsx`                    | Input multi-baris (pesan commit, prompt, parameter)                    |
| `toggle.tsx`, `toggle-group.tsx`  | Pilihan 2–7 opsi / mode tampilan                                       |

`web/src/components/reui/` berisi komponen gaya shadcn tambahan (bukan dari registry inti) untuk
kebutuhan spesifik aplikasi.

## Aturan yang dipakai saat menulis UI

1. **Komponen dulu, markup kemudian.** Butuh callout → `Alert`; butuh state kosong → `Empty`;
   butuh pembatas → `Separator`; butuh label status → `Badge`.
2. **`className` untuk layout, bukan untuk mengganti warna/typography komponen.** Ukuran teks kecil
   pada judul seksi boleh, tetapi warna selalu dari varian atau token.
3. **Warna semantik.** `bg-card`, `text-muted-foreground`, `bg-destructive/10`, `text-success` —
   jangan `bg-blue-500`, `text-emerald-600`, atau `dark:text-…`. Override `dark:` manual dilarang
   karena setiap color preset (`claude`, `supabase`, `vscode`, `lullaby`) punya token sendiri.
4. **Tanpa `space-x-*`/`space-y-*`.** Pakai `flex` + `gap-*`.
5. **`size-*`** untuk elemen persegi (ikon, tombol ikon), `truncate` untuk teks satu baris.
6. **`z-index` ditangani komponen overlay.** `Dialog`/`DropdownMenu` sudah punya stacking sendiri —
   jangan menambah `z-50` manual, dan jangan merender overlay di dalam container ber-`transform`
   (penyebab dialog "cuma di sidebar"). Chrome shell (`#root`) diisolasi
   (`isolation: isolate`, `web/src/layers.css`) supaya tidak pernah menutupi overlay portal.
7. **Dialog selalu punya `DialogTitle`.** Boleh `sr-only` bila judul visual tidak diinginkan.
8. **Form memakai `Field`.** `FieldLabel` + kontrol + `FieldDescription` (hint) + `FieldError`
   (validasi, `role="alert"`). Validasi memakai `aria-invalid` pada kontrol.
9. **Dialog layar penuh memakai prop `fullscreen`, bukan salinan kelas.** `DialogContent` punya
   `fullscreen?: boolean` yang menandai `data-fullscreen="true"` + `FULLSCREEN_CLASSES`
   (`inset-0`, `max-w-none`, `translate-*-0`, …), lalu `web/src/layers.css` memaksa
   `position: fixed; inset: 0; transform: none`. Pemanggil cukup menambah kelas **struktur**
   (`flex flex-col gap-0 overflow-hidden`). Jangan memakai `h-dvh`/`w-full` untuk permukaan layar
   penuh: `fixed` + `inset: 0` mengikat keempat sisi ke viewport sehingga title bar, status bar,
   chat sidebar, dan rail menu ikut tertutup (rincian: `docs/features/api-commit-dialog.md`).

## Contoh nyata: dialog commit Menu API

`web/src/components/api/ApiCommitDialog.tsx` adalah rujukan komposisi lengkap:

| Bagian           | Komponen                                                                 |
| ---------------- | ------------------------------------------------------------------------ |
| Bingkai          | `Dialog` + `DialogContent` (portal, `fullscreen`)                        |
| Header           | `DialogHeader` + `DialogTitle`/`DialogDescription` + `Badge` + `Button`    |
| Kolom file       | `Card` + `CardHeader`/`CardTitle`/`CardContent`, baris = `Badge` varian    |
| State kosong     | `Empty` + `EmptyMedia` + `EmptyDescription`                              |
| Loading          | `Skeleton` (daftar) + `Spinner` (tombol/status)                          |
| Form pesan       | `Field` + `FieldLabel` + `Textarea` + `FieldDescription`                  |
| Error / sukses   | `Alert variant="destructive"` / `Alert variant="success"`                 |
| Footer           | `DialogFooter` + `Button` (pemisah `<Separator />` di bawah header)       |

Status file tidak memakai kelas warna manual: `gitFileBadgeVariant(code)` di
`web/src/lib/api-git-files.ts` memetakan kode porcelain (`A`, `M`, `D`, `R`, `??`) ke varian
`Badge` (`success`, `secondary`, `destructive`, `outline`), jadi ikut tema light/dark dan semua
color preset. `gitFileTone()` (kelas `text-emerald-*` dan sejenisnya) sudah **deprecated** dan hanya
tersisa untuk pemakaian teks biasa.

## Guard & verifikasi

```bash
npm --prefix web run test    # ui-imports, ui-layers, api-commit-dialog-shadcn, api-dialogs-ui, icon-style
npm --prefix web run build   # pastikan komponen berat tetap di chunk terpisah (lazy)
```

| Guard                              | Menjaga                                                              |
| ---------------------------------- | -------------------------------------------------------------------- |
| `web/src/lib/ui-imports.test.ts`   | `cn` dari `@/lib/utils`, `import * as React` di semua `components/ui` |
| `web/src/lib/ui-layers.test.ts`    | `layers.css` (`#root` isolation + `[data-fullscreen]`), kontrak prop `fullscreen`, dialog tengah tetap tengah |
| `web/src/lib/api-commit-dialog-shadcn.test.ts` | dialog commit memakai primitif registry, tanpa `<textarea>`/`dark:`/palet mentah |
| `web/src/lib/api-dialogs-ui.test.ts` | dialog Menu API: portal, `fullscreen`, area scroll, teks `break-words` |
| `web/src/lib/icon-style.test.ts`   | kontrak `icons.css` (ukuran/ketebalan/gaya ikon)                     |

## Catatan

- Komponen registry **disimpan sebagai source** di repo, bukan dependency paket. Upgrade mengikuti
  alur `npx shadcn@latest add <komponen> --dry-run` → `--diff <file>` → merge manual; jangan menimpa
  tanpa memeriksa perubahan lokal.
- Beberapa komponen sengaja **belum** ditambahkan (mis. `tooltip`, `scroll-area`, `table`) karena
  belum ada kebutuhan nyata dan menambah berat bundle; `title`/`overflow-y-auto` cukup untuk kasus
  sekarang. Tambahkan saat memang dibutuhkan.
- `docs/ui.md` menjelaskan shell aplikasi (title bar, panel, tab); dokumen ini menjelaskan
  **komponen** yang dipakai untuk membangunnya.
- Aplikasi menjalankan bundel `web/dist` — setelah mengubah komponen UI, jalankan
  `npm --prefix web run build` sebelum menilai hasilnya di aplikasi desktop.
