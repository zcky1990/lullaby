import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard CSS scroll (`web/src/scroll.css`).
 *
 * Bug yang dijaga: gaya scrollbar "kadang-kadang tidak terapply".
 *
 * Penyebab utamanya mencampur dua mekanisme. Di Chromium ≥ 121 dan Firefox,
 * begitu `scrollbar-color`/`scrollbar-width` diset pada elemen, Chromium
 * mengabaikan prefiks WebKit untuk elemen itu. Aturan yang ditulis
 * per-komponen juga tidak menjangkau panel/pane baru (dokumen, split pane,
 * dialog), sehingga hasilnya tidak konsisten antar mesin dan antar panel.
 *
 * Kontrak:
 * 1. Satu mekanisme (`scrollbar-width` + `scrollbar-color`) dengan selektor
 *    `:where(*)` (spesifisitas 0, mudah ditimpa komponen).
 * 2. Aturan WebKit hanya sebagai fallback di dalam
 *    `@supports not (scrollbar-color: auto)`.
 * 3. `scroll.css` diimpor **terakhir** oleh `main.tsx`.
 * 4. Scroll chaining dicegah & gutter disediakan untuk panel baru.
 *
 * Komentar dibuang lebih dulu (`css`) supaya penjelasan di header tidak ikut
 * terhitung sebagai aturan.
 */
const scrollCss = readFileSync(new URL("../scroll.css", import.meta.url), "utf8");
const mainTsx = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
const css = scrollCss.replace(/\/\*[\s\S]*?\*\//g, "");

const webkitIndex = css.indexOf("::-webkit-scrollbar");
const supportsIndex = css.indexOf("@supports not (scrollbar-color: auto)");

describe("scroll.css: satu mekanisme", () => {
  it("memakai properti standar pada selektor spesifisitas 0", () => {
    expect(css).toContain("scrollbar-width: thin");
    expect(css).toContain("scrollbar-color: var(--scrollbar-thumb)");
    expect(css).toMatch(/:where\(\*\) \{\s*scrollbar-width: thin;/);
  });

  it("fallback WebKit hanya di dalam @supports", () => {
    expect(webkitIndex).toBeGreaterThan(-1);
    expect(supportsIndex).toBeGreaterThan(-1);
    // Blok WebKit harus muncul setelah guard @supports (berada di dalamnya).
    expect(webkitIndex).toBeGreaterThan(supportsIndex);
    // Hanya satu blok @supports: tidak boleh ada aturan WebKit di luar guard.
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
