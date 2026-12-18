import { deepEqual, equal, ok } from "node:assert/strict";
import type { LlmProviderRow } from "../src/db/db.ts";
import type { InstanceInfo } from "../src/core/instance.ts";
import type { Run } from "../src/server/chat/types.ts";

/**
 * BG-1/BG-2/BG-3/BG-4/BG-5 — run chat benar-benar jalan tanpa window terlihat.
 *
 * Yang dikunci di sini:
 * 1. `chatBackgroundMode` (`off` | `park` | `background`) + master switch lama
 *    `keepRunningOnClose` (dan override env-nya),
 * 2. `cancelAllChatRuns()` untuk menu tray "Cancel all runs",
 * 3. berkas `instance.json` (single-instance): mode 0600, isi, hapus,
 * 4. probe `/api/health` + `POST /api/instance/open-window` ke instance hidup,
 * 5. BG-4: notifikasi akhir run hanya saat window tersembunyi + mode
 *    `background` memaksa review di akhir (`forceDeferReview()`),
 * 6. BG-5: parsing flag `--daemon`, argumen spawn detached, log daemon ke
 *    berkas, `POST /api/instance/shutdown`, dan guard bahwa window tidak
 *    dibuat/didaftarkan di mode daemon.
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const background = await import("../src/server/chat/background.ts");
const state = await import("../src/server/chat/state.ts");
const instance = await import("../src/core/instance.ts");
const paths = await import("../src/core/paths.ts");
const runStream = await import("../src/server/chat/run-stream.ts");
const daemon = await import("../src/core/daemon.ts");

const PROVIDER: LlmProviderRow = {
  id: "bg-test",
  name: "bg-test",
  provider: "openai",
  model: null,
  base_url: null,
  api_key: null,
  mode: "api",
  config: "{}",
  created_at: "",
  updated_at: "",
};

function makeRun(projectId = "project-1"): Run {
  return {
    id: crypto.randomUUID(),
    provider: PROVIDER,
    workspace: null,
    sessionId: "session-1",
    turns: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId,
    mode: "build",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
    abort: new AbortController(),
    allowedTools: new Set(),
  };
}

function resetState(): void {
  for (const run of [...state.runs.values()]) state.deleteRun(run.id);
  state.runs.clear();
  runStream.clearArchivedRunStreams();
}

function resetPolicy(): void {
  background.setKeepRunningOnClose(true);
  background.setChatBackgroundMode(null);
  background.setWindowHidden(false);
}

/**
 * `port: 0` bisa gagal (`AddrInUse`) di sebagian mesin/versi Deno, jadi ikuti
 * pola `test/api-client.test.ts`: port acak + retry.
 */
function startTestServer(handler: (req: Request) => Response) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    try {
      return Deno.serve({ hostname: "127.0.0.1", port, onListen: () => {} }, handler);
    } catch (error) {
      if (!/Address already in use|AddrInUse/.test(String(error))) throw error;
    }
  }
  throw new Error("Tidak ada port lokal yang bebas untuk test.");
}

/** Potongan sumber relatif root workspace (guard lapisan desktop tidak bisa diuji fungsional). */
function readSource(relativePath: string): string {
  return Deno.readTextFileSync(new URL(`../${relativePath}`, import.meta.url));
}

Deno.test("background: mode default turun dari keepRunningOnClose", () => {
  const original = Deno.env.get(background.KEEP_RUNNING_ON_CLOSE_ENV);
  try {
    Deno.env.delete(background.KEEP_RUNNING_ON_CLOSE_ENV);
    equal(background.parseChatBackgroundMode("background"), "background");
    equal(background.parseChatBackgroundMode("PARK"), "park");
    equal(background.parseChatBackgroundMode("off"), "off");
    equal(background.parseChatBackgroundMode(""), null);
    equal(background.parseChatBackgroundMode(undefined), null);

    resetPolicy();
    equal(background.chatBackgroundMode(), "park", "default = perilaku REL-3");

    background.setChatBackgroundMode("background");
    equal(background.chatBackgroundMode(), "background");

    background.setKeepRunningOnClose(false);
    equal(background.chatBackgroundMode(), "off", "sakelar lama tetap jadi master switch");

    background.setKeepRunningOnClose(true);
    Deno.env.set(background.KEEP_RUNNING_ON_CLOSE_ENV, "0");
    equal(background.chatBackgroundMode(), "off", "env mematikan tanpa restart");
  } finally {
    if (original === undefined) Deno.env.delete(background.KEEP_RUNNING_ON_CLOSE_ENV);
    else Deno.env.set(background.KEEP_RUNNING_ON_CLOSE_ENV, original);
    resetPolicy();
  }
});

Deno.test("background: mode background hanya menyembunyikan window saat ada run", () => {
  resetState();
  resetPolicy();
  background.setChatBackgroundMode("background");
  equal(background.shouldBackgroundWindow(), false, "tanpa run aktif: keluar seperti biasa");

  state.setRun(makeRun());
  equal(background.shouldBackgroundWindow(), true);
  equal(background.shouldKeepProcessAlive(), true);

  background.setChatBackgroundMode("park");
  equal(background.shouldBackgroundWindow(), false, "mode park = REL-3 (minimize)");
  equal(background.shouldKeepProcessAlive(), true);

  background.setChatBackgroundMode("off");
  equal(background.shouldKeepProcessAlive(), false);
  resetPolicy();
  resetState();
});

Deno.test("background: cancelAllChatRuns membatalkan semua run aktif", () => {
  resetState();
  const first = makeRun();
  const second = makeRun();
  const finished = makeRun();
  finished.finishedAt = Date.now();
  state.setRun(first);
  state.setRun(second);
  state.setRun(finished);

  equal(background.activeChatRunCount(), 2);
  equal(background.cancelAllChatRuns(), 2, "hanya run aktif yang dibatalkan");
  equal(first.cancelled, true);
  equal(second.cancelled, true);
  equal(first.abort?.signal.aborted, true);
  equal(finished.cancelled, undefined, "run yang sudah selesai tidak disentuh");
  equal(background.activeChatRunCount(), 0);
  resetState();
});

Deno.test("background: notifikasi akhir run hanya saat window tersembunyi (BG-4)", () => {
  resetPolicy();
  equal(background.isWindowHidden(), false);
  equal(background.shouldNotifyRunEnd(), false, "window terlihat: tidak perlu notifikasi");

  background.setWindowHidden(true);
  equal(background.shouldNotifyRunEnd(), true, "mode park + window tersembunyi");

  background.setChatBackgroundMode("background");
  equal(background.shouldNotifyRunEnd(), true, "mode background + window tersembunyi");

  background.setChatBackgroundMode("off");
  equal(background.shouldNotifyRunEnd(), false, "mode off: fitur mati, tidak ada notifikasi");

  resetPolicy();
  equal(background.shouldNotifyRunEnd(), false);
});

Deno.test("background: mode background memaksa review di akhir (BG-4)", () => {
  resetPolicy();
  equal(
    background.forceDeferReview(),
    false,
    "default park: writeReviewMode pengguna dipakai apa adanya",
  );

  background.setChatBackgroundMode("background");
  equal(background.forceDeferReview(), true, "tanpa penonton: write di-review di akhir");

  background.setChatBackgroundMode("off");
  equal(background.forceDeferReview(), false);
  resetPolicy();
});

Deno.test("finish-notify: teks notifikasi mengikuti status run", async () => {
  const { runFinishedMessage } = await import("../src/server/chat/finish-notify.ts");

  const done = runFinishedMessage(
    {
      status: "done",
      message: "Semua file sudah ditulis.",
      sessionId: "s1",
      changes: [],
      createdTickets: [],
    },
    { projectName: "Lullaby" },
  );
  ok(done.includes("Chat selesai"), done);
  ok(done.includes("Lullaby"), "nama project dipakai di pesan");
  ok(done.includes("Semua file sudah ditulis."), "ringkasan jawaban ikut dikirim");

  const failed = runFinishedMessage(
    { status: "error", error: "model tidak bisa dihubungi", sessionId: "s1" },
    { projectName: null },
  );
  ok(failed.includes("Chat gagal"), failed);
  ok(failed.includes("project"), "tanpa nama project dipakai fallback");

  const stopped = runFinishedMessage({
    status: "cancelled",
    message: "Chat dihentikan.",
    sessionId: "s1",
  });
  ok(stopped.includes("Chat dihentikan"), stopped);

  const long = runFinishedMessage(
    {
      status: "done",
      message: "x".repeat(500),
      sessionId: "s1",
      changes: [],
      createdTickets: [],
    },
    { projectName: "Lullaby" },
  );
  ok(long.length < 300, `ringkasan harus dipotong, panjang=${long.length}`);
  ok(long.includes("…"), "pemotongan ditandai elipsis");
});

Deno.test("instance: berkas instance.json ditulis 0600, dibaca, lalu dihapus", async () => {
  const path = paths.instancePath();
  ok(path.endsWith("instance.json"), `path instance tidak seperti yang diharapkan: ${path}`);

  const info: InstanceInfo = {
    pid: 4242,
    port: 51234,
    token: "abc123",
    startedAt: new Date().toISOString(),
  };
  ok(instance.writeInstanceFile(info));
  const stat = await Deno.stat(path);
  equal(stat.mode! & 0o777, 0o600, "berkas memuat token sesi: mode 0600");

  const read = instance.readInstanceFile();
  ok(read, "berkas instance harus terbaca");
  equal(read!.port, 51234);
  equal(read!.token, "abc123");

  instance.clearInstanceFile();
  equal(instance.readInstanceFile(), null);
});

Deno.test("instance: berkas rusak / field kurang dianggap tidak ada", () => {
  const tmp = `${dataDir}/broken-instance.json`;
  Deno.writeTextFileSync(tmp, "{ not json");
  equal(instance.readInstanceFile(tmp), null);
  Deno.writeTextFileSync(tmp, JSON.stringify({ pid: 1, token: "" }));
  equal(instance.readInstanceFile(tmp), null, "port/token wajib ada");
  Deno.removeSync(tmp);
});

Deno.test("instance: probe instance hidup + minta open-window, lalu basi", async () => {
  let opened = 0;
  const server = startTestServer((req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/health") return new Response(JSON.stringify({ ok: true }));
    if (pathname === "/api/instance/open-window" && req.method === "POST") {
      opened += 1;
      return new Response(JSON.stringify({ ok: true }));
    }
    return new Response("not found", { status: 404 });
  });

  const port = (server.addr as Deno.NetAddr).port;
  try {
    const info: InstanceInfo = { pid: Deno.pid, port, token: "tok", startedAt: "" };
    equal(await instance.probeInstance(info), true, "server hidup harus terdeteksi");
    equal(await instance.requestOpenWindow(info), true);
    equal(opened, 1);
  } finally {
    await server.shutdown();
  }

  const dead: InstanceInfo = { pid: Deno.pid, port, token: "tok", startedAt: "" };
  equal(await instance.probeInstance(dead), false, "port mati = instance basi");
});

/* -------------------------------------------------------------------------- */
/* BG-5: daemon headless + thin client                                         */
/* -------------------------------------------------------------------------- */

Deno.test("daemon: flag --daemon dibaca dari argumen dan env (BG-5)", () => {
  equal(daemon.parseDaemonFlag(["--daemon"]), true);
  equal(daemon.parseDaemonFlag(["--daemon=true"]), true);
  equal(daemon.parseDaemonFlag(["--daemon", "--other"]), true);
  equal(daemon.parseDaemonFlag([]), false);
  equal(daemon.parseDaemonFlag(["--daemonx"]), false, "flag lain tidak boleh ikut terbaca");

  equal(daemon.daemonRequested([], "1"), true, "env LULLABY_DAEMON=1 menyalakan mode daemon");
  equal(daemon.daemonRequested([], "true"), true);
  equal(daemon.daemonRequested([], "0"), false);
  equal(daemon.daemonRequested([], null), false);
  equal(daemon.daemonRequested(["--daemon"], undefined), true);

  equal(daemon.parseSpawnDaemonFlag(["--spawn-daemon"]), true);
  equal(daemon.parseSpawnDaemonFlag(["--daemon"]), false);
});

Deno.test("daemon: spawn detached memakai flag --daemon (BG-5)", () => {
  deepEqual(
    daemon.daemonSpawnArgs(
      "/Applications/Lullaby.app/Contents/MacOS/Lullaby",
      "file:///workspace/main.ts",
    ),
    ["--daemon"],
    "binary desktop: entrypoint tertanam, cukup flag --daemon",
  );
  deepEqual(
    daemon.daemonSpawnArgs("C:\\Program Files\\Lullaby\\lullaby.exe", "file:///workspace/main.ts"),
    ["--daemon"],
  );

  const dev = daemon.daemonSpawnArgs("/usr/local/bin/deno", "file:///workspace/main.ts");
  equal(dev[0], "run", "dev: Deno.execPath() adalah binary deno, jadi perlu `deno run`");
  equal(dev[dev.length - 1], "--daemon");
  ok(dev.some((arg) => arg.endsWith("main.ts")), `skrip utama harus ikut: ${dev.join(" ")}`);
});

Deno.test("daemon: log daemon dialihkan ke berkas 0600 (BG-5)", async () => {
  const logPath = `${dataDir}/daemon-test.log`;
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  try {
    ok(daemon.installDaemonLog(logPath), "log berkas harus bisa dibuka");
    console.log("halo daemon", { runs: 2 });
    const content = await Deno.readTextFile(logPath);
    ok(content.includes("halo daemon"), `log tidak masuk berkas: ${content}`);
    ok(content.includes('{"runs":2}'), "argumen non-string diserialisasi");
    const stat = await Deno.stat(logPath);
    equal(stat.mode! & 0o777, 0o600, "berkas log ditulis mode 0600");
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
    console.debug = original.debug;
  }
});

Deno.test("daemon: instance menjawab { ok: false } dianggap tanpa window (BG-5)", async () => {
  const server = startTestServer((req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/health") return new Response(JSON.stringify({ ok: true }));
    if (pathname === instance.INSTANCE_OPEN_WINDOW_PATH && req.method === "POST") {
      // Daemon: hidup, tetapi tidak ada window yang bisa ditampilkan.
      return new Response(JSON.stringify({ ok: false, daemon: true }));
    }
    return new Response("not found", { status: 404 });
  });
  const port = (server.addr as Deno.NetAddr).port;
  try {
    const info: InstanceInfo = { pid: Deno.pid, port, token: "tok", startedAt: "", daemon: true };
    equal(await instance.probeInstance(info), true, "daemon hidup tetap terdeteksi");
    equal(
      await instance.requestOpenWindow(info),
      false,
      "jawaban { ok: false } = tidak ada window → pemanggil masuk mode thin client",
    );
  } finally {
    await server.shutdown();
  }
});

Deno.test("daemon: POST /api/instance/shutdown mematikan instance (BG-5)", async () => {
  let shuttingDown = false;
  const server = startTestServer((req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/health") return new Response(JSON.stringify({ ok: true }));
    if (pathname !== instance.INSTANCE_SHUTDOWN_PATH) {
      return new Response("not found", { status: 404 });
    }
    if (req.headers.get("x-app-token") !== "tok") {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    }
    if (req.method !== "POST") {
      return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405 });
    }
    // Server mati setelah respons terkirim (seperti `forceProcessExit()`).
    setTimeout(() => {
      shuttingDown = true;
      void server.shutdown();
    }, 10);
    return new Response(JSON.stringify({ ok: true }));
  });

  const port = (server.addr as Deno.NetAddr).port;
  const info: InstanceInfo = { pid: Deno.pid, port, token: "tok", startedAt: "", daemon: true };
  try {
    equal(
      await instance.requestShutdown({ ...info, token: "salah" }),
      false,
      "token salah → 401, daemon tidak ikut mati",
    );
    ok(await daemon.shutdownInstance(info, 2000), "daemon harus berhenti setelah shutdown");
    equal(shuttingDown, true);
    equal(await instance.probeInstance(info, 200), false, "port sudah tidak menjawab");
  } finally {
    if (!shuttingDown) await server.shutdown();
  }
});

Deno.test("daemon: window tidak dibuat/didaftarkan di mode daemon (BG-5)", () => {
  const windowSource = readSource("src/desktop/window.ts");
  const mainSource = readSource("main.ts");

  ok(
    windowSource.includes("export function setDaemonMode"),
    "main.ts menyalakan mode daemon lewat setDaemonMode()",
  );
  ok(
    windowSource.includes("export function createSecondaryWindow"),
    "thin client butuh window kedua (server milik proses lain)",
  );
  ok(
    windowSource.includes("attachWindowBindings"),
    "win.bind() per-window: binding harus didaftarkan ulang di window kedua",
  );

  const guards = windowSource.match(/if \(daemonMode\) return null;/g) ?? [];
  ok(guards.length >= 2, `window utama & thin client wajib dijaga, ditemukan ${guards.length}`);
  for (
    const fn of [
      "export function createMainWindow",
      "export function createSecondaryWindow",
    ]
  ) {
    const start = windowSource.indexOf(fn);
    ok(start > 0, `${fn} harus ada`);
    ok(
      windowSource.slice(start, start + 300).includes("if (daemonMode) return null;"),
      `${fn} wajib dijaga mode daemon sebelum membuat/mendaftarkan window`,
    );
  }
  ok(
    windowSource.includes("if (ownsInstanceFile) clearInstanceFile();"),
    "thin client tidak boleh menghapus instance.json milik daemon",
  );

  ok(mainSource.includes("setDaemonMode(true)"), "flag --daemon menyalakan mode daemon");
  ok(
    mainSource.includes("if (!DAEMON) createMainWindow("),
    "daemon melewati createMainWindow() sama sekali",
  );
  ok(
    mainSource.includes("hideDaemonStartupWindow()"),
    "daemon tetap mengadopsi+menyembunyikan window startup implisit",
  );
  ok(mainSource.includes("await bootstrap()"), "daemon tetap bootstrap (DB + rehydrate run)");
  ok(mainSource.includes("Deno.serve("), "daemon tetap melayani API");
  ok(
    mainSource.includes("INSTANCE_SHUTDOWN_PATH"),
    "POST /api/instance/shutdown didaftarkan di main.ts",
  );
  ok(mainSource.includes("attachThinClient"), "instance hidup tanpa window → thin client");
  ok(
    mainSource.includes("registerInstanceClient"),
    "thin client mendaftar ke daemon sebelum window dibuka",
  );
  ok(mainSource.includes("createSecondaryWindow"), "thin client memakai window kedua");
  ok(mainSource.includes("installDaemonLog"), "log daemon dialihkan ke berkas");
  ok(mainSource.includes("startDaemonKeepAlive"), "daemon butuh keepalive agar runtime hidup");
  ok(mainSource.includes("spawnDetachedDaemon"), "daemon di-spawn detached");
});

Deno.test("daemon: buka aplikasi desktop men-spawn daemon lalu jadi thin client", () => {
  const mainSource = readSource("main.ts");
  ok(
    mainSource.includes("isDesktopRuntime()"),
    "auto-daemon hanya di runtime desktop (tray + window)",
  );
  ok(
    mainSource.includes("spawnDaemonForAppOpen"),
    "buka app men-spawn daemon sebelum bootstrap in-process",
  );
  const autoStart = mainSource.indexOf("if (!DAEMON && isDesktopRuntime())");
  ok(autoStart > 0, "gerbang auto-daemon harus ada di main.ts");
  const autoBlock = mainSource.slice(autoStart, autoStart + 500);
  ok(autoBlock.includes("openSplashWindow()"), "BG-12: window splash tampil sebelum daemon siap");
  ok(autoBlock.includes("awaitDaemonForAppOpen(spawned)"), "proses window menunggu daemon siap");
  ok(
    autoBlock.includes("await joinLiveInstance(daemonInfo, splash)"),
    "BG-12: window splash yang sama menjadi UI daemon (thin client)",
  );
  const bootstrapAt = mainSource.indexOf("await bootstrap()");
  ok(autoStart < bootstrapAt, "spawn daemon terjadi sebelum bootstrap proses window");
  ok(
    mainSource.includes("waitForLiveInstance()"),
    "UI menunggu instance.json + /api/health milik daemon",
  );
  ok(
    mainSource.includes("stopSpawnedDaemon"),
    "daemon yang gagal siap dihentikan sebelum fallback in-process",
  );
});

Deno.test("daemon: waitForLiveInstance menunggu /api/health (auto-start)", async () => {
  equal(
    await daemon.waitForLiveInstance(250, 40),
    null,
    "tanpa instance hidup → null setelah timeout",
  );

  const server = startTestServer((req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/health") return new Response(JSON.stringify({ ok: true }));
    return new Response("not found", { status: 404 });
  });
  const port = (server.addr as Deno.NetAddr).port;
  const info: InstanceInfo = {
    pid: Deno.pid,
    port,
    token: "tok",
    startedAt: new Date().toISOString(),
    daemon: true,
  };
  try {
    setTimeout(() => instance.writeInstanceFile(info), 80);
    const ready = await daemon.waitForLiveInstance(1500, 40);
    ok(ready, "instance yang muncul belakangan harus terdeteksi");
    equal(ready?.port, port);
    equal(ready?.daemon, true);
  } finally {
    instance.clearInstanceFile();
    await server.shutdown();
  }
});

Deno.test({
  name: "background-runs: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    resetState();
    resetPolicy();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
