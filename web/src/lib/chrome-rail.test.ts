import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard rail kanan: LOCAL-53944F (top navbar dihapus → rail 36 px) dan
 * LOCAL-8A470B (rail jadi **flex sibling**, bukan `position: fixed`).
 *
 * Kontrak yang dijaga:
 * 1. `RightRail.tsx` adalah root `<div>` ber-`role="toolbar"` (bukan
 *    `nav`/`aside`/`footer` tanpa `w-12` — `focus-layout.css` menyembunyikan
 *    elemen itu, dan rail adalah satu-satunya jalan keluar focus mode).
 * 2. Rail memakai lebar `w-9` + `shrink-0` di dalam baris flex shell; tidak ada
 *    `position: fixed` / `z-index` / `padding-right` kompensasi.
 * 3. `useLayoutMode()` + listener `rnd:chat-open-request` tetap ter-mount
 *    bersama rail (masuk focus mode harus auto-buka chat + fokus tab Ticket).
 * 4. Tombol Chat/Focus punya `aria-label` + `aria-pressed`, plus tombol tutup
 *    chat (ChatSidebar tidak punya tombol close internal).
 * 5. `App.tsx` merender **tepat satu** rail. Selama patch ber-anchor
 *    (`deno task ui:right-rail --write`) belum dijalankan, `App.tsx` masih
 *    memakai alias `WindowToolbar` di posisi lama; CSS punya blok transisi
 *    (`index.css` → "TRANSISI LOCAL-8A470B") yang hanya cocok pada bentuk itu.
 */
const rail = readFileSync(new URL("../components/RightRail.tsx", import.meta.url), "utf8");
const toolbar = readFileSync(new URL("../components/WindowToolbar.tsx", import.meta.url), "utf8");
const indexCss = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const focusCss = readFileSync(new URL("../focus-layout.css", import.meta.url), "utf8");
const appShell = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const railScript = readFileSync(
  new URL("../../../scripts/apply-right-rail.ts", import.meta.url),
  "utf8",
);

/** Root JSX rail (`return (` pertama) + className-nya. */
const railRoot = rail.match(/return \(\s*<div[^>]*className="([^"]*)"/);
const railClassName = railRoot?.[1] ?? "";

describe("rail kanan: komponen RightRail", () => {
  it("root rail adalah div ber-role toolbar (bukan nav/aside/footer)", () => {
    expect(railRoot).not.toBeNull();
    expect(rail).toContain('role="toolbar"');
    expect(rail).toContain('aria-orientation="vertical"');
    expect(rail).toContain('aria-label={t("toolbar.rail.label")}');
    // Guard terhadap focus-layout.css: nav lebar 12 / aside / footer disembunyikan.
    expect(rail).not.toMatch(/<(nav|aside|footer)\b/);
    expect(rail).not.toContain("w-12");
  });

  it("rail adalah flex sibling: w-9 shrink-0, tanpa fixed/z-index", () => {
    expect(railClassName).toContain("chrome-rail");
    expect(railClassName).toContain("w-9");
    expect(railClassName).toContain("shrink-0");
    expect(railClassName).not.toContain("fixed");
  });

  it("hook layout + listener chat-open tetap dimiliki rail", () => {
    expect(rail).toContain("useLayoutMode()");
    expect(rail).toContain("CHAT_OPEN_REQUEST_EVENT");
    expect(rail).toContain("window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler)");
  });

  it("props kontrak shell: chatOpen, onToggleChat, projectName, workspace", () => {
    expect(rail).toMatch(
      /export function RightRail\(\{ chatOpen, onToggleChat, projectName, workspace \}/,
    );
  });

  it("tombol Chat & Focus punya aria-label + aria-pressed, plus tombol tutup chat", () => {
    expect(rail).toContain(
      'aria-label={focusMode ? t("toolbar.focus.off") : t("toolbar.focus.on")}',
    );
    expect(rail).toContain("aria-pressed={focusMode}");
    expect(rail).toContain('aria-label={t("toolbar.chat")}');
    expect(rail).toContain("aria-pressed={chatOpen}");
    // Tombol X hanya saat chat terbuka — ChatSidebar tidak punya close internal.
    expect(rail).toContain('aria-label={t("toolbar.chat.close")}');
    expect(rail).toContain("chatOpen ? (");
    expect(rail).toContain("<X ");
    // Target klik 28 px, ikon 16 px.
    expect(rail).toContain("size-7");
    expect(rail).toContain("[&_svg]:size-4");
  });
});

describe("rail kanan: shell & CSS", () => {
  it("WindowToolbar tinggal alias, tidak menduplikasi rail", () => {
    expect(toolbar).toContain(
      'export { RightRail as WindowToolbar } from "@/components/RightRail";',
    );
    expect(toolbar).not.toContain('role="toolbar"');
    expect(toolbar).not.toContain("useLayoutMode");
  });

  it("App merender tepat satu rail (RightRail atau alias WindowToolbar)", () => {
    const entries = appShell.match(/<(RightRail|WindowToolbar)\b/g) ?? [];
    expect(entries).toHaveLength(1);

    const [entry] = entries;
    expect(entry === "<RightRail" || entry === "<WindowToolbar").toBe(true);
    expect(appShell).toContain(
      entry === "<RightRail"
        ? 'import { RightRail } from "@/components/RightRail";'
        : 'import { WindowToolbar } from "@/components/WindowToolbar";',
    );
  });

  it("pemanggilan rail tetap membawa props shell (chatOpen/toggle/nama/workspace)", () => {
    expect(appShell).toContain("chatOpen={chatOpen}");
    expect(appShell).toContain("onToggleChat={() => setChatOpen((open) => !open)}");
    expect(appShell).toContain("projectName={detail?.project.name}");
    expect(appShell).toContain("workspace={detail?.project.workspace_path}");
  });

  it("posisi rail: elemen terakhir baris flex (atau posisi lama sebelum patch)", () => {
    // Bentuk final (LOCAL-8A470B): rail setelah <ChatSidebar /> di baris flex.
    const insideRow = /hidden=\{!chatOpen\}\s*\/>\s*<(RightRail|WindowToolbar)\b/.test(appShell);
    // Bentuk transisi: rail masih anak langsung shell kolom (top bar lama).
    const atOldSpot =
      /<div className="flex h-full flex-col">\s*<(RightRail|WindowToolbar)\b/.test(appShell);
    expect(insideRow || atOldSpot).toBe(true);
  });

  it("index.css: rail ikut flow, drag region tetap, tanpa padding #root", () => {
    const base = indexCss.match(/^\.chrome-rail \{[\s\S]*?\n\}/m)?.[0] ?? "";
    expect(base).toContain("flex-direction: column");
    expect(base).not.toContain("position: fixed");
    expect(base).not.toContain("z-index");
    // Rail memakan ruangnya sendiri di baris flex → tidak ada kompensasi #root.
    expect(indexCss).not.toMatch(/^#root \{[\s\S]*?padding-right/m);
    expect(indexCss).toContain("--chrome-rail-w: 36px");
    expect(indexCss).toMatch(/\.chrome-rail__drag \{[\s\S]*?flex: 1;/);
    expect(indexCss).toMatch(/\.chrome-rail button[\s\S]*?-webkit-app-region: no-drag;/);
    // Rule top bar beserta inset macOS-nya sudah tidak ada (komentar historis boleh).
    expect(indexCss).not.toMatch(/^\.window-toolbar\b/m);
    expect(indexCss).not.toMatch(/^\s*padding-left: 78px;/m);
    expect(indexCss).toContain('html[data-platform="macos"] nav[class*="w-12"]');
  });

  it("blok transisi CSS hanya menyentuh bentuk lama (anak langsung shell kolom)", () => {
    // Bila kedua selector ini berubah, cek ulang chrome-rail.test.ts + App shell.
    expect(indexCss).toContain(".flex.h-full.flex-col > .chrome-rail {");
    expect(indexCss).toContain(".flex.h-full.flex-col:has(> .chrome-rail) {");
  });

  it("rail tetap tampil di focus mode", () => {
    expect(focusCss).toContain('html[data-layout="focus"] .chrome-rail');
    expect(focusCss).toMatch(/html\[data-layout="focus"\] \.chrome-rail \{\s*display: flex;/);
    expect(focusCss).toContain("RightRail.tsx");
  });

  it("script patch App.tsx ber-anchor, default dry-run, wajib match 1x", () => {
    expect(railScript).toContain("const SHELL_ROW");
    expect(railScript).toContain('Deno.args.includes("--write")');
    expect(railScript).toContain("anchor harus cocok 1x");
    expect(railScript).toContain("occurrences(next, step.find)");
  });
});
