import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guard sisa chrome lama (LOCAL-8A470B) setelah rail kanan diganti title bar
 * (LOCAL-C7E1A4).
 *
 * Rail vertikal 36 px sudah tidak ada: tombol Chat/Focus sekarang di
 * `web/src/components/TitleBar.tsx` (kontrak lengkapnya dijaga
 * `web/src/lib/title-bar.test.ts`). Berkas ini menjaga agar sisa-sisanya tidak
 * "hidup lagi" tanpa sadar:
 *
 * 1. tidak ada komponen yang masih memakai class `chrome-rail`;
 * 2. `RightRail.tsx` / `WindowToolbar.tsx` tetap alias tipis (bukan
 *    implementasi kedua);
 * 3. blok CSS lama di `index.css` memang tidak terpakai dan punya penanda;
 * 4. script patch `App.tsx` (`scripts/apply-right-rail.ts`) tetap tidak
 *    destruktif: dry-run default + wajib cocok 1x.
 */
const COMPONENTS_DIR = fileURLToPath(new URL("../components/", import.meta.url));
const indexCss = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const titleCss = readFileSync(new URL("../titlebar.css", import.meta.url), "utf8");
const railScript = readFileSync(
  new URL("../../../scripts/apply-right-rail.ts", import.meta.url),
  "utf8",
);

function componentSources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      componentSources(path, out);
      continue;
    }
    if (name.endsWith(".tsx")) out.push(path);
  }
  return out;
}

/**
 * Pemakaian class, bukan penyebutan di komentar. Cek per baris supaya komentar
 * JSDoc yang menceritakan sejarah rail tidak dianggap pelanggaran.
 */
function usesRailClass(source: string): boolean {
  return source.split("\n").some((line) => {
    const text = line.trim();
    if (text.startsWith("*") || text.startsWith("//") || text.startsWith("/*")) return false;
    return text.includes("chrome-rail");
  });
}

describe("chrome lama: tidak ada sisa pemakaian", () => {
  it("tidak ada komponen yang masih memakai class chrome-rail", () => {
    const offenders = componentSources(COMPONENTS_DIR)
      .filter((path) => usesRailClass(readFileSync(path, "utf8")))
      .map((path) => path.slice(COMPONENTS_DIR.length));
    expect(offenders).toEqual([]);
  });

  it("alias tetap tipis dan berujung di TitleBar", () => {
    const rightRail = readFileSync(new URL("../components/RightRail.tsx", import.meta.url), "utf8");
    const windowToolbar = readFileSync(
      new URL("../components/WindowToolbar.tsx", import.meta.url),
      "utf8",
    );
    expect(rightRail).toContain('export { TitleBar as RightRail } from "@/components/TitleBar";');
    expect(windowToolbar).toContain(
      'export { RightRail as WindowToolbar } from "@/components/RightRail";',
    );
    expect(rightRail).not.toContain("useLayoutMode");
    expect(windowToolbar).not.toContain("useLayoutMode");
  });

  it("blok CSS rail lama tetap ada tapi tidak dipakai elemen mana pun", () => {
    // Blok ini sengaja dibiarkan agar `index.css` (13,9 KB berisi semua tema)
    // tidak perlu ditulis ulang utuh lewat tool chat.
    expect(indexCss).toContain("--chrome-rail-w: 36px");
    expect(indexCss).toContain(".chrome-rail {");
    // Rule transisi lama hanya cocok bila elemen `.chrome-rail` ada; tidak ada.
    expect(indexCss).toContain(".flex.h-full.flex-col > .chrome-rail {");
  });

  it("titlebar.css menetralkan dua aturan lama yang masih bisa mengganggu", () => {
    // 1) inset macOS yang dulu dipasang di activity bar,
    expect(titleCss).toMatch(
      /html\[data-platform="macos"\] nav\[class\*="w-12"\] \{\s*padding-top: 0;/,
    );
    // 2) padding kompensasi diganti selector title bar (bukan `.chrome-rail`).
    expect(titleCss).toContain(".flex.h-full.flex-col:has(.app-titlebar)");
  });

  it("script patch App.tsx tetap aman (dry-run default, anchor unik)", () => {
    expect(railScript).toContain('Deno.args.includes("--write")');
    expect(railScript).toContain("anchor harus cocok 1x");
    expect(railScript).toContain("const SHELL_ROW");
  });
});
