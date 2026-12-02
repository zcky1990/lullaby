import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard sisa chrome lama (rail vertikal).
 *
 * Rail vertikal 36 px sudah dihapus; chrome kini di dedicated `TitleBar`
 * (kontraknya dijaga `web/src/lib/title-bar.test.ts`). Berkas ini memastikan
 * sisa-sisanya tidak "hidup lagi" tanpa sadar:
 *
 * 1. tidak ada komponen yang memakai class `chrome-rail`,
 * 2. `RightRail.tsx` / `WindowToolbar.tsx` tetap alias tipis,
 * 3. blok CSS rail lama di `index.css` memang tidak terpakai,
 * 4. script patch `App.tsx` tetap tidak destruktif.
 */
const SRC = join(process.cwd(), "src");
const COMPONENTS_DIR = join(SRC, "components");
const indexCss = readFileSync(join(SRC, "index.css"), "utf8");
const chromeCss = readFileSync(join(SRC, "chrome.css"), "utf8");
const railScript = readFileSync(
  join(process.cwd(), "..", "scripts", "apply-right-rail.ts"),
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
    const rightRail = readFileSync(join(COMPONENTS_DIR, "RightRail.tsx"), "utf8");
    const windowToolbar = readFileSync(join(COMPONENTS_DIR, "WindowToolbar.tsx"), "utf8");
    expect(rightRail).toContain('export { TitleBar as RightRail } from "@/components/TitleBar";');
    expect(windowToolbar).toContain(
      'export { RightRail as WindowToolbar } from "@/components/RightRail";',
    );
    expect(rightRail).not.toContain("useLayoutMode");
    expect(windowToolbar).not.toContain("useLayoutMode");
  });

  it("blok CSS rail lama tetap ada tapi tidak dipakai elemen mana pun", () => {
    expect(indexCss).toContain("--chrome-rail-w: 36px");
    expect(indexCss).toContain(".chrome-rail {");
    expect(indexCss).toContain(".flex.h-full.flex-col > .chrome-rail {");
  });

  it("chrome.css tidak menghidupkan kembali class rail lama", () => {
    expect(chromeCss).not.toContain("--chrome-rail-w");
    expect(chromeCss).not.toMatch(/\.chrome-rail\s*\{/);
  });

  it("script patch App.tsx tetap aman (dry-run default, anchor unik)", () => {
    expect(railScript).toContain('Deno.args.includes("--write")');
    expect(railScript).toContain("anchor harus cocok 1x");
    expect(railScript).toContain("const SHELL_ROW");
  });
});
