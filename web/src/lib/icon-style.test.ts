import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard gaya ikon (LOCAL-ICONSTYLE).
 *
 * Riwayat: ukuran + ketebalan ikon sudah lama ada, tetapi keduanya hanya menulis
 * `stroke-width` langsung dengan spesifisitas sama (`html[data-icon-*] svg.lucide`
 * = 0,2,2). Menambah dimensi ketiga (gaya) dengan cara yang sama akan membuat
 * salah satu preferensi diam-diam diabaikan, tergantung urutan impor CSS.
 *
 * Kontrak sekarang:
 * 1. Weight menulis `--icon-stroke-base`, gaya menulis
 *    `--icon-style-stroke-extra`, dan satu aturan menggabungkannya via `calc()`.
 * 2. Cakupan hanya `svg.lucide` (logo/Mermaid/Monaco tidak ikut).
 * 3. Filter (`drop-shadow`) hanya untuk gaya yang butuh: toon, neon.
 * 4. Daftar gaya konsisten di 4 tempat: `icons.css`, `ThemeProvider`,
 *    `GlobalSettingsView`, dan schema backend + tipe klien.
 * 5. `icons.css` diimpor setelah `index.css` supaya menang tanpa `!important`.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const rawCss = read("../icons.css");
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
const mainTsx = read("../main.tsx");
const themeProvider = read("../components/ThemeProvider.tsx");
const globalSettings = read("../components/GlobalSettingsView.tsx");
const apiSource = read("../api.ts");
const schemaSource = read("../../../src/config/schema.ts");

const ICON_STYLE_IDS = ["outline", "rounded", "toon", "pixel", "neon"];

function quotedList(source: string): string[] {
  return [...source.matchAll(/"([a-z]+)"/g)].map((match) => match[1]);
}

const cssIds = [...css.matchAll(/html\[data-icon-style="([a-z]+)"\]/g)].map((match) => match[1]);
const uiIds = [...globalSettings.matchAll(/id: "([a-z]+)", labelKey: "icons\.style\./g)].map(
  (match) => match[1],
);
const schemaEnum = /iconStyle: z\.enum\(\[([^\]]*)\]\)/.exec(schemaSource)?.[1] ?? "";
const apiUnion = /iconStyle\?: ([^;]+);/.exec(apiSource)?.[1] ?? "";
const themeEnum = /readString\(\s*ICON_STYLE_KEY,\s*\[([^\]]*)\]/s.exec(themeProvider)?.[1] ?? "";

const styleBlock = (id: string) =>
  new RegExp(`html\\[data-icon-style="${id}"\\] \\{([^}]*)\\}`).exec(css)?.[1] ?? "";

describe("icons.css: satu aturan gabungan", () => {
  it("mendefinisikan kelima gaya dengan urutan yang sama seperti UI", () => {
    expect(cssIds).toEqual(ICON_STYLE_IDS);
    expect(uiIds).toEqual(ICON_STYLE_IDS);
  });

  it("menggabungkan weight + extra gaya lewat calc(), bukan dua aturan stroke-width", () => {
    expect(css).toMatch(/html\[data-icon-style\] svg\.lucide \{/);
    expect(css).toContain(
      "stroke-width: calc(var(--icon-stroke-base) + var(--icon-style-stroke-extra));",
    );
    expect(css).toContain("stroke-linecap: var(--icon-style-cap);");
    expect(css).toContain("stroke-linejoin: var(--icon-style-join);");
    expect(css).toContain("filter: var(--icon-style-filter);");
    expect(css).toContain("shape-rendering: var(--icon-style-render);");
  });

  it("weight memetakan ke variabel (bukan stroke-width langsung)", () => {
    expect(css).toMatch(/html\[data-icon-weight="light"\] \{\s*--icon-stroke-base: 1\.5;/);
    expect(css).toMatch(/html\[data-icon-weight="regular"\] \{\s*--icon-stroke-base: 2;/);
    expect(css).toMatch(/html\[data-icon-weight="bold"\] \{\s*--icon-stroke-base: 2\.5;/);
    expect(css).not.toMatch(/html\[data-icon-weight="[a-z]+"\] svg\.lucide/);
  });

  it("hanya menyasar svg.lucide dan tanpa !important", () => {
    expect(css).not.toMatch(/(^|\n)\s*svg\s*\{/);
    expect(css).not.toContain("!important");
  });
});

describe("icons.css: karakter tiap gaya", () => {
  it("outline adalah default tanpa efek", () => {
    expect(styleBlock("outline")).toContain("--icon-style-stroke-extra: 0");
    expect(styleBlock("outline")).toContain("--icon-style-filter: none");
  });

  it("rounded lebih tipis dari default", () => {
    expect(styleBlock("rounded")).toContain("--icon-style-stroke-extra: -0.35");
    expect(styleBlock("rounded")).toContain("--icon-style-filter: none");
  });

  it("toon = garis tebal + halo/bayangan stiker", () => {
    expect(styleBlock("toon")).toContain("--icon-style-stroke-extra: 0.9");
    expect(styleBlock("toon")).toContain("drop-shadow(");
    expect(styleBlock("toon")).toContain("currentColor");
  });

  it("pixel = ujung kotak + tepi tajam", () => {
    expect(styleBlock("pixel")).toContain("--icon-style-cap: butt");
    expect(styleBlock("pixel")).toContain("--icon-style-join: miter");
    expect(styleBlock("pixel")).toContain("crispEdges");
  });

  it("neon = glow dua lapis", () => {
    expect(styleBlock("neon")).toContain("drop-shadow(0 0 1.5px currentColor)");
    expect(styleBlock("neon")).toContain("drop-shadow(0 0 4px currentColor)");
  });
});

describe("urutan import CSS", () => {
  it("icons.css diimpor setelah index.css", () => {
    const index = mainTsx.indexOf('import "@/index.css"');
    const icons = mainTsx.indexOf('import "@/icons.css"');
    expect(index).toBeGreaterThan(-1);
    expect(icons).toBeGreaterThan(index);
  });
});

describe("ThemeProvider: preferensi gaya ikon", () => {
  it("menyimpan ke localStorage dan ui_preferences", () => {
    expect(themeProvider).toContain('const ICON_STYLE_KEY = "rnd.iconStyle:v1";');
    expect(themeProvider).toContain("export type IconStyle =");
    expect(themeProvider).toMatch(/document\.documentElement\.dataset\.iconStyle = iconStyle;/);
    expect(themeProvider).toMatch(
      /if \(preferences\.iconStyle\) setIconStyle\(preferences\.iconStyle\);/,
    );
  });

  it("mengirim iconStyle saat menyimpan preferensi", () => {
    const payload = /saveUiPreferences\(\{([\s\S]*?)\}\)/s.exec(themeProvider)?.[1] ?? "";
    expect(payload).toContain("iconStyle,");
    expect(themeProvider).toMatch(/iconWeight,\s*iconStyle,\s*\]\);/);
  });

  it("daftar gaya yang dibaca dari localStorage sama dengan CSS", () => {
    expect(quotedList(themeEnum)).toEqual(ICON_STYLE_IDS);
    expect(themeProvider).toMatch(/readString\(\s*ICON_STYLE_KEY,[\s\S]*?"outline",\s*\)/);
  });
});

describe("Global Settings: kontrol gaya ikon", () => {
  it("menampilkan Select gaya + hint + pratinjau", () => {
    expect(globalSettings).toContain('t("icons.style")');
    expect(globalSettings).toContain('t("icons.styleHint")');
    expect(globalSettings).toContain('t("icons.preview")');
    expect(globalSettings).toContain("ICON_PREVIEW");
    expect(globalSettings).toMatch(/setIconStyle\(value as IconStyle\)/);
  });
});

describe("schema backend + tipe klien", () => {
  it("menerima daftar gaya yang sama", () => {
    expect(quotedList(schemaEnum)).toEqual(ICON_STYLE_IDS);
    expect(quotedList(apiUnion)).toEqual(ICON_STYLE_IDS);
  });
});
