import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard CSS scroll (`web/src/scroll.css`) - revisi LOCAL-B0F2C7.
 *
 * Riwayat bug: gaya scrollbar "kadang-kadang tidak terapply" di tab bar dan
 * board tiket. Versi pertama berkas ini menulis default pada `:where(*)`.
 * Karena `scrollbar-width`/`scrollbar-color` adalah properti **warisan**,
 * menulisnya pada `*` menjadikannya deklarasi langsung di setiap elemen -
 * deklarasi langsung selalu menang atas warisan, sehingga komponen tidak bisa
 * lagi menyembunyikan/menyesuaikan scrollbar-nya sendiri.
 *
 * Kontrak sekarang:
 * 1. Default dipasang di `html` saja (diwariskan, tetap bisa ditimpa komponen).
 * 2. Semua aturan `::-webkit-scrollbar` hanya di dalam satu
 *    `@supports not (scrollbar-color: auto)`.
 * 3. Scroller satu sumbu: `.tabbar-scroll` (`overflow-y: hidden`, scrollbar
 *    disembunyikan, fade tepi) - karena `overflow-x: auto` sendirian membuat
 *    `overflow-y` terhitung `auto`.
 * 4. Tidak ada `!important`, utilitas `.scroll-*` tersedia.
 * 5. `scroll.css` diimpor terakhir oleh `main.tsx`.
 *
 * Komentar dibuang lebih dulu (`css`) supaya penjelasan di header tidak ikut
 * terhitung sebagai aturan.
 */
const scrollCss = readFileSync(new URL("../scroll.css", import.meta.url), "utf8");
const mainTsx = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
const css = scrollCss.replace(/\/\*[\s\S]*?\*\//g, "");

const supportsIndex = css.indexOf("@supports not (scrollbar-color: auto)");
const webkitIndexes = [...css.matchAll(/::-webkit-scrollbar/g)].map((match) => match.index ?? -1);
const tabbarRule = /\.tabbar-scroll \{([^}]*)\}/.exec(css)?.[1] ?? "";

describe("scroll.css: satu mekanisme", () => {
  it("memasang default pada html, bukan pada setiap elemen", () => {
    expect(css).toMatch(/html \{[^}]*scrollbar-width: thin;/s);
    expect(css).toMatch(/html \{[^}]*scrollbar-color: var\(--scrollbar-thumb\)/s);
    // Regresi utama: aturan `*` mematikan kehendak komponen.
    expect(css).not.toContain(":where(*)");
    expect(css).not.toMatch(/(^|\n)\s*\*\s*\{/);
  });

  it("fallback WebKit hanya di dalam satu blok @supports", () => {
    expect(supportsIndex).toBeGreaterThan(-1);
    expect(webkitIndexes.length).toBeGreaterThan(0);
    // Setiap aturan WebKit berada setelah guard (artinya di dalamnya).
    for (const index of webkitIndexes) expect(index).toBeGreaterThan(supportsIndex);
    expect(css.split("@supports not (scrollbar-color: auto)").length - 1).toBe(1);
  });

  it("warna diturunkan dari variabel tema (semua tema ikut)", () => {
    expect(css).toContain("--scrollbar-thumb:");
    expect(css).toContain("var(--foreground)");
    expect(css).toContain("--scrollbar-thumb-hover:");
    expect(css).toContain("--scrollbar-track:");
  });

  it("tidak memakai !important (harus bisa ditimpa komponen)", () => {
    expect(css).not.toContain("!important");
  });
});

describe("scroll.css: scroller satu sumbu", () => {
  it("tab bar hanya menggulir horizontal dan menyembunyikan scrollbar", () => {
    expect(tabbarRule).toContain("overflow-x: auto;");
    expect(tabbarRule).toContain("overflow-y: hidden;");
    expect(tabbarRule).toContain("scrollbar-width: none;");
    expect(tabbarRule).toContain("overscroll-behavior-x: contain;");
  });

  it("menyediakan fade tepi sebagai penanda scroll (bukan scrollbar)", () => {
    for (const side of ["start", "end", "both"]) {
      expect(css).toContain(`.tabbar-scroll[data-scroll-fade="${side}"]`);
    }
    expect(css).toContain("mask-image:");
    expect(css).toContain("-webkit-mask-image:");
    expect(css).toContain("--scroll-fade-w:");
  });

  it("menyediakan kelas untuk menyembunyikan scrollbar tanpa mematikan scroll", () => {
    expect(css).toMatch(/\.scrollbar-none \{[^}]*scrollbar-width: none;/s);
    expect(css).toContain(".scrollbar-none::-webkit-scrollbar");
    expect(css).toContain(".tabbar-scroll::-webkit-scrollbar");
  });
});

describe("scroll.css: perilaku scroll", () => {
  it("mencegah scroll chaining pada utility overflow Tailwind", () => {
    expect(css).toContain("overscroll-behavior: contain");
    expect(css).toMatch(/:where\(\.overflow-y-auto/);
  });

  it("menyediakan utility untuk panel baru", () => {
    expect(css).toMatch(/\.scroll-y \{[^}]*min-height: 0;/s);
    expect(css).toMatch(/\.scroll-y \{[^}]*scrollbar-gutter: stable;/s);
    expect(css).toMatch(/\.scroll-x \{[^}]*overflow-x: auto;/s);
    expect(css).toMatch(/\.scroll-pane \{[^}]*overflow: auto;/s);
  });

  it("halaman tidak ikut menggulir (shell mengelola scroll sendiri)", () => {
    expect(css).toMatch(/body \{\s*overflow: hidden;/);
  });

  it("scrollbar native xterm disembunyikan (xterm punya slider sendiri)", () => {
    expect(css).toMatch(/\.terminal-host \.xterm-viewport \{[^}]*scrollbar-width: none;/s);
  });
});

describe("urutan import CSS", () => {
  it("scroll.css diimpor setelah index.css dan focus-layout.css", () => {
    const index = mainTsx.indexOf('import "@/index.css"');
    const focus = mainTsx.indexOf('import "@/focus-layout.css"');
    const scroll = mainTsx.indexOf('import "@/scroll.css"');
    expect(index).toBeGreaterThan(-1);
    expect(focus).toBeGreaterThan(index);
    expect(scroll).toBeGreaterThan(focus);
  });
});
