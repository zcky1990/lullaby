import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard fitur **drag & drop urutan tab** dan **split view ala VS Code**
 * (dua editor group, strip per pane).
 *
 * Pembagian tanggung jawab yang dijaga test ini:
 * - `TabStrip` → presentasi + interaksi satu pane (drag, keyboard, context menu),
 * - `tab-order.ts` → logika murni urutan + bus `rnd:tab-order`,
 * - `tab-groups.ts` → model grup (pure) + bus `rnd:tab-group` untuk pindah pane,
 * - `useEditorTabs` → satu-satunya pemilik state (`tabs` + `groups`),
 * - `TabWorkspace` → dua pane + grip resize + shortcut pane,
 * - `TabsBar` → adapter tipis untuk shell yang belum dipatch.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const tabStrip = read("../components/TabStrip.tsx");
const tabsBar = read("../components/TabsBar.tsx");
const tabWorkspace = read("../components/TabWorkspace.tsx");
const useEditorTabs = read("../hooks/useEditorTabs.ts");
const tabMenu = read("./tab-menu.ts");
const tabOrder = read("./tab-order.ts");
const tabGroups = read("./tab-groups.ts");
const appShell = read("../App.tsx");
const patchScript = read("../../../scripts/apply-tab-split.ts");
const denoJson = read("../../../deno.json");

describe("urutan tab: drag & drop", () => {
  it("TabStrip memakai HTML5 DnD native (tanpa dependency baru)", () => {
    expect(tabStrip).toContain("draggable");
    for (const handler of ["onDragStart", "onDragOver", "onDrop", "onDragEnd"]) {
      expect(tabStrip, handler).toContain(handler);
    }
    // Payload teks wajib: Firefox tidak memulai drag tanpa `setData`.
    expect(tabStrip).toContain('event.dataTransfer.setData("text/plain", id)');
  });

  it("posisi sisip mengikuti sisi pointer", () => {
    expect(tabStrip).toContain("dropEdgeAt(");
    expect(tabStrip).toContain("requestTabReorder(");
    // Indikator drop harus bisa dilihat (garis di sisi before/after).
    expect(tabStrip).toContain("pointer-events-none absolute inset-y-0 w-0.5");
  });

  it("keyboard Alt+←/→ dan context menu memakai bus tab-menu", () => {
    expect(tabStrip).toContain('requestTabMenuAction(event.key === "ArrowLeft" ? "move-left"');
    expect(tabStrip).toContain('requestTabMenuAction("move-left", tab.id)');
    expect(tabStrip).toContain('requestTabMenuAction("move-right", tab.id)');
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
    expect(useEditorTabs).toContain("moveTabInGroups(");
    expect(useEditorTabs).toContain('else if (action === "move-left") moveTab(id, -1)');
    expect(useEditorTabs).toContain('else if (action === "move-right") moveTab(id, 1)');
  });

  it("ikon tab tidak diduplikasi di strip", () => {
    expect(tabStrip).not.toContain("const ICONS");
    expect(tabStrip).toContain('from "@/lib/tab-shell"');
    // `TabsBar` sudah jadi adapter: tidak lagi menyimpan ikon sendiri.
    expect(tabsBar).not.toContain("lucide-react");
  });
});

describe("split view: dua editor group", () => {
  it("state tab dan grup disimpan dalam satu useState (atomik)", () => {
    expect(useEditorTabs).toContain("useState<TabState>");
    expect(useEditorTabs).toContain("groups: createEditorGroups()");
    expect(useEditorTabs).toContain("syncTabs(current.groups, ids, current.groups.focused)");
    expect(useEditorTabs).toContain("activeIdOf(groups, groups.focused)");
  });

  it("model grup murni: bisa dites tanpa React", () => {
    expect(tabGroups).not.toContain("useState");
    expect(tabGroups).not.toContain("useEffect");
    for (
      const fn of [
        "export function moveTab",
        "export function removeTab",
        "export function addTab",
        "export function syncTabs",
        "export function groupOf",
        "export function isSplitOpen",
        "export function tabsOfGroup",
      ]
    ) {
      expect(tabGroups).toContain(fn);
    }
  });

  it("pindah pane memakai bus sendiri (bukan menumpang urutan tab)", () => {
    expect(tabGroups).toContain("subscribeTabGroupMoves");
    expect(tabGroups).toContain('"rnd:tab-group"');
    expect(tabStrip).toContain("requestTabGroupMove({ id: dragged, toGroup: groupId");
    expect(useEditorTabs).toContain("subscribeTabGroupMoves(");
  });

  it("TabWorkspace merender strip + konten untuk tiap pane", () => {
    expect(tabWorkspace).toContain("export function TabWorkspace(");
    expect(tabWorkspace).toContain("workspace: TabWorkspaceModel");
    expect(tabWorkspace).toContain("<TabStrip");
    expect(tabWorkspace).toContain("tabsOfGroup(tabs, groups.primary.ids)");
    expect(tabWorkspace).toContain("tabsOfGroup(tabs, groups.secondary.ids)");
    expect(tabWorkspace).toContain("tabContentClass(");
    expect(tabWorkspace).toContain("data-split-pane");
  });

  it("perilaku seperti VS Code: split toggle, fokus pane, reset lebar", () => {
    // `Cmd/Ctrl+\` → split/toggle pane.
    expect(tabWorkspace).toContain('event.key === "\\\\"');
    expect(tabWorkspace).toContain('event.key === "1"');
    expect(tabWorkspace).toContain('event.key === "2"');
    expect(tabWorkspace).toContain("split();");
    expect(tabWorkspace).toContain("focusGroup(SECONDARY)");
    // Double-click grip = lebar setengah area (VS Code).
    expect(tabWorkspace).toContain("onDoubleClick={resetWidth}");
    expect(tabWorkspace).toContain("resetSplitWidth(");
    expect(tabWorkspace).toContain("persistSplitWidth(latest)");
    // Lebar menyesuaikan saat area mengecil (chat dibuka / window resize).
    expect(tabWorkspace).toContain("ResizeObserver");
  });

  it("pane kanan bisa digabung kembali tanpa menutup tab", () => {
    expect(tabWorkspace).toContain("mergeSplit");
    expect(useEditorTabs).toContain("const mergeSplit = useCallback");
    expect(useEditorTabs).toContain("moveTabInGroups(nextGroups, id, PRIMARY)");
  });

  it("grip resize bisa diakses", () => {
    expect(tabWorkspace).toContain('role="separator"');
    expect(tabWorkspace).toContain('aria-orientation="vertical"');
    expect(tabWorkspace).toContain("cursor-col-resize");
    expect(tabWorkspace).toContain("aria-valuenow={width}");
    expect(tabWorkspace).toContain("tabIndex={0}");
  });

  it("pembungkus split tidak tersapu focus-layout.css", () => {
    // `focus-layout.css` menyembunyikan `main > div.flex.items-stretch`.
    expect(tabWorkspace).not.toContain("items-stretch");
    expect(tabWorkspace).toContain('className="flex min-h-0 flex-1"');
    // Root pane bukan nav/aside/footer (lihat chrome-rail.test.ts).
    expect(tabWorkspace).not.toContain("<aside");
  });
});

describe("wiring ke shell", () => {
  it("TabsBar tinggal adapter tipis di atas TabStrip", () => {
    expect(tabsBar).toContain("export function TabsBar(");
    expect(tabsBar).toContain("<TabStrip");
    // Tipe tetap diekspor dari sini supaya import lama valid.
    expect(tabsBar).toContain('export type { EditorTab, TabKind } from "@/lib/tab-types"');
  });

  it("patch App.tsx tersedia dan idempoten", () => {
    expect(denoJson).toContain('"ui:tab-split"');
    expect(patchScript).toContain("<TabWorkspace");
    expect(patchScript).toContain("workspace={tabWorkspace}");
    expect(patchScript).toContain('Deno.args.includes("--write")');
    // Anchor ganda harus ditolak, bukan ditulis separuh.
    expect(patchScript).toContain("anchor harus cocok 1x");
  });

  it("bila patch sudah diterapkan, App memakai TabWorkspace", () => {
    if (!appShell.includes("<TabWorkspace")) return;
    expect(appShell).toContain("workspace={tabWorkspace}");
    expect(appShell).toContain("renderTab={renderTab}");
    expect(appShell).not.toContain("<TabsBar");
  });
});
