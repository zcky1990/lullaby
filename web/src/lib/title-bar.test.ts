import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard chrome jendela: dedicated Cursor-style title bar above the shell.
 *
 * Kontrak:
 * 1. `TitleBar` renders `.app-titlebar` with title, sidebar/chat/focus/settings,
 *    drag region, and frameless window controls.
 * 2. Tab strips are tabs + drag only (no `TabBarChrome` trailing chrome).
 * 3. `chrome.css` styles the title bar; `titlebar.css` stays retired.
 * 4. Title bar stays visible in focus mode.
 * 5. Drag + klik ganda maximize ditangani satu hook (`useTitlebarDrag`) dari
 *    `pointerdown`, **bukan** `onDoubleClick` - lihat `window-gesture.ts`.
 */
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const titleBar = read("../components/TitleBar.tsx");
const titlebarDrag = read("../hooks/useTitlebarDrag.ts");
const gesture = read("../lib/window-gesture.ts");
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

describe("TitleBar: dedicated Cursor-style bar", () => {
  it("menggambar bar app-titlebar", () => {
    expect(titleBar).toContain("data-app-titlebar");
    expect(titleBar).toContain("app-titlebar");
    expect(titleBar).toContain("app-titlebar__title");
    expect(titleBar).not.toContain("return null;");
  });

  it("tetap memegang hook layout + listener chat-open", () => {
    expect(titleBar).toContain("useLayoutMode()");
    expect(titleBar).toContain(
      "window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler)",
    );
    expect(titleBar).toContain("CHAT_OPEN_REQUEST_EVENT");
  });

  it("menjembatani perintah chrome ke state shell", () => {
    expect(titleBar).toContain("publishChromeState(");
    expect(titleBar).toContain("subscribeChromeCommand(");
    expect(titleBar).toContain('command.type === "toggle-chat"');
    expect(titleBar).toContain('command.type === "toggle-layout"');
    expect(titleBar).toContain('command.type === "toggle-sidebar"');
    expect(titleBar).toContain('command.type === "open-settings"');
    expect(titleBar).toContain(
      'setLayoutMode(focusModeRef.current ? "standard" : "focus")',
    );
    expect(titleBar).toContain("chatOpenRef.current = chatOpen");
    expect(titleBar).toContain("toggleChatRef.current = onToggleChat");
  });

  it("judul = nama project / Lullaby, disinkronkan ke document.title + window native", () => {
    expect(titleBar).toContain("titleText(projectName)");
    expect(titleBar).toContain("documentTitle(projectName)");
    expect(titleBar).toContain("document.title = fullTitle");
    expect(titleBar).toContain("syncWindowTitle(fullTitle)");
    expect(titleBar).toMatch(/\}, \[fullTitle\]\);/);
  });

  it("layout: sidebar kiri, judul tengah, focus/chat/settings kanan", () => {
    expect(titleBar).toContain("PanelLeft");
    expect(titleBar).toContain("<ChatSessionsMenu");
    expect(titleBar).toContain("Settings");
    expect(titleBar).toContain("data-titlebar-drag");
    expect(titleBar).toContain("data-chrome-title");
    expect(titleBar).toContain("app-titlebar__center");
    expect(titleBar).toContain("onToggleSidebar");
    expect(titleBar).toContain("onOpenSettings");
    expect(titleBar).toContain("asideCollapsed");
    const left = titleBar.indexOf("app-titlebar__left");
    const center = titleBar.indexOf("app-titlebar__center");
    const right = titleBar.indexOf("app-titlebar__right");
    const title = titleBar.indexOf("data-chrome-title");
    const focus = titleBar.indexOf("toolbar.focus.on");
    const chat = titleBar.indexOf("<ChatSessionsMenu");
    const settings = titleBar.indexOf('t("toolbar.settings")');
    expect(left).toBeGreaterThan(-1);
    expect(center).toBeGreaterThan(left);
    expect(right).toBeGreaterThan(center);
    expect(title).toBeGreaterThan(center);
    expect(title).toBeLessThan(right);
    expect(focus).toBeGreaterThan(right);
    expect(chat).toBeGreaterThan(focus);
    expect(settings).toBeGreaterThan(chat);
  });

  it("kontrol jendela hanya dirender bila runtime mendukung", () => {
    expect(titleBar).toContain("readWindowCapabilities()");
    expect(titleBar).toContain("caps.minimize");
    expect(titleBar).toContain("caps.close");
    expect(titleBar).toContain('data-window-control="minimize"');
    expect(titleBar).toContain('data-window-control="close"');
    expect(titleBar).toContain('runWindowAction("minimize")');
    expect(titleBar).toContain('fetch("/quit"');
    expect(titleBar).toContain("root.dataset.titlebar = caps.titlebar;");
  });

  it("props kontrak shell mencakup sidebar + settings", () => {
    expect(titleBar).toMatch(
      /export function TitleBar\(\{[\s\S]*chatOpen,[\s\S]*onToggleChat,[\s\S]*projectName,[\s\S]*workspace,[\s\S]*asideCollapsed,[\s\S]*onToggleSidebar,[\s\S]*onOpenSettings/,
    );
  });
});

describe("drag + klik ganda maximize", () => {
  it("satu implementasi gestur dipakai title bar dan strip tab", () => {
    expect(titleBar).toContain('from "@/hooks/useTitlebarDrag"');
    expect(tabStrip).toContain('from "@/hooks/useTitlebarDrag"');
    expect(titleBar).toContain("useTitlebarDrag()");
    expect(titleBar).toContain("onPointerDown={onPointerDown}");
    expect(tabStrip).toContain("onPointerDown={onDragAreaPointerDown}");
  });

  it("maximize tidak lagi bergantung pada event dblclick", () => {
    // `preventDefault()` pada pointerdown + window yang bergeser membuat
    // `dblclick` tidak andal di webview Deno (LOCAL-C7E1A4 rev. 3).
    expect(titleBar).not.toContain("onDoubleClick");
    expect(tabStrip).not.toMatch(
      /onDoubleClick=\{\(\) => \{\s*void toggleMaximizeWindow/,
    );
    expect(titlebarDrag).toContain("isDoublePress(previous, press)");
    expect(titlebarDrag).toContain("toggleMaximizeWindow()");
    expect(titlebarDrag).toContain("event.screenX");
    expect(titlebarDrag).toContain("isInteractiveTarget(event.target)");
  });

  it("drag memakai ambang gerak supaya klik tunggal tidak menggeser window", () => {
    expect(titlebarDrag).toContain("crossesDragThreshold(");
    expect(titlebarDrag).toContain("startWindowDrag(press.x, press.y)");
    expect(titlebarDrag).toContain("moveWindowDrag(point.x, point.y)");
    expect(titlebarDrag).toContain("endWindowDrag()");
    expect(titlebarDrag).toContain("hasWindowDrag()");
    expect(gesture).toContain("DOUBLE_PRESS_MS");
    expect(gesture).toContain("DOUBLE_PRESS_PX");
    expect(gesture).toContain("DRAG_START_PX");
    expect(gesture).toContain("NO_DRAG_SELECTOR");
  });
});

describe("tab strip: tanpa TabBarChrome", () => {
  it("TabBarChrome sudah pensiun", () => {
    expect(tabBarChrome).toContain("Retired");
    expect(tabBarChrome).not.toContain("export function TabBarChrome");
  });

  it("TabStrip tetap punya area drag window", () => {
    expect(tabStrip).toContain("data-tabbar-drag");
    expect(tabStrip).toContain("onPointerDown={onDragAreaPointerDown}");
  });

  it("TabWorkspace tidak menempel TabBarChrome", () => {
    expect(tabWorkspace).not.toContain("TabBarChrome");
    expect(tabWorkspace).not.toContain("<TabBarChrome");
  });

  it("TabsBar tidak menempel TabBarChrome", () => {
    expect(tabsBar).not.toContain("TabBarChrome");
  });

  it("App merender tepat satu host chrome di atas shell", () => {
    const entries = appShell.match(/<(RightRail|WindowToolbar|TitleBar)\b/g) ??
      [];
    expect(entries).toHaveLength(1);
    expect(appShell).toContain("chatOpen={chatOpen}");
    expect(appShell).toContain(
      "onToggleChat={() => setChatOpen((open) => !open)}",
    );
    expect(appShell).toContain("projectName={detail?.project.name}");
    expect(appShell).toContain("workspace={detail?.project.workspace_path}");
    expect(appShell).toContain("asideCollapsed={asideCollapsed}");
    expect(appShell).toContain('onOpenSettings={() => onMenuChange("global")}');
    const titleIdx = appShell.indexOf("<RightRail");
    const activityIdx = appShell.indexOf("<ActivityBar");
    expect(titleIdx).toBeGreaterThan(-1);
    expect(activityIdx).toBeGreaterThan(titleIdx);
  });

  it("alias tetap tipis dan berujung di TitleBar", () => {
    expect(rightRail).toContain(
      'export { TitleBar as RightRail } from "@/components/TitleBar";',
    );
    expect(windowToolbar).toContain(
      'export { RightRail as WindowToolbar } from "@/components/RightRail";',
    );
    expect(rightRail).not.toContain("useLayoutMode");
  });
});

describe("chrome: CSS & impor", () => {
  it("chrome.css menyediakan tinggi title bar, style, dan area drag", () => {
    expect(chromeCss).toContain("--titlebar-h: 36px");
    expect(chromeCss).toContain("--tabbar-h: 35px");
    expect(chromeCss).toMatch(/\.app-titlebar \{/);
    expect(chromeCss).toContain(".app-titlebar__title");
    expect(chromeCss).toContain("[data-titlebar-drag]");
    expect(chromeCss).toContain("[data-tabbar-drag]");
    expect(chromeCss).toContain("--titlebar-native-inset");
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

  it("title bar tetap tampil di focus mode", () => {
    expect(focusCss).toMatch(
      /html\[data-layout="focus"\] \.app-titlebar \{\s*display: grid;/,
    );
    expect(focusCss).not.toContain(".tabbar-chrome");
  });
});
