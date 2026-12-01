import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard CSS chrome jendela (LOCAL-C7E1A4 rev. 2).
 *
 * Fokus berkas ini: hal-hal yang **hanya** bisa dibuktikan dari CSS, karena
 * `TabBarChrome`/`TabStrip` tidak dirender di unit test (tidak ada jsdom layout).
 *
 * 1. Tinggi strip = 35 px (sama dengan tinggi tab item), jadi chrome tidak
 *    menambah baris.
 * 2. Area drag tidak memakai `-webkit-app-region` (tidak terdokumentasi untuk
 *    webview Deno) - drag dikerjakan lewat binding.
 * 3. Inset traffic light macOS dicabut **hanya** pada window frameless.
 */
const chromeCss = readFileSync(new URL("../chrome.css", import.meta.url), "utf8");
const focusCss = readFileSync(new URL("../focus-layout.css", import.meta.url), "utf8");
const retiredCss = readFileSync(new URL("../titlebar.css", import.meta.url), "utf8");
const mainTsx = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
const tabBarChrome = readFileSync(
  new URL("../components/TabBarChrome.tsx", import.meta.url),
  "utf8",
);

describe("chrome.css", () => {
  it("tinggi chrome mengikuti tinggi strip tab (35 px)", () => {
    expect(chromeCss).toContain("--tabbar-h: 35px");
    expect(chromeCss).toContain("height: var(--tabbar-h, 35px)");
  });

  it("area drag memakai pointer event dari React, bukan app-region", () => {
    expect(chromeCss).toContain("[data-tabbar-drag]");
    expect(chromeCss).not.toContain("-webkit-app-region: drag");
    // Tombol/teks chrome tidak boleh ikut ter-select saat drag.
    expect(chromeCss).toContain("user-select: none");
  });

  it("inset traffic light macOS hanya dicabut pada window frameless", () => {
    expect(chromeCss).toContain('html[data-platform="macos"][data-frameless="1"]');
    expect(chromeCss).toMatch(
      /html\[data-platform="macos"\]\[data-frameless="1"\] nav\[class\*="w-12"\] \{\s*padding-top: 0;/,
    );
    // Window ber-frame (LULLABY_FRAMED_WINDOW=1) tetap memakai inset index.css.
    expect(chromeCss).not.toMatch(/^html\[data-platform="macos"\] nav\[class\*="w-12"\]/m);
  });

  it("atribut data-frameless dipasang dari kapabilitas runtime", () => {
    expect(tabBarChrome).toContain("root.dataset.frameless");
    expect(tabBarChrome).toContain("readWindowCapabilities()");
    expect(tabBarChrome).toContain("caps.frameless");
  });
});

describe("focus mode & berkas pensiun", () => {
  it("chrome tetap tampil di focus mode", () => {
    expect(focusCss).toMatch(/html\[data-layout="focus"\] \.tabbar-chrome \{\s*display: flex;/);
  });

  it("titlebar.css tidak lagi diimpor dan tidak punya rule aktif", () => {
    expect(mainTsx).not.toContain('import "@/titlebar.css";');
    expect(mainTsx).toContain('import "@/chrome.css";');
    expect(retiredCss).not.toMatch(/^\s*[.\[#a-z].*\{/m);
  });
});
