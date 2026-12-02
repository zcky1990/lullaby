import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard CSS chrome jendela: dedicated title bar + tab-strip drag.
 */
const read = (rel: string) =>
  readFileSync(join(process.cwd(), "src", rel), "utf8");

const chromeCss = read("chrome.css");
const focusCss = read("focus-layout.css");
const retiredCss = read("titlebar.css");
const mainTsx = read("main.tsx");
const titleBar = read("components/TitleBar.tsx");

describe("chrome.css", () => {
  it("tinggi title bar 36 px; strip tab tetap 35 px", () => {
    expect(chromeCss).toContain("--titlebar-h: 36px");
    expect(chromeCss).toContain("--tabbar-h: 35px");
    expect(chromeCss).toContain("height: var(--titlebar-h, 36px)");
  });

  it("area drag memakai pointer event dari React, bukan app-region", () => {
    expect(chromeCss).toContain("[data-titlebar-drag]");
    expect(chromeCss).toContain("[data-tabbar-drag]");
    expect(chromeCss).not.toContain("-webkit-app-region: drag");
    expect(chromeCss).toContain("user-select: none");
  });

  it("judul project di tengah dan dipotong elipsis", () => {
    expect(chromeCss).toContain(
      "grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)",
    );
    expect(chromeCss).toContain(".app-titlebar__center");
    expect(chromeCss).toMatch(
      /\.app-titlebar__title \{[\s\S]*text-overflow: ellipsis;/,
    );
    expect(chromeCss).toMatch(
      /\.app-titlebar__title \{[\s\S]*text-align: center;/,
    );
  });

  it("inset traffic light dimiliki title bar pada overlay", () => {
    expect(chromeCss).toContain("--titlebar-native-inset");
    expect(chromeCss).toContain('html[data-titlebar="overlay"] .app-titlebar');
    expect(chromeCss).toContain("padding-left: var(--titlebar-native-inset)");
  });

  it("activity bar tidak lagi menerima inset traffic light", () => {
    expect(chromeCss).toContain(
      'html[data-platform="macos"][data-frameless="1"] nav[class*="w-12"]',
    );
    expect(chromeCss).toContain(
      'html[data-platform="macos"][data-titlebar="overlay"] nav[class*="w-12"]',
    );
  });

  it("gaya title bar dipasang dari kapabilitas runtime di TitleBar", () => {
    expect(titleBar).toContain("root.dataset.frameless");
    expect(titleBar).toContain("root.dataset.titlebar");
    expect(titleBar).toContain("readWindowCapabilities()");
    expect(titleBar).toContain("caps.frameless");
    expect(titleBar).toContain("caps.titlebar");
  });
});

describe("focus mode & berkas pensiun", () => {
  it("title bar tetap tampil di focus mode", () => {
    expect(focusCss).toMatch(
      /html\[data-layout="focus"\] \.app-titlebar \{\s*display: grid;/,
    );
  });

  it("titlebar.css tidak lagi diimpor dan tidak punya rule aktif", () => {
    expect(mainTsx).not.toContain('import "@/titlebar.css";');
    expect(mainTsx).toContain('import "@/chrome.css";');
    expect(retiredCss).not.toMatch(/^\s*[.\[#a-z].*\{/m);
  });
});
