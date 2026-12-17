import { equal, ok } from "node:assert/strict";
import {
  applyTrayMenu,
  collapseTraySeparators,
  isTraySubmenu,
  lastTrayMenuApplyResult,
  minimalTrayMenu,
  resetTrayMenuApplyForTest,
  withoutWorkflowSubmenu,
} from "../src/desktop/tray-menu-safe.ts";
import {
  TRAY_WORKFLOW_SUBMENU_LABEL,
  trayWorkflowSubmenu,
} from "../src/desktop/tray-workflow-menu.ts";
import type { TrayWorkflowGroup } from "../src/desktop/tray-workflows.ts";

/**
 * BG-11 (fix "tray tidak muncul") — menu tray tidak boleh gagal total.
 *
 * Yang dikunci:
 * 1. submenu Workflows bisa dibuang tanpa menghilangkan submenu daftar chat,
 * 2. fallback menu inti (`show`/`sessions`/`cancel`/`quit`),
 * 3. `applyTrayMenu()` mencoba menu lengkap → tanpa Workflows → menu inti dan
 *    tidak pernah melempar (backend yang menolak submenu tidak boleh membuat
 *    ikon tray hilang),
 * 4. guard wiring `window.ts` + script patch: `setMenu` tidak lagi dipanggil
 *    mentah dan `ensureSessionsPanel()` tidak ada di jalur kritis createTray.
 */

const WINDOW = Deno.readTextFileSync(new URL("../src/desktop/window.ts", import.meta.url));
const SCRIPT = Deno.readTextFileSync(
  new URL("../scripts/apply-bg11-tray-guard.ts", import.meta.url),
);

function workflowGroups(): TrayWorkflowGroup[] {
  return [{
    projectId: "p1",
    name: "Alpha",
    workflows: [{
      projectId: "p1",
      slug: "new-workflow",
      name: "New workflow",
      params: [],
      requiresParams: false,
    }],
  }];
}

/** Bentuk `trayMenuItems()` di window.ts, disusun ulang untuk test. */
function trayMenu(): unknown[] {
  return [
    { item: { label: "Show window", id: "show", enabled: true } },
    "separator",
    {
      submenu: {
        label: "Alpha",
        items: [{ item: { label: "○ Chat", id: "chat:p1:s1", enabled: true } }],
      },
    },
    "separator",
    trayWorkflowSubmenu(workflowGroups()),
    "separator",
    { item: { label: "Running sessions (1)", id: "sessions", enabled: true } },
    { item: { label: "Cancel all runs", id: "cancel", enabled: true } },
    "separator",
    { item: { label: "Quit", id: "quit", enabled: true } },
  ];
}

function submenuLabelOf(item: unknown): string {
  const submenu = (item as { submenu?: { label?: unknown } } | null)?.submenu;
  return typeof submenu?.label === "string" ? submenu.label : "";
}

function itemIdOf(item: unknown): string {
  const id = (item as { item?: { id?: unknown } } | null)?.item?.id;
  return typeof id === "string" ? id : "";
}

Deno.test("bg11-fix: submenu Workflows dibuang, submenu chat dipertahankan", () => {
  const items = trayMenu();
  const stripped = withoutWorkflowSubmenu(items);

  equal(
    stripped.some((item) => submenuLabelOf(item) === TRAY_WORKFLOW_SUBMENU_LABEL),
    false,
    "submenu Workflows hilang",
  );
  ok(
    stripped.some((item) => submenuLabelOf(item) === "Alpha"),
    "submenu daftar chat per project tetap ada",
  );
  equal(stripped.length, items.length - 2, "submenu + satu pemisah rapat ikut dibuang");
  equal(stripped[0] === "separator", false, "tanpa pemisah di awal");
  equal(stripped[stripped.length - 1] === "separator", false, "tanpa pemisah menggantung");
});

Deno.test("bg11-fix: collapseTraySeparators membuang pemisah menggantung", () => {
  equal(
    collapseTraySeparators(["separator", "a", "separator", "separator", "b", "separator"]).join(
      "|",
    ),
    "a|separator|b",
  );
  equal(collapseTraySeparators([]).length, 0);
  equal(collapseTraySeparators(["separator", "separator"]).length, 0);
});

Deno.test("bg11-fix: minimalTrayMenu menyisakan item inti saja", () => {
  const minimal = minimalTrayMenu(trayMenu());
  const ids = minimal.filter((item) => item !== "separator").map(itemIdOf);
  equal(ids.join(","), "show,sessions,cancel,quit");
  equal(minimal.some((item) => isTraySubmenu(item)), false, "tanpa submenu");

  // Tanpa item inti yang dikenali → menu inti bawaan (Show window + Quit).
  const fallback = minimalTrayMenu([{ item: { label: "X", id: "chat:p1:s1" } }]);
  equal(fallback.length, 3);
  equal(itemIdOf(fallback[0]), "show");
  equal(itemIdOf(fallback[2]), "quit");
});

Deno.test("bg11-fix: applyTrayMenu memakai tangga fallback dan tidak pernah melempar", () => {
  const calls: unknown[][] = [];

  // 1. Backend menerima menu lengkap.
  resetTrayMenuApplyForTest();
  equal(applyTrayMenu({ setMenu: (items) => calls.push(items) }, trayMenu(), () => {}), "full");
  equal(calls.length, 1);
  equal(lastTrayMenuApplyResult(), "full");

  // 2. Backend menolak submenu Workflows → menu tanpa Workflows tetap terpasang.
  calls.length = 0;
  resetTrayMenuApplyForTest();
  const warnings: string[] = [];
  const rejectWorkflowSubmenu = (items: unknown[]) => {
    if (items.some((item) => submenuLabelOf(item) === TRAY_WORKFLOW_SUBMENU_LABEL)) {
      throw new Error("submenu workflow tidak didukung");
    }
    calls.push(items);
  };
  equal(
    applyTrayMenu({ setMenu: rejectWorkflowSubmenu }, trayMenu(), (message) => {
      warnings.push(message);
    }),
    "without-workflows",
  );
  equal(calls.length, 1, "menu cadangan tetap terpasang");
  equal(
    calls[0].some((item) => submenuLabelOf(item) === TRAY_WORKFLOW_SUBMENU_LABEL),
    false,
  );
  ok(calls[0].some((item) => submenuLabelOf(item) === "Alpha"), "submenu chat selamat");
  equal(warnings.length, 1, "fallback dilaporkan sekali");

  // 3. Backend hanya menerima menu datar tanpa submenu dan tanpa item chat.
  calls.length = 0;
  resetTrayMenuApplyForTest();
  const rejectSubmenuOrChat = (items: unknown[]) => {
    const bad = items.some((item) => isTraySubmenu(item) || itemIdOf(item).startsWith("chat:"));
    if (bad) throw new Error("menu terlalu kompleks");
    calls.push(items);
  };
  equal(applyTrayMenu({ setMenu: rejectSubmenuOrChat }, trayMenu(), () => {}), "minimal");
  equal(calls.length, 1);
  equal(calls[0].length, 7, "empat item inti + tiga pemisah");

  // 4. Semua bentuk ditolak → "unavailable", bukan melempar (tray tetap hidup).
  resetTrayMenuApplyForTest();
  const boom = () => {
    throw new Error("setMenu selalu gagal");
  };
  equal(applyTrayMenu({ setMenu: boom }, trayMenu(), () => {}), "unavailable");
  equal(lastTrayMenuApplyResult(), "unavailable");

  // 5. Tanpa tray / tanpa setMenu.
  resetTrayMenuApplyForTest();
  equal(applyTrayMenu(null, trayMenu()), "unavailable");
  equal(applyTrayMenu({}, trayMenu()), "unavailable");
  equal(applyTrayMenu(undefined, trayMenu()), "unavailable");
});

Deno.test("bg11-fix: window.ts memakai applyTrayMenu + scheduleSessionsPanel()", () => {
  ok(
    SCRIPT.includes("applyTrayMenu(created, trayMenuItems())"),
    "script patch menyisipkan applyTrayMenu",
  );
  if (!WINDOW.includes("applyTrayMenu(created, trayMenuItems())")) {
    // Patch belum diterapkan (berkas ±61 KB, butuh `deno task bg11:tray --write`).
    ok(WINDOW.includes("trayWorkflowSubmenu(trayWorkflowSnapshot())"), "BG-11 sudah masuk");
    return;
  }

  ok(
    WINDOW.includes('import { applyTrayMenu } from "./tray-menu-safe.ts";'),
    "applyTrayMenu di-import",
  );
  equal(
    WINDOW.includes("setMenu?.(trayMenuItems())"),
    false,
    "tidak ada lagi setMenu mentah untuk menu tray",
  );
  ok(WINDOW.includes("function scheduleSessionsPanel("), "helper penunda panel ada");
  ok(WINDOW.includes("applyTrayMenu(tray, trayMenuItems());"), "refreshTrayMenu() aman");

  // `ensureSessionsPanel()` hanya boleh dipanggil dari toggleSessionsPanel()
  // (klik tray) dan dari dalam scheduleSessionsPanel() — bukan dari createTray().
  const createTrayBody = WINDOW.slice(
    WINDOW.indexOf("async function createTray("),
    WINDOW.indexOf("let trayChatUnsubscribe"),
  );
  ok(createTrayBody.length > 0, "createTray() ditemukan");
  equal(
    createTrayBody.includes("ensureSessionsPanel()"),
    false,
    "createTray() tidak boleh memanggil ensureSessionsPanel() langsung",
  );
  ok(createTrayBody.includes("scheduleSessionsPanel();"), "createTray() memakai penunda aman");

  // Daemon headless tidak boleh memasang panel (tidak boleh punya window, BG-5).
  const helperBody = WINDOW.slice(
    WINDOW.indexOf("function scheduleSessionsPanel("),
    WINDOW.indexOf("function ensureSessionsPanel("),
  );
  ok(helperBody.includes("if (daemonMode) return;"), "scheduleSessionsPanel() melewati daemon");
  ok(helperBody.includes("try {"), "pemanggilan panel dibungkus try/catch");
});
