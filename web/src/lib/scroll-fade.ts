/**
 * Fade tepi untuk scroller satu sumbu (dipakai strip tab).
 *
 * Kenapa tidak memakai scrollbar sebagai penanda: lihat komentar `.tabbar-scroll`
 * di `web/src/scroll.css` — di macOS (`WKWebView`) scrollbar bersifat overlay dan
 * warna kustom diabaikan, sedangkan di Windows/Linux scrollbar klasik memakan
 * 10 px dari tinggi strip 35 px. Satu-satunya penanda yang konsisten di semua
 * mesin adalah efek visual pada kontennya sendiri: tepi yang memudar menandakan
 * "masih ada tab di sisi itu".
 *
 * Modul ini murni supaya bisa dites tanpa DOM; `useScrollFade` yang mengukur
 * elemennya.
 */

/** Sisi mana yang menyembunyikan konten. */
export type ScrollFade = "none" | "start" | "end" | "both";

/**
 * Toleransi pembulatan (px).
 *
 * `scrollWidth`/`clientWidth` dibulatkan ke integer, dan pada zoom/DPI pecahan
 * selisih 1 px sering muncul. Tanpa toleransi, fade berkedip di posisi mentok.
 */
export const SCROLL_FADE_TOLERANCE = 2;

/**
 * Tentukan sisi yang perlu diberi fade.
 *
 * `start` = ada konten tersembunyi di kiri, `end` = di kanan. Elemen yang tidak
 * bisa digulir (atau pas) selalu `none` supaya tidak ada mask yang menipu.
 */
export function scrollFadeState(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
  tolerance: number = SCROLL_FADE_TOLERANCE,
): ScrollFade {
  if (
    !Number.isFinite(scrollLeft) || !Number.isFinite(clientWidth) || !Number.isFinite(scrollWidth)
  ) {
    return "none";
  }
  const max = scrollWidth - clientWidth;
  if (max <= tolerance) return "none";

  const left = Math.min(Math.max(scrollLeft, 0), max);
  const atStart = left <= tolerance;
  const atEnd = max - left <= tolerance;

  if (atStart && atEnd) return "none";
  if (atStart) return "end";
  if (atEnd) return "start";
  return "both";
}

/**
 * Berapa px scroll horizontal tambahan yang harus diterapkan saat roda mouse
 * berputar vertikal di atas strip tab (pola umum tab bar browser/editor).
 *
 * Mengembalikan `0` (biarkan mesin menangani) ketika:
 * - `Shift` ditekan: mesin sudah menerjemahkan wheel vertikal jadi horizontal,
 *   kalau kita tambahkan lagi hasilnya menggulir dua kali lebih cepat;
 * - `deltaX` dominan (trackpad): mesin sudah menggeser horizontal sendiri.
 */
export function horizontalWheelDelta(
  deltaX: number,
  deltaY: number,
  shiftKey: boolean,
): number {
  if (shiftKey) return 0;
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return 0;
  if (Math.abs(deltaX) >= Math.abs(deltaY)) return 0;
  return deltaY;
}
