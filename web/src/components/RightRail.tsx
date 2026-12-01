/**
 * Alias rail kanan (LOCAL-8A470B → LOCAL-C7E1A4).
 *
 * Tombol Chat/Focus sudah dipindah dari rail vertikal ke **title bar** di atas
 * shell (`web/src/components/TitleBar.tsx`). Nama export lama dipertahankan
 * supaya `App.tsx` (70,8 KB, tidak bisa ditulis ulang utuh lewat tool) tetap
 * valid dalam dua keadaan sekaligus:
 *
 * - `<WindowToolbar … />` di posisi top bar lama → `WindowToolbar.tsx` →
 *   alias ini → `TitleBar`,
 * - `<RightRail … />` sebagai flex sibling terakhir (hasil
 *   `deno task ui:right-rail --write`) → alias ini → `TitleBar`.
 *
 * Props yang dipakai shell (`chatOpen`, `onToggleChat`, `projectName`,
 * `workspace`) identik dengan `TitleBar`, jadi tidak ada penerjemahan props.
 *
 * Bar tidak lagi ikut flow, jadi posisi render di `App.tsx` tidak lagi penting:
 * CSS (`web/src/titlebar.css`) memakai `position: fixed` + padding kompensasi
 * pada shell kolom.
 *
 * Setelah `App.tsx` diimpor langsung ke `TitleBar`, file ini boleh dihapus.
 */
export { TitleBar as RightRail } from "@/components/TitleBar";
