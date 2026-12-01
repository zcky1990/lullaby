import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard fitur **drag & drop urutan tab** dan **split view A/B**.
 *
 * Komponen tab dipisah per tanggung jawab:
 * - `TabsBar` → presentasi + interaksi (drag, keyboard, context menu),
 * - `web/src/lib/tab-order.ts` → logika murni + event bus `rnd:tab-order`,
 * - `useEditorTabs` → satu-satunya pemilik state tab (termasuk tab yang dipin),
 * - `TabWorkspace` → dua pane + grip resize.
 *
 * Test ini menjaga agar batas itu tidak luntur kembali ke satu komponen besar,
 * dan agar `TabWorkspace` tidak tersapu `focus-layout.css`.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const tabsBar = read("../components/TabsBar.tsx");
const tabWorkspace = read("../components/TabWorkspace.tsx");
const useEditorTabs = read("../hooks/useEditorTabs.ts");
const tabMenu = read("./tab-menu.ts");
const tabOrder = read("./tab-order.ts");
const appShell = read("../App.tsx");
const patchScript = read("../../../scripts/apply-tab-split.ts");
const denoJson = read("../../../deno.json");

describe("urutan tab: drag & drop", () => {
  it("TabsBar memakai HTML5 DnD native (tanpa dependency baru)", () => {
    expect(tabsBar).toContain("draggable");
    expect(tabsBar).toContain("onDragStart");
    expect(tabsBar).toContain("onDragOver");
    expect(tabsBar).toContain("onDrop");
    expect(tabsBar).toContain("onDragEnd");
    // Payload teks wajib: Firefox tidak memulai drag tanpa `setData`.
    expect(tabsBar).toContain('event.dataTransfer.setData("text/plain", id)');
  });

  it("posisi sisip mengikuti sisi pointer", () => {
    expect(tabsBar).toContain("dropEdgeAt(");
    expect(tabsBar).toContain("requestTabReorder(");
    // Indikator drop harus bisa dilihat (garis di sisi before/after).
    expect(tabsBar).toContain("pointer-events-none absolute inset-y-0 w-0.5");
  });

  it("keyboard Alt+←/→ dan context menu memakai bus tab-menu", () => {
    expect(tabsBar).toContain('requestTabMenuAction(event.key === "ArrowLeft" ? "move-left"');
    expect(tabsBar).toContain('requestTabMenuAction("move-left", tab.id)');
    expect(tabsBar).toContain('requestTabMenuAction("move-right", tab.id)');
    expect(tabMenu).toContain('"move-left"');
    expect(tabMenu).toContain('"move-right"');
  });

  it("logika urutan tetap murni dan bisa dites", () => {
    expect(tabOrder).toContain("export function moveTabItem");
    expect(tabOrder).toContain("export function moveTabByOffset");
    expect(tabOrder).toContain("export function dropInsertIndex");
    expect(tabOrder).toContain("export function dropEdgeAt");
    expect(tabOrder).toContain("subscribeTabReorders");
    // Tidak boleh menyentuh state React: modul ini murni + event bus.
    expect(tabOrder).not.toContain("useState");
  });

  it("useEditorTabs menjadi satu-satunya penerap urutan", () => {
    expect(useEditorTabs).toContain("subscribeTabReorders(");
    expect(useEditorTabs).toContain("moveTabItem(current, id, targetId, edge)");
    expect(useEditorTabs).toContain("moveTabByOffset(current, id, offset)");
    expect(useEditorTabs).toContain('else if (action === "move-left") moveTab(id, -1)');
    expect(useEditorTabs).toContain('else if (action === "move-right") moveTab(id, 1)');
  });

  it("ikon tab tidak diduplikasi di TabsBar", () => {
    expect(tabsBar).not.toContain("const ICONS");
    expect(tabsBar).toContain('from "@/lib/tab-shell"');
  });
});

describe("split view A/B", () => {
  it("TabsBar menawarkan pin/lepas pane kanan", () => {
    expect(tabsBar).toContain("splitId?: string | null");
    expect(tabsBar).toContain('requestTabMenuAction("split", tab.id)');
    expect(tabsBar).toContain('requestTabMenuAction("close-split")');
  });

  it("tab aktif atau yang sudah dipin tidak bisa dipin lagi", () => {
    // Dua pane tidak boleh merender tab yang sama (Monaco ganda).
    expect(tabsBar).toContain("const canPin = !pinned && !active && total > 1");
    expect(tabsBar).toContain("disabled={!canPin}");
  });

  it("status pin terlihat di strip tab", () => {
    expect(tabsBar).toContain('data-pinned={pinned ? "true" : undefined}');
    expect(tabsBar).toContain('aria-label={t("nav.tab.splitPane")}');
  });

  it("pin dikelola useEditorTabs, bukan komponen tab", () => {
    expect(useEditorTabs).toContain("const [splitTabId, setSplitTabId] = useState");
    expect(useEditorTabs).toContain("const splitTab = splitTabId === null");
    expect(useEditorTabs).toContain("openInSplit");
    expect(useEditorTabs).toContain("closeSplit");
    // Tab dipin yang ditutup otomatis melepas pin.
    expect(useEditorTabs).toContain("setSplitTabId((current) => (current === id ? null : current))");
    expect(useEditorTabs).toContain(
      "setSplitTabId((split) => (split && removed.has(split) ? null : split))",
    );
  });

  it("TabWorkspace meneruskan renderer shell ke dua pane", () => {
    expect(tabWorkspace).toContain("export function TabWorkspace(");
    expect(tabWorkspace).toContain("renderTab: (tab: EditorTab) => ReactNode");
    expect(tabWorkspace).toContain("renderTab(activeTab)");
    expect(tabWorkspace).toContain("renderTab(splitTab)");
    expect(tabWorkspace).toContain("tabContentClass(");
  });

  it("pane kanan punya grip resize yang bisa diakses", () => {
    expect(tabWorkspace).toContain('role="separator"');
    expect(tabWorkspace).toContain('aria-orientation="vertical"');
    expect(tabWorkspace).toContain("cursor-col-resize");
    expect(tabWorkspace).toContain("persistSplitWidth(latest)");
    expect(tabWorkspace).toContain('data-split-pane="true"');
    expect(tabWorkspace).toContain('aria-label={t("nav.tab.splitPane")}');
  });

  it("pembungkus split tidak tersapu focus-layout.css", () => {
    // `focus-layout.css` menyembunyikan `main > div.flex.items-stretch`.
    expect(tabWorkspace).not.toContain("items-stretch");
    expect(tabWorkspace).toContain('className="flex min-h-0 flex-1"');
    // Root rail/pane bukan nav/aside/footer (lihat chrome-rail.test.ts).
    expect(tabWorkspace).not.toContain("<aside");
  });
});

describe("wiring ke shell", () => {
  it("TabsBar tetap dirender App", () => {
    expect(appShell).toContain("<TabsBar");
  });

  it("patch App.tsx tersedia dan idempoten", () => {
    expect(denoJson).toContain('"ui:tab-split"');
    expect(patchScript).toContain("<TabWorkspace");
    expect(patchScript).toContain("splitId={splitTab?.id ?? null}");
    expect(patchScript).toContain('in Deno.args.includes("--write")');
    // Anchor ganda harus ditolak, bukan ditulis separuh.
    expect(patchScript).toContain("anchor harus cocok 1x");
  });

  it("bila patch sudah diterapkan, App memakai TabWorkspace", () => {
    if (!appShell.includes("<TabWorkspace")) return;
    expect(appShell).toContain("splitId={splitTab?.id ?? null}");
    expect(appShell).toContain("renderTab={renderTab}");
    expect(appShell).toContain("onCloseSplit={closeSplit}");
  });
});
