import { equal, ok } from "node:assert/strict";

/**
 * BG-7 (LOCAL-CF4FE2) — tray untuk daemon headless.
 *
 * Sebelum ini tray hanya dibuat `attachWindow()`/`requestAppClose()` di
 * `src/desktop/window.ts`, dan keduanya butuh `Deno.BrowserWindow`. Daemon
 * (`lullaby --daemon`) tidak punya window sama sekali, jadi tidak ada indikator
 * visual apa pun dan "Show window" hanya bisa lewat terminal.
 *
 * Yang dikunci di sini:
 * 1. `thinClientSpawnArgs()` — kebalikan `daemonSpawnArgs()`: thin client
 *    di-spawn **tanpa** `--daemon` (binary desktop → tanpa argumen, dev →
 *    `deno run -A main.ts`), dan `daemonSpawnArgs()` disusun darinya supaya
 *    keduanya tidak pernah berbeda soal entrypoint,
 * 2. tray daemon hanya dibuat di mode daemon (`ensureDaemonTray()`), memakai
 *    handler menu sendiri (Show window men-spawn thin client, bukan
 *    `showWindow()` yang butuh window), dan best-effort: tanpa `Deno.Tray`
 *    hasilnya `false` tanpa melempar,
 * 3. `main.ts` memasang tray daemon setelah `instance.json` + keepalive dan
 *    menyuntik launcher thin client-nya,
 * 4. BG-8: klik kiri tray = Show window, dan spawn thin client dibatasi supaya
 *    klik beruntun tidak membuka banyak window.
 *
 * `src/desktop/window.ts` **tidak** di-import di sini (seperti
 * `test/desktop-window.test.ts`): `deno test` tanpa `--desktop` tidak mengenal
 * `Deno.BrowserWindow`, dan meng-import modul desktop membuat seluruh berkas
 * gagal type-check.
 */

const daemon = await import("../src/core/daemon.ts");

/** Potongan sumber relatif root workspace (guard bagian yang butuh runtime desktop). */
function readSource(relativePath: string): string {
  return Deno.readTextFileSync(new URL(`../${relativePath}`, import.meta.url));
}

Deno.test("daemon: thin client di-spawn tanpa flag --daemon (BG-7)", () => {
  const binary = daemon.thinClientSpawnArgs(
    "/Applications/Lullaby.app/Contents/MacOS/Lullaby",
    "file:///workspace/main.ts",
  );
  equal(binary.length, 0, "binary desktop: tanpa argumen → window biasa (thin client)");

  const dev = daemon.thinClientSpawnArgs("/usr/local/bin/deno", "file:///workspace/main.ts");
  equal(dev[0], "run", "dev: Deno.execPath() adalah binary deno, jadi perlu `deno run`");
  equal(dev[1], "-A", "skrip utama butuh izin penuh seperti `deno task start`");
  ok(
    dev[dev.length - 1].endsWith("main.ts"),
    `skrip utama harus jadi argumen terakhir: ${dev.join(" ")}`,
  );
  equal(dev.includes("--daemon"), false, "thin client tidak boleh jalan sebagai daemon");

  const daemonArgs = daemon.daemonSpawnArgs("/usr/local/bin/deno", "file:///workspace/main.ts");
  equal(
    daemonArgs.join(" "),
    [...dev, "--daemon"].join(" "),
    "daemonSpawnArgs = thinClientSpawnArgs + --daemon (satu sumber entrypoint)",
  );
});

Deno.test("daemon: spawnDetachedThinClient tidak menambahkan --daemon (BG-7)", () => {
  const source = readSource("src/core/daemon.ts");
  ok(
    source.includes("export function spawnDetachedThinClient"),
    "launcher thin client diekspor dari core/daemon.ts",
  );
  const start = source.indexOf("export function spawnDetachedThinClient");
  const block = source.slice(start, start + 260);
  ok(
    block.includes("thinClientSpawnArgs(Deno.execPath(), Deno.mainModule)"),
    "thin client memakai argumen yang sama dengan daemon minus --daemon",
  );
});

Deno.test("daemon: tray daemon hanya untuk mode daemon dan best-effort (BG-7)", () => {
  const windowSource = readSource("src/desktop/window.ts");

  const trayStart = windowSource.indexOf("export function ensureDaemonTray");
  ok(trayStart > 0, "ensureDaemonTray harus ada");
  const trayBlock = windowSource.slice(trayStart, trayStart + 900);
  ok(
    trayBlock.includes("if (!daemonMode) return Promise.resolve(false)"),
    "tray hanya untuk proses daemon",
  );
  ok(
    trayBlock.includes("console.warn"),
    "kegagalan tray dicatat (masuk daemon.log) dan daemon tetap hidup",
  );

  const createStart = windowSource.indexOf("async function createTray");
  ok(createStart > 0, "createTray harus ada");
  const createBlock = windowSource.slice(createStart, createStart + 400);
  ok(createBlock.includes("if (!Ctor) return null"), "tanpa Deno.Tray → null, bukan melempar");
  ok(
    windowSource.includes("trayCreating = createTray(action).catch(() => null)"),
    "semua kegagalan tray ditelan jadi null (best-effort)",
  );
});

Deno.test("daemon: tray daemon punya menu Show window / Quit tanpa window (BG-7)", () => {
  const windowSource = readSource("src/desktop/window.ts");
  const mainSource = readSource("main.ts");

  ok(
    windowSource.includes("export function ensureDaemonTray"),
    "tray daemon diekspos dari src/desktop/window.ts",
  );
  ok(
    windowSource.includes("setThinClientLauncher"),
    "Show window men-spawn thin client lewat launcher yang disuntik main.ts",
  );
  ok(
    !windowSource.includes('from "../core/daemon.ts"'),
    "desktop/window.ts tidak import core/daemon.ts: itu menghapus tipe Deno.BrowserWindow",
  );
  ok(
    windowSource.includes("function handleDaemonTrayAction"),
    "aksi menu tray daemon dipisah dari handler window",
  );
  ok(
    windowSource.includes("function ensureTrayFor"),
    "satu tray per proses: handler menu ditentukan pemanggil pertama",
  );
  ok(
    windowSource.includes("function openThinClientWindow"),
    "pembukaan thin client lewat helper yang mencatat kegagalan",
  );
  ok(
    (windowSource.match(/if \(daemonMode\) return null;/g) ?? []).length >= 2,
    "daemon tetap tidak boleh membuat window sendiri: tray hanya men-spawn proses lain",
  );

  const handlerStart = windowSource.indexOf("function handleDaemonTrayAction");
  ok(handlerStart > 0, "handler tray daemon harus ada");
  const handlerBlock = windowSource.slice(handlerStart, handlerStart + 700);
  ok(handlerBlock.includes('case "show":'), "menu Show window ada");
  ok(
    handlerBlock.includes("openThinClientWindow()"),
    "Show window membuka thin client, bukan showWindow()",
  );
  ok(handlerBlock.includes('case "quit":'), "menu Quit ada");
  ok(
    handlerBlock.includes("forceProcessExit()"),
    "Quit memakai forceProcessExit (ikut menghapus instance.json)",
  );

  ok(mainSource.includes("ensureDaemonTray"), "main.ts memasang tray daemon");
  ok(
    mainSource.includes("setThinClientLauncher(spawnDetachedThinClient)"),
    "main.ts menyuntik launcher thin client untuk menu tray Show window",
  );
  const callStart = mainSource.indexOf("void ensureDaemonTray()");
  ok(callStart > 0, "main.ts memanggil ensureDaemonTray() setelah listen");
  const before = mainSource.slice(0, callStart);
  ok(before.includes("writeInstanceFile(info)"), "tray dipasang setelah instance.json ditulis");
  ok(before.includes("startDaemonKeepAlive(info)"), "tray dipasang bersama keepalive daemon");
});

Deno.test("daemon: klik tray membuka window dan spawn thin client tidak ganda (BG-8)", () => {
  const windowSource = readSource("src/desktop/window.ts");

  const createStart = windowSource.indexOf("async function createTray");
  ok(createStart > 0, "createTray harus ada");
  const createBlock = windowSource.slice(createStart, createStart + 2200);
  ok(
    createBlock.includes('addEventListener?.("click"'),
    "klik kiri ikon tray = Show window (pola docs), bukan hanya menu klik-kanan",
  );
  ok(
    createBlock.includes('addEventListener?.("dblclick"'),
    "klik ganda ikon tray = daftar sesi",
  );
  ok(
    createBlock.includes('action("show")'),
    "klik memakai aksi yang sama dengan item menu Show window",
  );
  ok(
    createBlock.includes("setIconDark"),
    "ikon tray punya varian gelap (opsional, docs setIconDark)",
  );

  const openStart = windowSource.indexOf("function openThinClientWindow");
  ok(openStart > 0, "openThinClientWindow harus ada");
  const openBlock = windowSource.slice(openStart, openStart + 1200);
  ok(
    openBlock.includes("THIN_CLIENT_SPAWN_COOLDOWN_MS"),
    "klik tray beruntun tidak boleh men-spawn banyak thin client",
  );
  ok(openBlock.includes("console.warn"), "klik yang diabaikan dicatat (daemon.log)");
  ok(
    openBlock.includes("lastThinClientSpawn = 0"),
    "spawn yang gagal mengizinkan percobaan berikutnya langsung",
  );
});
