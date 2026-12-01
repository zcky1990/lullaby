import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard title bar (LOCAL-C7E1A4).
 *
 * Riwayat chrome: top bar 52 px dihapus (LOCAL-53944F) dan tombol Chat/Focus
 * pindah ke rail vertikal 36 px (LOCAL-8A470B). Sekarang tombol itu ada di
 * **title bar** karena judulnya harus menampilkan nama project.
 *
 * Kontrak yang dijaga:
 * 1. Root `TitleBar` = `<div class="app-titlebar">` ber-`role="toolbar"`
 *    horizontal, bukan `nav`/`aside`/`footer` dan tanpa lebar activity bar
 *    (`focus-layout.css` menyembunyikan elemen-elemen itu; bar adalah satu-
 *    satunya jalan keluar focus mode).
 * 2. `useLayoutMode()` + listener `rnd:chat-open-request` tetap ter-mount di
 *    komponen ini (masuk focus mode harus auto-buka chat + fokus tab Ticket).
 * 3. Judul = nama project: `titleText()` / `documentTitle()` /
 *    `document.title` / binding desktop `syncWindowTitle()`.
 * 4. Tombol Chat & Focus kecil (28 px, ikon 16 px) dengan `aria-label` +
 *    `aria-pressed`.
 * 5. Posisi render di `App.tsx` tidak lagi penting: alias `RightRail` /
 *    `WindowToolbar` menunjuk ke `TitleBar`, dan CSS memakai `fixed` + padding
 *    kompensasi pada shell kolom.
 */
const titleBar = readFileSync(new URL("../components/TitleBar.tsx", import.meta.url), "utf8");
const rightRail = readFileSync(new URL("../components/RightRail.tsx", import.meta.url), "utf8");
const windowToolbar = readFileSync(
  new URL("../components/WindowToolbar.tsx", import.meta.url),
  "utf8",
);
const appShell = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const titleCss = readFileSync(new URL("../titlebar.css", import.meta.url), "utf8");
const focusCss = readFileSync(new URL("../focus-layout.css", import.meta.url), "utf8");
const mainTsx = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");

const barRoot = titleBar.match(/return \(\s*<div[^>]*className="([^"]*)"/);
const barClassName = barRoot?.[1] ?? "";

function cssBlock(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return titleCss.match(new RegExp(`^${escaped} \\{[\\s\\S]*?\\n\\}`, "m"))?.[0] ?? "";
}

describe("TitleBar: struktur", () => {
  it("root div ber-class app-titlebar, role toolbar horizontal", () => {
    expect(barRoot).not.toBeNull();
    expect(barClassName).toContain("app-titlebar");
    expect(titleBar).toContain('role="toolbar"');
    expect(titleBar).toContain('aria-orientation="horizontal"');
    expect(titleBar).toContain('aria-label={t("toolbar.titlebar.label")}');
  });

  it("bukan nav/aside/footer dan tanpa lebar activity bar", () => {
    expect(titleBar).not.toMatch(/<(nav|aside|footer)\b/);
    expect(titleBar).not.toContain("w-12");
  });

  it("hook layout + listener chat-open tetap milik title bar", () => {
    expect(titleBar).toContain("useLayoutMode()");
    expect(titleBar).toContain("window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler)");
    expect(titleBar).toContain("CHAT_OPEN_REQUEST_EVENT");
  });

  it("props kontrak shell tidak berubah", () => {
    expect(titleBar).toMatch(
      /export function TitleBar\(\{ chatOpen, onToggleChat, projectName, workspace \}/,
    );
  });
});

describe("TitleBar: judul = nama project", () => {
  it("memakai helper window-title, bukan string literal", () => {
    expect(titleBar).toContain("titleText(projectName)");
    expect(titleBar).toContain("documentTitle(projectName)");
    expect(titleBar).toContain("compactPath(workspace)");
  });

  it("menyinkronkan judul ke document.title + window native", () => {
    expect(titleBar).toContain("document.title = fullTitle");
    expect(titleBar).toContain("syncWindowTitle(fullTitle)");
    // Efek bergantung pada nilai judul, bukan hanya mount pertama.
    expect(titleBar).toMatch(/\}, \[fullTitle\]\);/);
  });

  it("judul dirender di bar dan punya tooltip lengkap", () => {
    expect(titleBar).toContain('className="app-titlebar__title" title={fullTitle}');
    expect(titleBar).toContain("{title}");
  });

  it("path workspace diringkas, tidak mendorong tombol keluar layar", () => {
    expect(titleBar).toContain('className="app-titlebar__path"');
    expect(titleBar).toContain("pathLabel ?");
  });
});

describe("TitleBar: tombol kecil Chat & Focus", () => {
  it("label + state aksesibel", () => {
    expect(titleBar).toContain(
      'aria-label={focusMode ? t("toolbar.focus.off") : t("toolbar.focus.on")}',
    );
    expect(titleBar).toContain("aria-pressed={focusMode}");
    expect(titleBar).toContain('aria-label={t("toolbar.chat")}');
    expect(titleBar).toContain("aria-pressed={chatOpen}");
  });

  it("ukuran ramping: 28 px dengan ikon 16 px", () => {
    expect(titleBar).toContain("size-7");
    expect(titleBar).toContain("[&_svg]:size-4");
    // Bukan lagi tombol 36 px top bar lama.
    expect(titleBar).not.toContain("size-9");
  });

  it("tombol chat menutup panel yang terbuka (ChatSidebar tanpa close internal)", () => {
    expect(titleBar).toContain("onClick={onToggleChat}");
    expect(titleBar).toContain('title={chatOpen ? t("toolbar.chat.close") : t("toolbar.chat")}');
  });

  it("tombol focus memakai LAYOUT_SHORTCUT di tooltip", () => {
    expect(titleBar).toContain("LAYOUT_SHORTCUT");
    expect(titleBar).toContain("setLayoutMode(focusMode ? \"standard\" : \"focus\")");
  });
});

describe("TitleBar: alias & shell", () => {
  it("RightRail hanya alias, tidak menduplikasi implementasi", () => {
    expect(rightRail).toContain('export { TitleBar as RightRail } from "@/components/TitleBar";');
    expect(rightRail).not.toContain('role="toolbar"');
    expect(rightRail).not.toContain("useLayoutMode");
  });

  it("WindowToolbar tetap alias satu arah ke RightRail", () => {
    expect(windowToolbar).toContain(
      'export { RightRail as WindowToolbar } from "@/components/RightRail";',
    );
    expect(windowToolbar).not.toContain('role="toolbar"');
  });

  it("App merender tepat satu chrome (RightRail atau WindowToolbar)", () => {
    const entries = appShell.match(/<(RightRail|WindowToolbar)\b/g) ?? [];
    expect(entries).toHaveLength(1);
    expect(appShell).toContain("chatOpen={chatOpen}");
    expect(appShell).toContain("onToggleChat={() => setChatOpen((open) => !open)}");
    expect(appShell).toContain("projectName={detail?.project.name}");
    expect(appShell).toContain("workspace={detail?.project.workspace_path}");
  });

  it("titlebar.css diimpor setelah index.css + focus-layout.css", () => {
    const index = mainTsx.indexOf('import "@/index.css";');
    const focus = mainTsx.indexOf('import "@/focus-layout.css";');
    const title = mainTsx.indexOf('import "@/titlebar.css";');
    expect(index).toBeGreaterThan(-1);
    expect(focus).toBeGreaterThan(index);
    expect(title).toBeGreaterThan(focus);
  });
});

describe("title bar: CSS", () => {
  it("bar fixed 36 px dengan drag region dan tombol no-drag", () => {
    const base = cssBlock(".app-titlebar");
    expect(base).toContain("position: fixed");
    expect(base).toContain("inset: 0 0 auto 0");
    expect(base).toContain("height: var(--titlebar-h, 36px)");
    expect(base).toContain("-webkit-app-region: drag");
    expect(titleCss).toContain("--titlebar-h: 36px");
    expect(titleCss).toMatch(/\.app-titlebar button[\s\S]*?-webkit-app-region: no-drag;/);
  });

  it("ruang 36 px dikompensasi pada shell kolom (berlaku untuk dua bentuk App.tsx)", () => {
    expect(titleCss).toMatch(
      /\.flex\.h-full\.flex-col:has\(\.app-titlebar\) \{\s*padding-top: var\(--titlebar-h, 36px\);/,
    );
  });

  it("inset traffic light macOS pindah ke bar, inset lama di activity bar dinetralkan", () => {
    expect(titleCss).toContain('html[data-platform="macos"] .app-titlebar');
    expect(titleCss).toContain("padding-left: 78px");
    expect(titleCss).toMatch(/html\[data-platform="macos"\] nav\[class\*="w-12"\] \{\s*padding-top: 0;/);
  });

  it("bar tetap tampil di focus mode", () => {
    expect(focusCss).toMatch(/html\[data-layout="focus"\] \.app-titlebar \{\s*display: flex;/);
    expect(focusCss).toContain("TitleBar.tsx");
  });
});
