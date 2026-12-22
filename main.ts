import { bootstrap, bootstrapBackground } from "./src/core/bootstrap.ts";
import {
  DAEMON_ENV,
  daemonRequested,
  type DaemonSpawnResult,
  installDaemonLog,
  instanceUrl,
  parseSpawnDaemonFlag,
  spawnDetachedDaemon,
  spawnDetachedThinClient,
  startDaemonKeepAlive,
  stopSpawnedDaemon,
  waitForLiveInstance,
} from "./src/core/daemon.ts";
import { startupSplashUrl } from "./src/core/splash.ts";
import {
  clearInstanceFile,
  INSTANCE_CLIENTS_PATH,
  INSTANCE_CLIENTS_SHOW_PATH,
  INSTANCE_SHUTDOWN_PATH,
  type InstanceInfo,
  probeInstance,
  readInstanceFile,
  readInstanceShowSeq,
  registerInstanceClient,
  requestOpenWindow,
  THIN_CLIENT_SHOW_POLL_MS,
  unregisterInstanceClient,
  writeInstanceFile,
} from "./src/core/instance.ts";
import {
  focusRegisteredThinClients,
  normalizeThinClientOpenPath,
  registerThinClient,
  THIN_CLIENT_OPEN_PATH_ENV,
  thinClientShowSeq,
  unregisterThinClient,
} from "./src/core/thin-clients.ts";
import { setAppAddress } from "./src/server/api-client/send.ts";
import { setDockVisible } from "./src/desktop/dock.ts";
import {
  createMainWindow,
  createSecondaryWindow,
  ensureDaemonTray,
  forceProcessExit,
  hideAppWindow,
  hideDaemonStartupWindow,
  isCurrentMainWindow,
  isDesktopRuntime,
  navigateAppWindow,
  requestAppClose,
  setBeforeProcessExit,
  setDaemonMode,
  setInstanceOwner,
  setThinClientLauncher,
  showMainWindow,
  suppressDaemonStartupWindowWebview,
  warmDaemonTray,
} from "./src/desktop/window.ts";
import { parsePanelAction } from "./src/desktop/tray-panel.ts";
import { setTrayWorkflowThinClientLauncher } from "./src/desktop/tray-workflow-actions.ts";
import { isAuthorized, json } from "./src/server/http.ts";
import { activeChatRunCount, setWindowHidden } from "./src/server/chat/background.ts";
import {
  refreshTrayChatSnapshot,
  setTrayChatLoader,
  type TrayProjectGroup,
} from "./src/server/chat/tray-snapshot.ts";
import { loadTrayChatGroups } from "./src/server/tray-chats.ts";
import { handleTrayChatsRequest } from "./src/server/routes/tray-chats.ts";
import { handleTrayWorkflowsRequest } from "./src/server/routes/tray-workflows.ts";
import { appToken } from "./src/server/session.ts";
import { handleAppTerminalRequest } from "./src/server/routes/app-terminal.ts";
import { handleBackupRequest } from "./src/server/routes/backup.ts";
import { handleChatReviewRequest } from "./src/server/routes/chat-review.ts";
import { handleChatRunRequest } from "./src/server/routes/chat-runs.ts";
import { handleChatSessionRequest } from "./src/server/routes/chat-sessions.ts";
import { handleCliSessionRequest } from "./src/server/routes/cli-sessions.ts";
import { handleChatTerminalRequest } from "./src/server/routes/chat-terminal.ts";
import { handleChatUsageRequest } from "./src/server/routes/chat-usage.ts";
import { handleDocStudioRequest } from "./src/server/routes/doc-studio.ts";
import { handleGithubPrRequest } from "./src/server/routes/github-pr.ts";
import { handleGitActionRequest } from "./src/server/routes/git-actions.ts";
import { handleGitCommitMessageRequest } from "./src/server/routes/git-commit-message.ts";
import { handleGitFileViewRequest } from "./src/server/routes/git-file-view.ts";
import { handleInlineEditRequest } from "./src/server/routes/inline-edit.ts";
import { handleLlmCatalogRequest } from "./src/server/routes/llm-catalog.ts";
import { handlePreviewRequest } from "./src/server/routes/preview.ts";
import { handleProjectContextRequest } from "./src/server/routes/project-context.ts";
import { handleReportsRequest } from "./src/server/routes/reports.ts";
import { handleTicketGraphRequest } from "./src/server/routes/ticket-graph.ts";
import { handleWorktreeRequest } from "./src/server/routes/worktrees.ts";
import { handleTemplatesRequest } from "./src/server/templates.ts";
import { handleTerminalRequest } from "./src/server/routes/terminal.ts";
import { handleTestsRequest } from "./src/server/routes/tests.ts";
import { handleWorkflowHookRequest } from "./src/server/routes/workflow-hooks.ts";
import { handleRequest as handleCoreRequest } from "./src/server/router.ts";

function envValue(name: string): string | null {
  try {
    return Deno.env.get(name) ?? null;
  } catch {
    return null;
  }
}

/**
 * BG-5: `lullaby --daemon` (atau `LULLABY_DAEMON=1`) = proses headless tanpa
 * window. Semua yang lain (bootstrap, `Deno.serve`, `instance.json`) tetap sama
 * supaya thin client menempel dengan cara yang sama seperti window biasa.
 */
const DAEMON = daemonRequested(Deno.args, envValue(DAEMON_ENV));
const SPAWN_DAEMON = parseSpawnDaemonFlag(Deno.args);

if (DAEMON) {
  setDaemonMode(true);
  // Docs tray-only: window startup implisit wajib di-hide, jangan dibiarkan
  // terlihat dan jangan sampai diadopsi `attachPanel()`.
  hideDaemonStartupWindow();
  // Docs tray-only: sembunyikan Dock sebelum tray dipasang.
  setDockVisible(false);
  // BG-7: tray daemon butuh cara membuka window, dan proses daemon tidak boleh
  // membuat window sendiri — launcher thin client disuntik dari sini (bukan
  // di-import di `desktop/window.ts`: itu menghapus tipe `Deno.BrowserWindow`
  // dari `deno check --desktop`).
  setThinClientLauncher(spawnDetachedThinClient);
  // BG-11: menu tray "Workflows" memakai launcher yang sama, tetapi dengan
  // `openPath` (mis. dialog params workflow) lewat `LULLABY_THIN_CLIENT_OPEN_PATH`.
  setTrayWorkflowThinClientLauncher(spawnDetachedThinClient);
  // BG-5: proses di-spawn `detached`, jadi stdout induknya hilang — log wajib
  // masuk berkas (`<appData>/daemon.log`) sebelum apa pun dicetak.
  installDaemonLog();
  // BG-12: ikon tray dipasang di sini — sebelum `bootstrap()` (SQLite/migrasi)
  // dan `Deno.serve()` — supaya indikator daemon langsung muncul begitu
  // aplikasi dibuka (sebelumnya baru ada setelah semuanya siap).
  warmDaemonTray();
  // BG-7: daemon tidak pernah punya window terlihat, jadi notifikasi akhir run
  // (BG-4, `shouldNotifyRunEnd()`) selalu dikirim — sama seperti window yang
  // disembunyikan ke tray.
  setWindowHidden(true);
  console.log(`Lullaby daemon start (pid ${Deno.pid})`);
}

/**
 * Spawn daemon detached lalu keluar. Hanya boleh jalan saat tidak ada instance
 * hidup: daemon baru akan keluar sendiri kalau `instance.json` masih menjawab.
 */
if (SPAWN_DAEMON && !DAEMON) {
  const current = readInstanceFile();
  if (current && (await probeInstance(current))) {
    console.log(`Lullaby sudah berjalan di proses ${current.pid}: daemon tidak di-spawn.`);
    Deno.exit(0);
  }
  if (current) clearInstanceFile();
  const spawned = spawnDetachedDaemon();
  console.log(
    spawned.pid === null
      ? `Gagal memulai daemon: ${spawned.error ?? "unknown"}`
      : `Lullaby daemon dimulai (pid ${spawned.pid}).`,
  );
  Deno.exit(spawned.pid === null ? 1 : 0);
}

/**
 * BG-5: thin client — window yang menempel ke daemon yang sudah hidup.
 *
 * Proses ini **tidak** `bootstrap()` dan **tidak** `Deno.serve`: window memuat
 * `http://127.0.0.1:<port>/` milik daemon, jadi tidak ada penulis SQLite kedua.
 * Cookie sesi ikut didapat dari respons HTML daemon (mekanisme yang sama dengan
 * window biasa), dan `instance.json` tetap milik daemon.
 */
function startThinClientShowPoll(info: InstanceInfo): void {
  let seen = -1;
  const tick = async () => {
    const seq = await readInstanceShowSeq(info);
    if (seq === null) return;
    if (seen < 0) {
      seen = seq;
      return;
    }
    if (seq > seen) {
      seen = seq;
      showMainWindow();
    }
  };
  void tick();
  setInterval(() => {
    void tick();
  }, THIN_CLIENT_SHOW_POLL_MS);
}

/**
 * BG-11: path internal yang diminta induk lewat env (mis. dialog params
 * workflow dari menu tray daemon). `null` = thin client ini window utama biasa.
 */
function requestedOpenPath(): string | null {
  return normalizeThinClientOpenPath(envValue(THIN_CLIENT_OPEN_PATH_ENV));
}

/**
 * @param openPath path internal yang harus dibuka window ini (dialog params
 *   workflow) atau `null` untuk shell aplikasi biasa.
 * @param pendingWindow BG-12: window splash yang sudah tampil sejak aplikasi
 *   dibuka; bila ada, window itu yang diarahkan ke UI daemon alih-alih membuat
 *   window baru.
 */
async function attachThinClient(
  info: InstanceInfo,
  openPath: string | null = null,
  pendingWindow: Deno.BrowserWindow | null = null,
): Promise<never> {
  const url = instanceUrl(info);
  // Guard SSRF Menu API memblok "API aplikasi sendiri"; alamatnya sekarang milik
  // daemon, bukan server proses ini.
  setAppAddress({ hostname: "127.0.0.1", port: info.port });
  setInstanceOwner(false);
  setTrayChatLoader(async () => {
    const res = await fetch(new URL("api/tray/chats", url), {
      headers: { "x-app-token": info.token },
    });
    if (!res.ok) return [];
    const data = await res.json() as { projects?: unknown } | null;
    return Array.isArray(data?.projects) ? data.projects as TrayProjectGroup[] : [];
  });
  void refreshTrayChatSnapshot();
  // BG-11: thin client yang dibuka untuk satu halaman (dialog params workflow)
  // bukan window utama, jadi tidak didaftarkan sebagai client instance —
  // `open-window` / "Show window" tetap fokus ke window utama.
  if (!openPath) {
    await registerInstanceClient(info, Deno.pid);
    setBeforeProcessExit(() => {
      void unregisterInstanceClient(info, Deno.pid);
    });
  }
  /**
   * BG-11: daemon bisa membuka thin client untuk halaman tertentu (mis. dialog
   * params workflow) lewat `LULLABY_THIN_CLIENT_OPEN_PATH`. Path dinormalisasi
   * di `normalizeThinClientOpenPath()` supaya tetap di origin aplikasi; path
   * tidak valid = buka shell aplikasi seperti biasa.
   */
  const targetUrl = openPath ? new URL(openPath, url).toString() : url;
  // BG-12: window splash sudah tampil sejak aplikasi dibuka → cukup diarahkan
  // ke UI daemon, tidak perlu window kedua.
  const win = pendingWindow ?? createSecondaryWindow({ url: targetUrl, title: "Lullaby" });
  if (pendingWindow) navigateAppWindow(pendingWindow, targetUrl);
  if (!win) {
    if (!openPath) void unregisterInstanceClient(info, Deno.pid);
    console.log(`Lullaby daemon di ${url} (runtime tanpa window: thin client dilewati).`);
    Deno.exit(0);
  }
  if (openPath) {
    /**
     * Dialog params menutup window-nya sendiri lewat binding `panelAction`
     * (`WorkflowParamsPanel` → `callPanelAction("close")`). Proses ini hanya
     * hidup untuk dialog itu, jadi selesai = keluar (bukan diparkir ke tray
     * seperti window utama).
     */
    win.bind("panelAction", (raw: unknown) => {
      const action = parsePanelAction(raw);
      if (action === "close") forceProcessExit();
      return Promise.resolve(action !== null);
    });
    win.addEventListener("close", () => {
      forceProcessExit();
    });
  }
  startThinClientShowPoll(info);
  console.log(`Lullaby thin client menempel ke daemon ${url}`);
  // Window menjaga event loop proses ini hidup; keluar lewat event `close`.
  await new Promise<void>(() => {});
  Deno.exit(0);
}

/**
 * Instance hidup: windowed → tampilkan window lama; daemon → thin client.
 * Tidak pernah kembali ke pemanggil.
 */
async function joinLiveInstance(
  info: InstanceInfo,
  pendingWindow: Deno.BrowserWindow | null = null,
): Promise<never> {
  const openPath = requestedOpenPath();
  // BG-11: thin client yang di-spawn khusus untuk satu halaman (dialog params
  // workflow) tidak boleh berhenti di "fokus window yang sudah ada" — window
  // baru harus benar-benar dibuka di path itu. Tanpa ini dialog tidak pernah
  // muncul selama window utama masih hidup.
  if (!openPath && await requestOpenWindow(info)) {
    // BG-12: instance lain sudah menampilkan window-nya; splash dilepas.
    hideAppWindow(pendingWindow);
    console.log(`Lullaby sudah berjalan di proses ${info.pid}: window-nya ditampilkan.`);
    Deno.exit(0);
  }
  return await attachThinClient(info, openPath, pendingWindow);
}

/**
 * Langkah 1 "buka aplikasi desktop": spawn daemon detached (belum menunggu
 * siap). Dipisah dari `awaitDaemonForAppOpen()` supaya window splash bisa
 * tampil di antara keduanya (BG-12).
 */
function spawnDaemonForAppOpen(): DaemonSpawnResult {
  const spawned = spawnDetachedDaemon();
  if (spawned.pid === null) {
    console.error(`Gagal memulai daemon otomatis: ${spawned.error ?? "unknown"}`);
    return spawned;
  }
  console.log(`Lullaby daemon dimulai otomatis (pid ${spawned.pid}).`);
  return spawned;
}

/**
 * Langkah 2: tunggu `/api/health` daemon yang baru di-spawn. Gagal siap →
 * hentikan daemon yatim dan biarkan pemanggil start in-process (fallback).
 */
async function awaitDaemonForAppOpen(spawned: DaemonSpawnResult): Promise<InstanceInfo | null> {
  if (spawned.pid === null) return null;
  const ready = await waitForLiveInstance();
  if (ready) return ready;
  console.error("Daemon otomatis tidak merespons: start in-process.");
  await stopSpawnedDaemon(spawned.pid);
  const leftover = readInstanceFile();
  if (leftover && !(await probeInstance(leftover))) clearInstanceFile();
  else if (leftover && (await probeInstance(leftover))) return leftover;
  return null;
}

/**
 * BG-12: window splash yang tampil **sebelum** daemon siap, supaya membuka
 * aplikasi langsung memberi umpan balik (sebelumnya layar kosong selama spawn
 * daemon + `bootstrap()`). Window yang sama dinavigasi ke UI daemon di
 * `attachThinClient()`, jadi tidak ada window kedua yang dibuat lalu dibuang.
 */
function openSplashWindow(): Deno.BrowserWindow | null {
  try {
    return createSecondaryWindow({ url: startupSplashUrl(), title: "Lullaby" });
  } catch {
    return null;
  }
}

/**
 * Single-instance (BG-3) + thin client (BG-5): instance lain mungkin masih
 * hidup — mis. window-nya baru saja disembunyikan ke tray, atau sebuah daemon
 * headless. Membuka server kedua berarti dua penulis SQLite ke `data.db` yang
 * sama.
 *
 * Pemeriksaan ini harus jalan **sebelum** `bootstrap()` (yang membuka DB).
 */
const existing = readInstanceFile();
if (existing) {
  if (await probeInstance(existing)) {
    if (DAEMON) {
      console.log(`Lullaby daemon sudah berjalan di proses ${existing.pid}: keluar.`);
      Deno.exit(0);
    }
    await joinLiveInstance(existing);
  }
  // Berkas basi (proses mati / port dipakai hal lain): hapus lalu start normal.
  clearInstanceFile();
}

/** BG-12: splash yang terlanjur dibuat bila aplikasi jatuh ke mode in-process. */
let fallbackSplash: Deno.BrowserWindow | null = null;

/**
 * Membuka aplikasi desktop men-spawn daemon otomatis. Proses ini lalu menjadi
 * thin client: menutup window tidak mematikan server/run. `deno task start`
 * (tanpa `Deno.BrowserWindow`) tetap in-process supaya UI tetap tersedia.
 *
 * BG-12: urutannya daemon di-spawn → window splash tampil → tunggu
 * `/api/health` → window yang sama diarahkan ke UI daemon. Menunggu daemon
 * dulu (perilaku lama) membuat layar kosong beberapa detik setelah aplikasi
 * dibuka.
 */
if (!DAEMON && isDesktopRuntime()) {
  const spawned = spawnDaemonForAppOpen();
  const splash = spawned.pid === null ? null : openSplashWindow();
  const daemonInfo = await awaitDaemonForAppOpen(spawned);
  if (daemonInfo) await joinLiveInstance(daemonInfo, splash);
  // Fallback in-process: `createMainWindow()` di bawah membuka window
  // sebenarnya; splash baru disembunyikan setelah itu (lihat di bawah).
  fallbackSplash = splash;
}

await bootstrap();
setTrayChatLoader(loadTrayChatGroups);
void refreshTrayChatSnapshot();

function thinClientPidAlive(pid: number): boolean {
  try {
    Deno.kill(pid, "SIGCONT");
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not found|ESRCH|no such process|tidak/i.test(message)) return false;
    return true;
  }
}

async function readClientPid(req: Request): Promise<number | null> {
  try {
    const data = await req.json() as { pid?: unknown } | null;
    const pid = data?.pid;
    if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return null;
    if (pid === Deno.pid) return null;
    return pid;
  } catch {
    return null;
  }
}

function listenOptions(): Deno.ServeTcpOptions {
  const raw = Deno.env.get("DENO_SERVE_ADDRESS");
  if (raw) {
    const idx = raw.lastIndexOf(":");
    const port = Number(raw.slice(idx + 1));
    if (Number.isFinite(port) && port > 0) {
      return { hostname: "127.0.0.1", port };
    }
  }
  return { hostname: "127.0.0.1" };
}

const opts = listenOptions();
// BG-5: daemon headless — tidak ada window sama sekali, bukan window tersembunyi.
if (!DAEMON) createMainWindow({ title: "Lullaby" });
// BG-12: fallback in-process — splash yang tidak dipakai window utama
// disembunyikan (bukan ditutup). Bila `createMainWindow()` memakai ulang window
// splash, ia dibiarkan terlihat.
if (fallbackSplash && !isCurrentMainWindow(fallbackSplash)) hideAppWindow(fallbackSplash);

function text(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/plain" } });
}

/**
 * BG-5: satu titik mematikan proses ini (daemon maupun window). `force=1` dan
 * `POST /api/instance/shutdown` sama-sama berakhir di sini: `forceProcessExit()`
 * menghapus `instance.json` lalu `Deno.exit(0)`.
 */
function shutDownProcess(reason: string): void {
  console.log("shutdown", {
    reason,
    pid: Deno.pid,
    daemon: DAEMON,
    activeRuns: activeChatRunCount(),
  });
  forceProcessExit();
}

const server = Deno.serve(
  opts,
  async (req) => {
    // Frameless close workaround: never win.close() — HTTP /quit → Deno.exit(0).
    // REL-3: selama ada run chat yang berjalan, `/quit` memarkir window dulu
    // (minimize/hide) supaya run bisa selesai. Pakai `?force=1` untuk keluar
    // sekarang juga (dipakai tombol "Quit anyway").
    const url = new URL(req.url);
    const { pathname } = url;
    if (pathname === "/quit" && (req.method === "GET" || req.method === "POST")) {
      const force = ["1", "true", "yes"].includes(
        (url.searchParams.get("force") ?? "").toLowerCase(),
      );
      // BG-5: daemon tidak punya window untuk diparkir. `/quit` biasa dibiarkan
      // hidup supaya menutup window tidak mematikan run; `?force=1` (tombol
      // "Keluar sekarang") tetap mematikan daemon.
      if (DAEMON) {
        if (force) {
          shutDownProcess("quit?force=1");
          return text("Stopping daemon...");
        }
        return text("Daemon is running in the background (POST /api/instance/shutdown to stop).");
      }
      const parked = requestAppClose({ force });
      return text(parked ? "Running in background..." : "Closing...");
    }

    // BG-3: dipakai proses kedua (instance.json) untuk meminta instance ini
    // menampilkan window yang mungkin sedang disembunyikan ke tray.
    // BG-5: daemon tanpa thin client hidup menjawab `{ ok: false }`; pemanggil
    // memakai jawaban itu untuk beralih ke mode thin client. Bila window sudah
    // ada, daemon meminta client itu fokus dan menjawab `{ ok: true }`.
    if (pathname === "/api/instance/open-window") {
      if (req.method.toUpperCase() !== "POST") {
        return json({ error: "method_not_allowed" }, 405);
      }
      if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
      if (DAEMON) {
        const focused = focusRegisteredThinClients(thinClientPidAlive);
        return json({ ok: focused, daemon: true });
      }
      return json({ ok: showMainWindow(), daemon: DAEMON });
    }

    if (pathname === INSTANCE_CLIENTS_PATH) {
      const method = req.method.toUpperCase();
      if (method !== "POST" && method !== "DELETE") {
        return json({ error: "method_not_allowed" }, 405);
      }
      if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
      const pid = await readClientPid(req);
      if (pid === null) return json({ error: "invalid_pid" }, 400);
      if (method === "POST") registerThinClient(pid);
      else unregisterThinClient(pid);
      return json({ ok: true, pid });
    }

    if (pathname === INSTANCE_CLIENTS_SHOW_PATH) {
      if (req.method.toUpperCase() !== "GET") {
        return json({ error: "method_not_allowed" }, 405);
      }
      if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
      return json({ seq: thinClientShowSeq() });
    }

    // BG-5: satu-satunya jalan resmi mematikan daemon (auth `x-app-token`).
    // Dipanggil thin client / skrip, bukan oleh menutup window.
    if (pathname === INSTANCE_SHUTDOWN_PATH) {
      if (req.method.toUpperCase() !== "POST") {
        return json({ error: "method_not_allowed" }, 405);
      }
      if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
      shutDownProcess("api/instance/shutdown");
      return json({ ok: true, pid: Deno.pid, daemon: DAEMON });
    }

    // PREVIEW-01: `/preview/<projectId>/<path>` menyajikan aset workspace apa
    // adanya (bukan JSON) supaya `<iframe>` bisa memuat HTML + aset relatifnya.
    // Didaftarkan **sebelum** router inti agar tidak tertelan SPA fallback
    // `serveAsset()`; sengaja di luar prefix `/api` karena bukan JSON API.
    //
    // LLM-CATALOG: `/api/llm/catalog[/:providerId]` juga didaftarkan di sini
    // supaya `router.ts` (yang memetakan `/api/llm/:id`) tidak perlu diubah.
    //
    // REPORTS: `/api/reports/timeline` + `/api/reports/daily` (timeline aktivitas
    // & sleep report) mengikuti pola yang sama.
    //
    // GIT-FILE-VIEW (VSX-8): dua sisi isi file + `git diff --unified=0` untuk
    // diff editor Monaco (tab Git) dan gutter editor.
    //
    // GITHUB-PR (PROD-4): `/api/projects/:id/github/pull-request` — buat PR dari
    // tombol "Buat PR" (tab Git + tab Review) dan baca status/checks PR.
    //
    // GIT-SUGGEST: `/api/projects/:id/git/commit-message` — saran pesan commit
    // dari diff (LLM) untuk form commit di tab Git.
    //
    // TEMPLATES (PROD-7): `GET /api/templates` + `POST /api/projects/from-template`
    // (juga `POST /api/projects` yang membawa `templateId`).
    //
    // TICKET-GRAPH (PROD-8): `GET /api/projects/:id/ticket-graph` (node/edge
    // dependensi + jalur kritis) dan `POST /api/projects/:id/ticket-breakdown`
    // (PRD → epic/story dalam satu batch transaksional).
    //
    // INLINE EDIT (NEXT-5): `POST /api/projects/:id/inline-edit` — edit kode
    // inline (`Cmd/Ctrl+K`) + Quick Fix dari panel Problems. Hasilnya masuk
    // antrean Review yang sudah ada (`/api/chat/change-all`), bukan tulis
    // langsung ke disk.
    //
    // APP-TERMINAL: `/api/app-terminal` (WS) + `/api/app-terminals[/:id]` +
    // `/api/settings/app-terminal` — sesi terminal milik aplikasi (tanpa project),
    // dimatikan kecuali sakelar `app_terminal_enabled` aktif.
    //
    // CHAT-SESSIONS: `POST /api/projects/:id/chat/sessions/bulk-delete` — hapus
    // beberapa sesi chat sekaligus (dialog "Kelola sesi" di chat).
    //
    // TRAY-WORKFLOWS (BG-10): `GET /api/tray/workflows` — daftar workflow per
    // project (beserta params) untuk popover panel tray di bawah ikon tray.
    //
    // TESTS (NEXT-14): `/api/projects/:id/tests[/run|/cancel]` — Test Explorer
    // (deteksi runner workspace + jalankan/hentikan test, output lewat SSE).
    //
    // WORKTREES (NEXT-6): `/api/projects/:id/worktrees[/diff|/merge|/discard]` —
    // Build paralel di git worktree terisolasi (`{appDataDir}/agent-worktrees`).
    //
    // WORKFLOW-HOOKS (NEXT-11): `POST /api/hooks/workflows/:projectId/:slug`
    // (trigger webhook, auth token per workflow) + `GET .../webhook` (info URL)
    // dan `POST .../webhook-secret` (rotate secret). Didaftarkan sebelum router
    // inti supaya path `/webhook` tidak tertelan handler workflow lain.
    return (await handleWorkflowHookRequest(req)) ??
      (await handleTrayWorkflowsRequest(req)) ??
      (await handleWorktreeRequest(req)) ??
      (await handleTrayChatsRequest(req)) ??
      (await handleChatSessionRequest(req)) ??
      (await handleCliSessionRequest(req)) ??
      (await handleChatTerminalRequest(req)) ??
      (await handleChatUsageRequest(req)) ??
      (await handleChatRunRequest(req)) ??
      (await handleChatReviewRequest(req)) ??
      (await handleProjectContextRequest(req)) ??
      (await handleDocStudioRequest(req)) ??
      (await handleTerminalRequest(req)) ??
      (await handleTestsRequest(req)) ??
      (await handleAppTerminalRequest(req)) ??
      (await handleBackupRequest(req)) ??
      (await handleGitCommitMessageRequest(req)) ??
      (await handleInlineEditRequest(req)) ??
      (await handleGitActionRequest(req)) ??
      (await handleGitFileViewRequest(req)) ??
      (await handleGithubPrRequest(req)) ??
      (await handlePreviewRequest(req)) ??
      (await handleLlmCatalogRequest(req)) ??
      (await handleReportsRequest(req)) ??
      (await handleTicketGraphRequest(req)) ??
      (await handleTemplatesRequest(req)) ??
      await handleCoreRequest(req);
  },
);

// Guard SSRF (LOCAL-7AD9D7): API aplikasi sendiri selalu diblok sebagai target.
if (server.addr.transport === "tcp") {
  setAppAddress({ hostname: server.addr.hostname, port: server.addr.port });
  // BG-3: penanda instance untuk proses berikutnya (dihapus saat exit).
  const info: InstanceInfo = {
    pid: Deno.pid,
    port: server.addr.port,
    token: appToken(),
    startedAt: new Date().toISOString(),
    ...(DAEMON ? { daemon: true } : {}),
  };
  writeInstanceFile(info);
  // BG-5: daemon tidak punya window/tray yang menjaga runtime tetap hidup;
  // timer keepalive menahan event loop sekaligus memulihkan `instance.json`.
  // BG-7: tray daemon (Show window / Cancel all runs / Quit) dipasang di sini —
  // best-effort: tanpa `Deno.Tray` daemon tetap hidup tanpa indikator visual.
  if (DAEMON) {
    suppressDaemonStartupWindowWebview();
    startDaemonKeepAlive(info);
    void ensureDaemonTray();
    // Dock sudah disembunyikan di blok DAEMON; catat ulang setelah listen.
    console.log("daemon: ikon Dock disembunyikan", { ok: setDockVisible(false) });
  }
}
bootstrapBackground();

console.log(
  DAEMON
    ? `Lullaby daemon listening on 127.0.0.1:${opts.port ?? "(auto)"} (pid ${Deno.pid})`
    : `Lullaby listening on 127.0.0.1:${opts.port ?? "(auto)"}`,
);
