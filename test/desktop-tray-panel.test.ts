import { deepEqual, equal, ok } from "node:assert/strict";

/**
 * BG-9 (LOCAL-E3E8D0) — popover daftar sesi di bawah ikon tray.
 *
 * Bagian docs `tray_and_dock` yang belum dipakai setelah BG-8:
 * `tray.attachPanel({ url, width, height })` + `panel.window.bind(...)` +
 * `panel.show()/hide()/toggle()/visible/destroy()`
 * (<https://docs.deno.com/runtime/desktop/tray_and_dock/>, salinan vendored:
 * `.agents/skills/deno-desktop/references/tray_and_dock.md`).
 *
 * Yang dikunci di sini:
 * 1. `src/desktop/tray-panel.ts` adalah modul **murni** (tanpa
 *    `Deno.BrowserWindow`) yang membungkus `attachPanel` dengan `typeof` +
 *    `try/catch`, dan menolak panel saat `attachPanel` tidak ada / `trayId === 0`
 *    (backend tanpa status area), sehingga `window.ts` tetap memakai menu tray
 *    BG-2/BG-7,
 * 2. binding `panelAction` didaftarkan di **window panel** (`win.bind()`
 *    per-window, jadi tidak diwarisi dari window utama),
 * 3. fallback docs: `tray.getBounds()` → posisi panel di bawah ikon untuk window
 *    frameless `noActivate`; Linux (posisi ikon tidak bisa di-query) → `null`,
 * 4. daemon tidak boleh membuat window sendiri (BG-5) — di sana hanya
 *    `attachPanel` yang dipakai,
 * 5. route web `/panel/sessions` merender komponen ringan `SessionsPanel`
 *    (daftar run aktif + Cancel/Quit), dan
 * 6. `tray.attachPanel` hanya diakses lewat `tray-panel.ts`.
 *
 * `src/desktop/window.ts` tidak di-import di sini (seperti
 * `test/desktop-window.test.ts`): `deno test` tanpa `--desktop` tidak mengenal
 * `Deno.BrowserWindow`. Yang di-import hanya `tray-panel.ts` — modul murni.
 */

const panel = await import("../src/desktop/tray-panel.ts");

type TrayPanelApi = import("../src/desktop/tray-panel.ts").TrayPanelApi;

function readSource(relativePath: string): string {
  return Deno.readTextFileSync(new URL(`../${relativePath}`, import.meta.url));
}

/** Potongan sumber mulai dari penanda pertama. */
function block(source: string, marker: string, size: number): string {
  const start = source.indexOf(marker);
  ok(start > 0, `penanda tidak ditemukan: ${marker}`);
  return source.slice(start, start + size);
}

/** Fake tray + panel yang merekam semua panggilan (tanpa runtime desktop). */
function fakeTray(options: { trayId?: number; attach?: boolean; throws?: boolean } = {}) {
  const attachCalls: Array<{ url: string; width: number; height: number }> = [];
  const panelCalls: string[] = [];
  const bindings = new Map<string, (value: unknown) => Promise<unknown>>();
  const state = { visible: false };
  const attached = {
    get visible() {
      return state.visible;
    },
    show() {
      panelCalls.push("show");
      state.visible = true;
    },
    hide() {
      panelCalls.push("hide");
      state.visible = false;
    },
    toggle() {
      panelCalls.push("toggle");
      state.visible = !state.visible;
    },
    destroy() {
      panelCalls.push("destroy");
    },
    window: {
      bind(channel: string, handler: (value: unknown) => Promise<unknown>) {
        bindings.set(channel, handler);
      },
    },
  };

  const tray: TrayPanelApi = { trayId: options.trayId ?? 1 };
  if (options.attach !== false) {
    tray.attachPanel = (request: { url: string; width: number; height: number }) => {
      attachCalls.push(request);
      if (options.throws) throw new Error("backend menolak attachPanel");
      return attached;
    };
  }
  return { tray, attachCalls, panelCalls, bindings, state, attached };
}

Deno.test(
  "tray-panel: attachPanel dipakai dan binding panel didaftarkan ulang (BG-9)",
  async () => {
    const fake = fakeTray();
    const actions: string[] = [];

    const handle = panel.attachTrayPanel(fake.tray, {
      url: "http://127.0.0.1:8080/",
      onAction: (action: string) => actions.push(action),
    });
    ok(handle, "panel harus terpasang saat attachPanel tersedia");
    equal(fake.attachCalls.length, 1, "attachPanel dipanggil sekali");
    equal(
      fake.attachCalls[0].url,
      "http://127.0.0.1:8080/panel/sessions",
      "url = base aplikasi + path panel (bukan base polos)",
    );
    equal(fake.attachCalls[0].width, panel.TRAY_PANEL_WIDTH);
    equal(fake.attachCalls[0].height, panel.TRAY_PANEL_HEIGHT);

    const handler = fake.bindings.get(panel.TRAY_PANEL_BINDING);
    ok(handler, "binding panelAction harus didaftarkan di window panel (win.bind per-window)");
    equal(await handler!("quit"), true, "aksi dikenal → true");
    equal(await handler!("BUKAN_AKSI"), false, "aksi tak dikenal ditolak, bukan melempar");
    equal(actions.join(","), "quit", "aksi diteruskan ke handler proses desktop");

    equal(handle!.toggle(), true, "toggle() membalik visibilitas");
    equal(handle!.visible(), true);
    equal(handle!.toggle(), false);
    equal(handle!.hide(), true);
    equal(handle!.show(), true);
    handle!.destroy();
    ok(fake.panelCalls.includes("destroy"), "panel.destroy() diteruskan");
  },
);

Deno.test("tray-panel: guard tanpa attachPanel / trayId 0 / runtime menolak (BG-9)", () => {
  const noAttach = fakeTray({ attach: false });
  equal(
    panel.attachTrayPanel(noAttach.tray, { url: "http://127.0.0.1:8080/" }),
    null,
    "tanpa attachPanel → null (pemanggil tetap pakai menu tray BG-2/BG-7)",
  );
  equal(panel.trayPanelAvailable(noAttach.tray), false);

  const noStatusArea = fakeTray({ trayId: 0 });
  equal(panel.trayPanelAvailable(noStatusArea.tray), false, "trayId 0 = tanpa status area");
  equal(
    panel.attachTrayPanel(noStatusArea.tray, { url: "http://127.0.0.1:8080/" }),
    null,
  );
  equal(noStatusArea.attachCalls.length, 0, "attachPanel tidak boleh dipanggil sama sekali");

  const throwing = fakeTray({ throws: true });
  equal(
    panel.attachTrayPanel(throwing.tray, { url: "http://127.0.0.1:8080/" }),
    null,
    "error runtime ditelan jadi null",
  );

  equal(panel.attachTrayPanel(null, { url: "http://127.0.0.1:8080/" }), null);
  equal(panel.trayPanelAvailable(null), false);
  equal(
    panel.attachTrayPanel(fakeTray().tray, { url: "bukan-url" }),
    null,
    "base URL tidak valid → null",
  );
});

Deno.test("tray-panel: URL panel dan aksi divalidasi (BG-9)", () => {
  equal(panel.trayPanelUrl("http://127.0.0.1:8080/"), "http://127.0.0.1:8080/panel/sessions");
  equal(panel.trayPanelUrl("http://127.0.0.1:8080"), "http://127.0.0.1:8080/panel/sessions");
  equal(panel.trayPanelUrl(""), null);
  equal(panel.trayPanelUrl(null), null);
  equal(panel.trayPanelUrl("file:///tmp/x"), null, "hanya http(s) yang boleh dimuat panel");
  equal(panel.parsePanelAction("cancel"), "cancel");
  equal(panel.parsePanelAction(" Quit "), "quit");
  equal(panel.parsePanelAction("rm -rf"), null);
  equal(panel.parsePanelAction(null), null);
});

Deno.test("tray-panel: posisi panel dari getBounds (fallback Linux tidak bisa query)", () => {
  const size = { width: 360, height: 480 };
  // macOS: ikon di menu bar atas → panel di bawah ikon, tengah ikon.
  deepEqual(panel.panelPositionUnderTray({ x: 1000, y: 12, width: 24, height: 24 }, size), {
    x: 832,
    y: 36,
  });
  // Windows dengan taskbar bawah: ikon di paruh bawah layar → panel di atas ikon.
  const bottom = panel.panelPositionUnderTray(
    { x: 1900, y: 1044, width: 24, height: 24 },
    size,
    { width: 1920, height: 1080 },
  );
  equal(bottom?.y, 564, "panel dibuka ke atas dan di-clamp di dalam layar");
  ok(bottom!.x + size.width <= 1920, "panel tidak boleh melewati tepi kanan layar");
  equal(panel.panelPositionUnderTray(null, size), null, "posisi ikon tak diketahui → null");

  // `trayBounds()` menjaga getBounds() yang tidak ada / melempar.
  equal(panel.trayBounds(null), null);
  equal(panel.trayBounds({ trayId: 1 }), null, "Linux: getBounds tidak tersedia");
  deepEqual(
    panel.trayBounds({ getBounds: () => ({ x: 1, y: 2, width: 3, height: 4 }) }),
    { x: 1, y: 2, width: 3, height: 4 },
  );
  equal(
    panel.trayBounds({ getBounds: () => ({ x: Number.NaN, y: 0, width: 1, height: 1 }) }),
    null,
  );
});

Deno.test("tray-panel: modul murni dan attachPanel hanya diakses di sini (BG-9)", () => {
  const panelSource = readSource("src/desktop/tray-panel.ts");
  ok(
    panelSource.includes('typeof tray.attachPanel !== "function"'),
    "attachPanel dicek typeof sebelum dipakai (belum tentu ada di type lib/runtime)",
  );
  ok(panelSource.includes("tray.trayId === 0"), "trayId 0 = backend tanpa status area");
  ok(panelSource.includes("catch {"), "setiap panggilan native dijaga try/catch");
  ok(
    panelSource.includes(".bind(TRAY_PANEL_BINDING"),
    "binding panelAction didaftarkan di window panel",
  );
  equal(
    /Deno\.BrowserWindow/.test(panelSource),
    false,
    "tray-panel.ts harus murni (bisa di-import dari deno test tanpa --desktop)",
  );

  const windowSource = readSource("src/desktop/window.ts");
  equal(
    /\.attachPanel\s*\(/.test(windowSource),
    false,
    "window.ts tidak boleh memanggil attachPanel langsung (lewat tray-panel.ts)",
  );
});

Deno.test("tray-panel: window.ts memakai panel dengan fallback perilaku lama (BG-9)", () => {
  const source = readSource("src/desktop/window.ts");

  ok(source.includes('from "./tray-panel.ts"'), "window.ts memakai modul tray-panel");
  ok(source.includes("if (toggleSessionsPanel()) break;"), "aksi `sessions` mencoba popover dulu");

  const ensure = block(source, "function ensureSessionsPanel", 900);
  ok(ensure.includes("attachTrayPanel(tray"), "panel dipasang lewat helper modul murni");
  ok(ensure.includes("width: TRAY_PANEL_WIDTH"), "ukuran popover dari konstanta modul");
  ok(ensure.includes("onAction: handlePanelAction"), "aksi panel diarahkan ke handler proses");
  ok(ensure.includes("console.warn"), "ketidaktersediaan panel dicatat, bukan melempar");

  const base = block(source, "function panelBaseUrl", 400);
  ok(base.includes("readInstanceFile()"), "port sebenarnya dari instance.json");
  ok(base.includes("serveAppUrl()"), "fallback: alamat dari DENO_SERVE_ADDRESS");

  const action = block(source, "function handlePanelAction", 600);
  ok(action.includes('case "cancel":'), "cancel tersedia");
  ok(action.includes("cancelAllChatRuns()"), "cancel memakai kebijakan server (BG-2)");
  ok(action.includes('case "quit":'), "quit tersedia");
  ok(action.includes("forceProcessExit()"), "quit ikut menghapus instance.json");
  ok(action.includes('case "close":'), "close menyembunyikan panel");

  const toggle = block(source, "function toggleSessionsPanel", 500);
  ok(toggle.includes("panel.toggle()"), "toggle() milik attachPanel dipakai");
  ok(toggle.includes("createSessionsWindow()"), "fallback window frameless bila panel tidak ada");

  const fallback = block(source, "function createSessionsWindow", 1400);
  ok(fallback.includes("if (daemonMode) return null;"), "daemon tidak boleh punya window (BG-5)");
  ok(
    fallback.includes("panelPositionUnderTray(trayBounds(tray)"),
    "posisi dari tray.getBounds() (alternatif manual docs)",
  );
  ok(fallback.includes("frameless: true"), "panel tanpa frame OS");
  ok(fallback.includes("noActivate: true"), "popover tidak merebut fokus window utama");
  ok(fallback.includes('win.bind("panelAction"'), "binding didaftarkan ulang di window panel");
  ok(fallback.includes("parsePanelAction"), "payload binding divalidasi");

  ok(
    block(source, "function destroyTray", 300).includes("sessionsPanel?.destroy()"),
    "panel dilepas sebelum proses keluar",
  );
  const trayApi = block(source, "type TrayApi", 700);
  ok(trayApi.includes("attachPanel?: ("), "TrayApi longgar memuat attachPanel");
  ok(trayApi.includes("getBounds?: ()"), "TrayApi longgar memuat getBounds");
});

Deno.test("tray-panel: route /panel/sessions merender komponen ringan (BG-9)", () => {
  const mainSource = readSource("web/src/main.tsx");
  ok(
    mainSource.includes("SessionsPanel"),
    "panel sesi dirender dari main.tsx (App.tsx tidak perlu tahu soal panel)",
  );
  ok(mainSource.includes("/^\\/panel(\\/|$)/"), "hanya path /panel/* yang memakai panel");
  // BG-11: `/panel/*` punya dua halaman (sesi + dialog params workflow), dan
  // shell aplikasi memasang `WorkflowDialogHost` (dialog workflow dari menu tray
  // native tampil di window yang sudah terbuka). Yang dikunci tetap sama: hanya
  // path non-panel yang merender shell aplikasi.
  const flat = mainSource.replace(/\s+/g, " ");
  ok(
    flat.includes(
      "{PANEL ? (WORKFLOW_PARAMS ? <WorkflowParamsPanel /> : <SessionsPanel />) : ( <EventsProvider> <App /> <WorkflowDialogHost /> </EventsProvider> )}",
    ),
    "shell aplikasi tidak dirender di panel (popover 360×480 harus murah)",
  );

  const component = readSource("web/src/components/SessionsPanel.tsx");
  ok(component.includes("listActiveChatRuns"), "daftar run aktif dari /api/chat/runs/active");
  ok(component.includes("cancelChatRun("), "cancel per run");
  ok(component.includes('callPanelAction("cancel")'), "Cancel all lewat binding panel dulu");
  ok(component.includes('callPanelAction("quit")'), "Quit lewat binding panel dulu");
  ok(component.includes("quitAppNow()"), "fallback HTTP /quit?force=1");
  ok(component.includes('callPanelAction("close")'), "tombol tutup popover");
  ok(component.includes("t("), "teks panel memakai kamus i18n");

  const messages = readSource("web/src/lib/i18n/messages/en/background.ts");
  ok(messages.includes('"panel.sessions.title"'), "kunci i18n panel ada di kamus");
});
