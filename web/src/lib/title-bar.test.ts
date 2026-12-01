import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard chrome jendela (LOCAL-C7E1A4 rev. 2): **tab bar = title bar kustom**.
 *
 * Riwayat chrome: top bar 52 px (LOCAL-53944F) -> rail vertikal kanan 36 px
 * (LOCAL-8A470B) -> title bar 36 px terpisah (LOCAL-C7E1A4) -> sekarang tombol
 * pindah ke ujung kanan strip tab, tanpa baris tambahan.
 *
 * Kontrak yang dijaga test ini:
 * 1. `TitleBar` = **host tanpa DOM** (`return null`): tidak ada bar 36 px, tidak
 *    ada padding kompensasi. Ia tetap wajib memegang `useLayoutMode()`, listener
 *    `rnd:chat-open-request`, sinkronisasi judul, dan jembatan perintah chrome.
 * 2. `TabBarChrome` (nama project, Chat, Focus, minimize/close) dirender sebagai
 *    slot `trailing` strip tab di `TabWorkspace` / `TabsBar`.
 * 3. `chrome.css` memuat style chrome + area drag; `titlebar.css` sudah pensiun.
 * 4. Chrome tetap terlihat di focus mode (satu-satunya jalan keluar).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const titleBar = read("../components/TitleBar.tsx");
const tabBarChrome = read("../components/TabBarChrome.tsx");
const rightRail = read("../components/RightRail.tsx");
const windowToolbar = read("../components/WindowToolbar.tsx");
const tabStrip = read("../components/TabStrip.tsx");
const tabWorkspace = read("../components/TabWorkspace.tsx");
const tabsBar = read("../components/TabsBar.tsx");
const appShell = read("../App.tsx");
const chromeCss = read("../chrome.css");
const retiredCss = read("../titlebar.css");
const focusCss = read("../focus-layout.css");
const mainTsx = read("../main.tsx");

describe("TitleBar: host chrome tanpa DOM", () => {
  it("tidak menggambar bar sendiri", () => {
    expect(titleBar).not.toContain("app-titlebar");
    expect(titleBar).not.toContain("size-7");
    expect(titleBar).not.toMatch(/<(nav|aside|footer|div|span)\b/);
    expect(titleBar).toContain("return null;");
  });

  it("tetap memegang hook layout + listener chat-open", () => {
    expect(titleBar).toContain("useLayoutMode()");
    expect(titleBar).toContain("window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler)");
    expect(titleBar).toContain("CHAT_OPEN_REQUEST_EVENT");
  });

  it("menjembatani perintah tombol chrome ke state shell", () => {
    expect(titleBar).toContain("publishChromeState(");
    expect(titleBar).toContain("subscribeChromeCommand(");
    expect(titleBar).toContain('command.type === "toggle-chat"');
    expect(titleBar).toContain('command.type === "toggle-layout"');
    expect(titleBar).toContain('setLayoutMode(focusModeRef.current ? "standard" : "focus")');
    // Ref dipakai supaya listener tidak perlu dipasang ulang tiap render.
    expect(titleBar).toContain("chatOpenRef.current = chatOpen");
    expect(titleBar).toContain("toggleChatRef.current = onToggleChat");
  });

  it("judul = nama project, disinkronkan ke document.title + window native", () => {
    expect(titleBar).toContain("titleText(projectName)");
    expect(titleBar).toContain("documentTitle(projectName)");
    expect(titleBar).toContain("document.title = fullTitle");
    expect(titleBar).toContain("syncWindowTitle(fullTitle)");
    expect(titleBar).toMatch(/\}, \[fullTitle\]\);/);
  });

  it("props kontrak shell tidak berubah", () => {
    expect(titleBar).toMatch(
      /export function TitleBar\(\{ chatOpen, onToggleChat, projectName, workspace \}/,
    );
  });
});

describe("TabBarChrome: tombol di ujung kanan tab bar", () => {
  it("menempel di tab bar dan punya label aksesibel", () => {
    expect(tabBarChrome).toContain("data-tabbar-chrome");
    expect(tabBarChrome).toContain('aria-label={t("toolbar.titlebar.label")}');
    expect(tabBarChrome).toContain("data-chrome-title");
    expect(tabBarChrome).toContain("tabbar-chrome__title");
  });

  it("menampilkan nama project dari bus chrome", () => {
    expect(tabBarChrome).toContain("useChromeState()");
    expect(tabBarChrome).toContain("{state.title}");
    expect(tabBarChrome).toContain("compactPath(state.workspacePath)");
  });

  it("tombol Chat & Focus lebih kecil dari iterasi sebelumnya", () => {
    expect(tabBarChrome).toContain("size-6");
    expect(tabBarChrome).toContain("[&_svg]:size-3.5");
    expect(tabBarChrome).not.toContain("size-7");
    expect(tabBarChrome).not.toContain("size-9");
  });

  it("mengirim perintah ke host, bukan mengubah state sendiri", () => {
    expect(tabBarChrome).toContain('requestChromeCommand({ type: "toggle-chat" })');
    expect(tabBarChrome).toContain('requestChromeCommand({ type: "toggle-layout" })');
    expect(tabBarChrome).toContain("aria-pressed={state.chatOpen}");
    expect(tabBarChrome).toContain("aria-pressed={state.focusMode}");
    expect(tabBarChrome).toContain("LAYOUT_SHORTCUT");
  });

  it("kontrol jendela hanya dirender bila runtime mendukung", () => {
    expect(tabBarChrome).toContain("readWindowCapabilities()");
    expect(tabBarChrome).toContain("caps.minimize ?");
    expect(tabBarChrome).toContain("caps.close ?");
    expect(tabBarChrome).toContain('data-window-control="minimize"');
    expect(tabBarChrome).toContain('data-window-control="close"');
    expect(tabBarChrome).toContain('runWindowAction("minimize")');
    expect(tabBarChrome).toContain('runWindowAction("close")');
  });
});

describe("chrome: ditempel di strip tab", () => {
  it("TabStrip punya area drag window (tanpa -webkit-app-region)", () => {
    expect(tabStrip).toContain("data-tabbar-drag");
    expect(tabStrip).toContain("startWindowDrag(event.screenX, event.screenY)");
    expect(tabStrip).toContain("moveWindowDrag(moveEvent.screenX, moveEvent.screenY)");
    expect(tabStrip).toContain("endWindowDrag()");
    expect(tabStrip).toContain("hasWindowDrag()");
    expect(tabStrip).toContain('runWindowAction("maximize")');
  });

  it("slot trailing berada di luar tablist (ARIA + area drag)", () => {
    expect(tabStrip).toContain("data-tabbar-chrome-slot");
    expect(tabStrip).toContain('role="tablist"');
    const slot = tabStrip.indexOf("data-tabbar-chrome-slot");
    const tablist = tabStrip.indexOf('role="tablist"');
    expect(slot).toBeGreaterThan(tablist);
  });

  it("TabWorkspace menaruh chrome di strip paling kanan saja", () => {
    expect(tabWorkspace).toContain("<TabBarChrome />");
    expect(tabWorkspace).toContain("trailing={splitOpen ? undefined : chrome}");
    expect(tabWorkspace).toContain("{chrome}");
  });

  it("TabsBar (shell lama) juga merender chrome, termasuk saat belum ada tab", () => {
    expect(tabsBar).toContain("<TabBarChrome />");
    expect(tabsBar).toContain("tabs.length === 0");
  });

  it("App tetap merender tepat satu host chrome", () => {
    const entries = appShell.match(/<(RightRail|WindowToolbar)\b/g) ?? [];
    expect(entries).toHaveLength(1);
    expect(appShell).toContain("chatOpen={chatOpen}");
    expect(appShell).toContain("onToggleChat={() => setChatOpen((open) => !open)}");
    expect(appShell).toContain("projectName={detail?.project.name}");
    expect(appShell).toContain("workspace={detail?.project.workspace_path}");
  });

  it("alias tetap tipis dan berujung di TitleBar", () => {
    expect(rightRail).toContain('export { TitleBar as RightRail } from "@/components/TitleBar";');
    expect(windowToolbar).toContain(
      'export { RightRail as WindowToolbar } from "@/components/RightRail";',
    );
    expect(rightRail).not.toContain("useLayoutMode");
  });
});

describe("chrome: CSS & impor", () => {
  it("chrome.css menyediakan tinggi strip, style tombol, dan area drag", () => {
    expect(chromeCss).toContain("--tabbar-h: 35px");
    expect(chromeCss).toMatch(/\.tabbar-chrome \{/);
    expect(chromeCss).toContain(".tabbar-chrome__title");
    expect(chromeCss).toContain("[data-tabbar-drag]");
    expect(chromeCss).toContain("[data-tabbar-chrome]");
  });

  it("titlebar.css sudah pensiun (tanpa rule aktif)", () => {
    expect(retiredCss).toContain("TIDAK DIPAKAI");
    expect(retiredCss).not.toMatch(/position:\s*fixed/);
    expect(retiredCss).not.toMatch(/\.app-titlebar\s*\{/);
    expect(retiredCss).not.toContain("padding-top:");
  });

  it("main.tsx mengimpor chrome.css, bukan titlebar.css", () => {
    expect(mainTsx).not.toContain('import "@/titlebar.css";');
    const index = mainTsx.indexOf('import "@/index.css";');
    const focus = mainTsx.indexOf('import "@/focus-layout.css";');
    const chrome = mainTsx.indexOf('import "@/chrome.css";');
    const scroll = mainTsx.indexOf('import "@/scroll.css";');
    expect(index).toBeGreaterThan(-1);
    expect(focus).toBeGreaterThan(index);
    expect(chrome).toBeGreaterThan(focus);
    expect(scroll).toBeGreaterThan(chrome);
  });

  it("chrome tetap tampil di focus mode", () => {
    expect(focusCss).toMatch(/html\[data-layout="focus"\] \.tabbar-chrome \{\s*display: flex;/);
    expect(focusCss).not.toContain(".app-titlebar");
  });
});
