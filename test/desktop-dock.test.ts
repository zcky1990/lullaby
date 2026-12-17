import { equal, ok } from "node:assert/strict";

/**
 * BG-8 — paritas tray & dock dengan docs Deno 2.9
 * (`docs.deno.com/runtime/desktop/tray_and_dock/`, salinan vendored:
 * `.agents/skills/deno-desktop/references/tray_and_dock.md`).
 *
 * Yang dikunci di sini:
 * 1. `src/desktop/dock.ts` membungkus `Deno.dock` dengan cast longgar +
 *    `typeof` + `try/catch` (kalau tidak, `deno check --desktop` bisa gagal
 *    `TS2694` seperti kasus import `core/daemon.ts`), dan helper-nya tidak
 *    pernah melempar di runtime tanpa dock,
 * 2. daemon menyembunyikan ikon Dock (`setDockVisible(false)`) — pola
 *    "tray-only background app",
 * 3. listener `reopen` dipasang (docs: perilaku bawaan "tampilkan window
 *    tersembunyi terakhir" **ditelan** runtime),
 * 4. badge + menu Dock disegarkan bersama menu tray (`refreshTrayChrome`),
 * 5. bounce saat run selesai tanpa penonton (BG-4), dan
 * 6. `tray.destroy()` dipanggil sebelum proses keluar.
 *
 * `src/desktop/window.ts` tidak di-import di sini (seperti
 * `test/desktop-window.test.ts`): `deno test` tanpa `--desktop` tidak mengenal
 * `Deno.BrowserWindow`. Yang di-import hanya `dock.ts` — modul murni.
 */

const dock = await import("../src/desktop/dock.ts");

function readSource(relativePath: string): string {
  return Deno.readTextFileSync(new URL(`../${relativePath}`, import.meta.url));
}

/** Potongan sumber mulai dari penanda pertama. */
function block(source: string, marker: string, size: number): string {
  const start = source.indexOf(marker);
  ok(start > 0, `penanda tidak ditemukan: ${marker}`);
  return source.slice(start, start + size);
}

Deno.test("dock: helper aman dipanggil tanpa Deno.dock (BG-8)", () => {
  const runtimeDock = (Deno as unknown as { dock?: unknown }).dock;
  if (runtimeDock && typeof runtimeDock === "object") {
    // Runtime desktop sungguhan: jangan menyentuh dock asli saat test.
    equal(typeof dock.setDockVisible, "function");
    return;
  }
  equal(dock.dockApi(), null, "deno run/test tidak punya Deno.dock → null");
  equal(dock.hasDock(), false);
  equal(dock.setDockVisible(false), false, "tidak melempar, hanya false");
  equal(dock.setDockBadge("3"), false);
  equal(dock.bounceDock(), false);
  equal(dock.setDockMenu(null), false);
  equal(dock.installDockMenu(() => {}), false);
  equal(dock.onDockReopen(() => {}), false);
});

Deno.test("dock: Deno.dock hanya diakses lewat cast di dock.ts (BG-8)", () => {
  const dockSource = readSource("src/desktop/dock.ts");

  ok(
    dockSource.includes("(Deno as unknown as { dock?: unknown }).dock"),
    "akses longgar: `Deno.dock` bisa tidak ada di type lib --desktop terpasang",
  );
  ok(dockSource.includes('typeof dock === "object"'), "dock dicek tipenya sebelum dipakai");
  ok(
    dockSource.includes("catch {"),
    "setiap panggilan dijaga try/catch (operasi tak didukung = no-op, bukan melempar)",
  );
  for (
    const guard of [
      'typeof dock.setVisible !== "function"',
      'typeof dock.setBadge !== "function"',
      'typeof dock.bounce !== "function"',
      'typeof dock.setMenu !== "function"',
      'typeof dock.addEventListener !== "function"',
    ]
  ) {
    ok(dockSource.includes(guard), `guard hilang: ${guard}`);
  }

  for (const path of ["src/desktop/window.ts", "main.ts", "src/server/chat/finish-notify.ts"]) {
    const source = readSource(path);
    equal(
      /Deno\.dock\b/.test(source),
      false,
      `${path} tidak boleh memanggil Deno.dock langsung (lewat src/desktop/dock.ts)`,
    );
  }
});

Deno.test("dock: daemon menyembunyikan ikon Dock (BG-8)", () => {
  const mainSource = readSource("main.ts");
  ok(mainSource.includes('from "./src/desktop/dock.ts"'), "main.ts memakai helper dock");

  const start = mainSource.indexOf("if (DAEMON) {", mainSource.indexOf("writeInstanceFile(info)"));
  ok(start > 0, "blok `if (DAEMON)` setelah instance.json ditulis harus ada");
  const daemonBlock = mainSource.slice(start, start + 700);
  ok(
    daemonBlock.includes("setDockVisible(false)"),
    "daemon tidak muncul di Dock/Cmd-Tab (docs: tray-only background app)",
  );
  ok(
    daemonBlock.includes("ensureDaemonTray()"),
    "dock disembunyikan bersama pemasangan tray daemon",
  );
  ok(
    daemonBlock.includes("console.log"),
    "hasilnya dicatat (masuk daemon.log) untuk diagnosis macOS",
  );
});

Deno.test("dock: listener reopen dipasang dan menampilkan window (BG-8)", () => {
  const windowSource = readSource("src/desktop/window.ts");

  ok(windowSource.includes("onDockReopen("), "window.ts memakai listener reopen dari dock.ts");
  ok(
    windowSource.includes("function installDockReopen"),
    "pemasangan reopen lewat helper yang menjaga sekali-pasang",
  );

  const reopen = block(windowSource, "function installDockReopen", 700);
  ok(reopen.includes("dockReopenInstalled"), "listener hanya dipasang sekali per proses");
  ok(
    reopen.includes("detail.hasVisibleWindows"),
    "hanya bertindak saat tidak ada window terlihat (pola docs)",
  );
  ok(reopen.includes("showMainWindow()"), "window mode biasa: tampilkan window utama");
  ok(
    reopen.includes('handleDaemonTrayAction("show")'),
    "daemon tidak punya window → spawn thin client (BG-7)",
  );

  const attach = block(windowSource, "function installDockChrome", 400);
  ok(attach.includes("installDockReopen()"), "reopen dipasang bersama menu Dock");
  ok(
    attach.includes("installDockMenu("),
    "menu klik-kanan ikon Dock memakai aksi yang sama dengan menu tray",
  );
  ok(attach.includes("refreshTrayChrome()"), "badge/menu Dock ikut disegarkan saat dipasang");

  ok(
    windowSource.includes("if (ownsInstanceFile) installDockChrome(win)"),
    "hanya proses pemilik server yang memasang chrome Dock (thin client dilewati)",
  );
  ok(
    windowSource.includes("else if (isThinClientProcess()) installDockReopen()"),
    "thin client memasang reopen supaya window tersembunyi bisa dipulihkan dari Dock",
  );
  ok(
    block(windowSource, "export function ensureDaemonTray", 600).includes("installDockReopen()"),
    "daemon juga memasang reopen (dock-nya tersembunyi, tapi jangan jatuh ke default runtime)",
  );
});

Deno.test("dock: badge dan menu Dock disegarkan bersama menu tray (BG-8)", () => {
  const windowSource = readSource("src/desktop/window.ts");
  const chrome = block(windowSource, "function refreshTrayChrome", 500);

  ok(chrome.includes("refreshTrayMenu()"), "menu tray tetap disegarkan");
  ok(chrome.includes("setDockBadge("), "badge Dock = jumlah run aktif");
  ok(
    chrome.includes("count > 0 ? String(count) : null"),
    "badge dihapus (null) saat tidak ada run aktif",
  );
  ok(chrome.includes("setDockMenu(trayMenuItems())"), "menu Dock memakai item yang sama");
  ok(chrome.includes("if (daemonMode) return;"), "daemon tidak punya ikon Dock untuk di-badge");

  const keepAlive = block(windowSource, "function startBackgroundKeepAlive", 300);
  ok(
    keepAlive.includes("refreshTrayChrome()"),
    "timer 30 detik ikut memperbarui badge Dock",
  );
  ok(
    block(windowSource, "function backgroundWindow", 500).includes("refreshTrayChrome()"),
    "window disembunyikan ke tray → badge Dock diperbarui",
  );
  ok(
    block(windowSource, "function showWindow", 700).includes("refreshTrayChrome()"),
    "window tampil lagi → badge Dock diperbarui",
  );
});

Deno.test("dock: bounce saat run selesai tanpa penonton (BG-8)", () => {
  const notifySource = readSource("src/server/chat/finish-notify.ts");
  ok(
    notifySource.includes('from "../../desktop/dock.ts"'),
    "notifikasi akhir run memakai helper dock (modul murni, tanpa Deno.BrowserWindow)",
  );

  const start = notifySource.indexOf("export function notifyRunFinished");
  ok(start > 0, "notifyRunFinished harus ada");
  const body = notifySource.slice(start, start + 400);
  ok(body.includes("if (!shouldNotifyRunEnd()) return;"), "gerbang BG-4 tetap yang menentukan");
  ok(
    body.includes("bounceDock()"),
    "bounce hanya saat window tersembunyi (didahului gerbang shouldNotifyRunEnd)",
  );
});

Deno.test("dock: ikon tray di-destroy sebelum proses keluar (BG-8)", () => {
  const windowSource = readSource("src/desktop/window.ts");

  ok(windowSource.includes("tray?.destroy?.()"), "tray.destroy() dijaga typeof + try/catch");
  ok(
    block(windowSource, "export function forceProcessExit", 500).includes("destroyTray()"),
    "ikon tray dilepas sebelum Deno.exit(0)",
  );
  ok(
    block(windowSource, "function destroyTray", 300).includes("tray = null"),
    "tray di-null-kan setelah di-destroy",
  );
});
