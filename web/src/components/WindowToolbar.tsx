/**
 * Alias satu rilis (LOCAL-8A470B).
 *
 * Isi rail pindah ke `web/src/components/RightRail.tsx` karena rail sekarang
 * flex sibling di dalam baris `div.flex.min-h-0.flex-1` shell, bukan elemen
 * `position: fixed` di posisi top bar lama. Nama export lama dipertahankan
 * supaya `App.tsx` (70,8 KB — tidak bisa ditulis ulang utuh lewat tool) tetap
 * valid selama patch ber-anchor `deno task ui:right-rail --write` belum jalan.
 *
 * Setelah `App.tsx` mengimpor `RightRail` langsung, file ini boleh dihapus.
 */
export { RightRail as WindowToolbar } from "@/components/RightRail";
