import { equal, ok } from "node:assert/strict";
import type { LlmProviderRow } from "../src/db/db.ts";
import type { InstanceInfo } from "../src/core/instance.ts";
import type { Run } from "../src/server/chat/types.ts";

/**
 * BG-1/BG-2/BG-3/BG-4 — run chat benar-benar jalan tanpa window terlihat.
 *
 * Yang dikunci di sini:
 * 1. `chatBackgroundMode` (`off` | `park` | `background`) + master switch lama
 *    `keepRunningOnClose` (dan override env-nya),
 * 2. `cancelAllChatRuns()` untuk menu tray "Cancel all runs",
 * 3. berkas `instance.json` (single-instance): mode 0600, isi, hapus,
 * 4. probe `/api/health` + `POST /api/instance/open-window` ke instance hidup,
 * 5. BG-4: notifikasi akhir run hanya saat window tersembunyi + mode
 *    `background` memaksa review di akhir (`forceDeferReview()`).
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const background = await import("../src/server/chat/background.ts");
const state = await import("../src/server/chat/state.ts");
const instance = await import("../src/core/instance.ts");
const paths = await import("../src/core/paths.ts");
const runStream = await import("../src/server/chat/run-stream.ts");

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
