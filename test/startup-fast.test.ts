import { equal, ok } from "node:assert/strict";

/**
 * BG-12 — aplikasi terasa langsung terbuka (window splash + tray sedini mungkin).
 *
 * Dua keluhan yang dikunci di sini:
 *
 * 1. "app takes time to show window": sejak BG-5 membuka aplikasi desktop
 *    berarti spawn daemon + menunggu `/api/health` **sebelum** window dibuat,
 *    sehingga layar kosong beberapa detik. Sekarang window splash dibuat lebih
 *    dulu (`createSecondaryWindow` dengan URL `data:`), lalu window yang sama
 *    dinavigasi ke UI daemon (`navigateAppWindow`) begitu instance hidup.
 * 2. "tray icon not start when app open": `warmDaemonTray()` dipanggil di awal
 *    proses daemon (sebelum `bootstrap()`), jadi ikon tray tidak menunggu
 *    SQLite/migrasi + `Deno.serve()` selesai.
 *
 * `src/desktop/window.ts` hanya dibaca sebagai sumber (tidak di-import):
 * `deno test` tanpa `--desktop` tidak mengenal `Deno.BrowserWindow`.
 */

function readSource(relativePath: string): string {
  return Deno.readTextFileSync(new URL(`../${relativePath}`, import.meta.url));
}

const splash = await import("../src/core/splash.ts");

Deno.test("splash: URL data mandiri untuk window sebelum daemon siap", () => {
  const url = splash.startupSplashUrl();
  ok(url.startsWith("data:text/html"), "splash harus URL data: untuk webview");
  const body = decodeURIComponent(url.slice(url.indexOf(",") + 1));
  ok(body.includes(splash.STARTUP_SPLASH_TITLE), "nama aplikasi tampil di splash");
  equal(/src=|href=|fetch\(|https?:\/\//.test(body), false, "splash tanpa aset/jaringan");
  ok(body.includes("prefers-color-scheme"), "splash mengikuti tema sistem");
});

Deno.test("main.ts: window splash tampil sebelum menunggu daemon", () => {
  const source = readSource("main.ts");
  const spawnAt = source.indexOf("const spawned = spawnDaemonForAppOpen();");
  const splashAt = source.indexOf("const splash = spawned.pid === null ? null :");
  const awaitAt = source.indexOf("await awaitDaemonForAppOpen(spawned)");
  ok(spawnAt > 0, "daemon di-spawn lewat spawnDaemonForAppOpen()");
  ok(splashAt > spawnAt, "splash dibuat setelah spawn berhasil");
  ok(awaitAt > splashAt, "menunggu daemon terjadi setelah splash tampil");
  ok(source.includes("await joinLiveInstance(daemonInfo, splash)"));
  ok(source.includes("hideAppWindow(fallbackSplash)"));
  ok(source.includes("startupSplashUrl()"));
});

Deno.test("main.ts: thin client memakai ulang window splash", () => {
  const source = readSource("main.ts");
  ok(source.includes("pendingWindow: Deno.BrowserWindow | null = null"));
  ok(source.includes("pendingWindow ?? createSecondaryWindow"));
  ok(source.includes("navigateAppWindow(pendingWindow, targetUrl)"));
  const joinAt = source.indexOf("async function joinLiveInstance(");
  ok(joinAt > 0, "joinLiveInstance harus ada");
  ok(source.slice(joinAt, joinAt + 900).includes("hideAppWindow(pendingWindow)"));
});

Deno.test("main.ts: tray daemon dipasang sebelum bootstrap", () => {
  const source = readSource("main.ts");
  const warmAt = source.indexOf("warmDaemonTray();");
  const bootstrapAt = source.indexOf("await bootstrap();");
  ok(warmAt > 0, "main.ts memanggil warmDaemonTray()");
  ok(bootstrapAt > warmAt, "tray dipasang sebelum bootstrap yang memblokir");
  const daemonBlock = source.slice(source.indexOf("if (DAEMON) {"), warmAt);
  ok(daemonBlock.includes("setDaemonMode(true)"));
  ok(daemonBlock.includes("installDaemonLog()"));
});

Deno.test("window.ts: helper splash dan tray dini dijaga longgar", () => {
  const source = readSource("src/desktop/window.ts");
  ok(source.includes("export function navigateAppWindow"));
  ok(source.includes("export function hideAppWindow"));
  ok(source.includes("export function warmDaemonTray"));
  const warmAt = source.indexOf("export function warmDaemonTray");
  const warmBlock = source.slice(warmAt, warmAt + 400);
  ok(warmBlock.includes("if (!daemonMode) return;"), "tray dini hanya untuk daemon");
  ok(warmBlock.includes("ensureTrayFor(handleDaemonTrayAction)"), "tray tidak ganda");
  const navigateAt = source.indexOf("export function navigateAppWindow");
  const navigateBlock = source.slice(navigateAt, navigateAt + 400);
  ok(navigateBlock.includes('typeof api.navigate !== "function"'), "navigate dijaga typeof");
  ok(navigateBlock.includes("api.navigate(url)"), "navigasi tidak melempar ke pemanggil");
  const hideAt = source.indexOf("export function hideAppWindow");
  const hideBlock = source.slice(hideAt, hideAt + 400);
  ok(hideBlock.includes("win: Deno.BrowserWindow | null"), "hideAppWindow menerima null");
  ok(hideBlock.includes("api.hide()"), "splash disembunyikan, bukan ditutup");
  const openAt = source.indexOf("function openThinClientWindow");
  const openBlock = source.slice(openAt, openAt + 700);
  ok(openBlock.includes("if (!readInstanceFile())"), "klik tray menunggu instance.json");
});

Deno.test("bootstrap: pemeliharaan berat pindah ke background", () => {
  const source = readSource("src/core/bootstrap.ts");
  const start = source.indexOf("export async function bootstrap()");
  const bg = source.indexOf("export function bootstrapBackground()");
  ok(start > 0 && bg > start, "bootstrap + bootstrapBackground harus ada");
  const blocking = source.slice(start, bg);
  const background = source.slice(bg);
  for (const name of ["pruneEvents", "markInterruptedWorkflowRuns", "installDefaultSkills"]) {
    ok(blocking.includes(name) === false, `${name} tidak memblokir bootstrap()`);
    ok(background.includes(name), `${name} tetap jalan di background`);
  }
  ok(blocking.includes("readChatToolsSettings"), "setting chat dibaca sebelum listen");
  ok(blocking.includes("rehydrateChatRuns"), "run chat dipulihkan sebelum listen");
  ok(blocking.includes("startWorkflowScheduler"), "scheduler tetap siap sebelum listen");
});
