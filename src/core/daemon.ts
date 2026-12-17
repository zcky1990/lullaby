/**
 * Mode daemon headless (BG-5).
 *
 * BG-1…BG-4 membuat run chat tetap hidup saat window **disembunyikan**
 * (minimize/hide + tray) — tetapi prosesnya tetap proses yang sama dengan
 * window. Begitu pengguna Quit dari tray, `POST /quit?force=1`, atau Cmd+Q,
 * run ikut mati.
 *
 * BG-5 memisahkan keduanya:
 *
 * - `lullaby --daemon` menjalankan `bootstrap()` + `Deno.serve` +
 *   `instance.json` **tanpa** `createMainWindow()` (lihat `main.ts`),
 * - proses window menjadi thin client: tidak listen apa pun, hanya membuka
 *   window yang memuat `http://127.0.0.1:<port>` milik daemon
 *   (`createSecondaryWindow({ url })` di `src/desktop/window.ts`),
 * - menutup window = thin client keluar; daemon + run chat tetap hidup,
 * - daemon dimatikan lewat `POST /api/instance/shutdown` (auth `x-app-token`).
 *
 * Modul ini sengaja **murni** (tanpa `Deno.BrowserWindow`): flag parsing, spawn
 * detached, log berkas, dan helper probe bisa diuji dengan `deno test` biasa.
 */

import { fileURLToPath } from "node:url";
import {
  type InstanceInfo,
  probeInstance,
  readInstanceFile,
  requestShutdown,
  writeInstanceFile,
} from "./instance.ts";
import { daemonLogPath } from "./paths.ts";
import { thinClientOpenPathEnv } from "./thin-clients.ts";

/** Flag CLI untuk menjalankan proses sebagai daemon headless. */
export const DAEMON_FLAG = "--daemon";
/** Flag CLI untuk men-spawn daemon detached lalu keluar (dipakai skrip/launcher). */
export const SPAWN_DAEMON_FLAG = "--spawn-daemon";
/** Override env supaya daemon bisa dijalankan tanpa flag CLI. */
export const DAEMON_ENV = "LULLABY_DAEMON";

/** Jeda keepalive daemon (runtime tanpa window wajib punya async work hidup). */
export const DAEMON_KEEPALIVE_MS = 30_000;
/** Berapa lama menunggu daemon benar-benar berhenti setelah shutdown. */
export const INSTANCE_SHUTDOWN_WAIT_MS = 2500;
/** Berapa lama UI menunggu daemon yang baru di-spawn sampai `/api/health` menjawab. */
export const DAEMON_READY_WAIT_MS = 20_000;
export const DAEMON_READY_POLL_MS = 120;
/** Log daemon diputar (rename ke `.1`) setelah melewati batas ini. */
export const MAX_DAEMON_LOG_BYTES = 2 * 1024 * 1024;

const TRUE_WORDS = new Set(["1", "true", "yes", "on", "enabled"]);

/** `true` bila argumen proses memuat `--daemon` (atau `--daemon=true`). */
export function parseDaemonFlag(args: readonly string[]): boolean {
  return args.some((arg) => {
    const value = arg.trim().toLowerCase();
    return value === DAEMON_FLAG || value === "--daemon=true" || value === "--daemon=1";
  });
}

/** `true` bila argumen proses memuat `--spawn-daemon`. */
export function parseSpawnDaemonFlag(args: readonly string[]): boolean {
  return args.some((arg) => arg.trim().toLowerCase() === SPAWN_DAEMON_FLAG);
}

/**
 * Mode daemon diminta lewat flag CLI **atau** env `LULLABY_DAEMON=1`.
 * `env` diterima sebagai parameter supaya bisa diuji tanpa menyentuh proses.
 */
export function daemonRequested(args: readonly string[], env?: string | null): boolean {
  if (parseDaemonFlag(args)) return true;
  return TRUE_WORDS.has((env ?? "").trim().toLowerCase());
}

/**
 * Argumen `Deno.Command` untuk **thin client**: proses window yang menempel ke
 * instance yang sudah hidup (BG-7, dipakai menu tray daemon "Show window").
 *
 * - Binary desktop (`Lullaby`, `laufey_webview`): entrypoint tertanam, jadi
 *   tanpa argumen (`[]`) — window terbuka seperti aplikasi biasa lalu
 *   menemukan daemon hidup dan menjadi thin client (`main.ts`).
 * - `deno desktop --hmr`: `Deno.execPath()` adalah `laufey_webview` dan
 *   `Deno.args` memuat `--runtime <dylib>`; argumen itu wajib diteruskan.
 * - Dev (`deno run main.ts`): `Deno.execPath()` adalah binary `deno`, sehingga
 *   skrip utama + izinnya harus disebut ulang.
 */
export function thinClientSpawnArgs(
  execPath: string,
  mainModule: string,
  runtimeArgs: readonly string[] = [],
): string[] {
  const base = execPath.split(/[\\/]/).pop() ?? execPath;
  if (/^deno(\.exe)?$/i.test(base)) {
    const script = mainModule.startsWith("file:") ? fileURLToPath(mainModule) : mainModule;
    return ["run", "-A", script];
  }
  // `deno desktop --hmr` menjalankan `laufey_webview --runtime <dylib>`. Spawn
  // tanpa `--runtime` membuka runtime kosong, bukan window Lullaby.
  const runtimeAt = runtimeArgs.findIndex((arg) => arg === "--runtime");
  const dylib = runtimeAt >= 0 ? runtimeArgs[runtimeAt + 1] : undefined;
  if (dylib && !dylib.startsWith("-")) return ["--runtime", dylib];
  return [];
}

/**
 * Argumen `Deno.Command` untuk menjalankan daemon = argumen thin client +
 * `--daemon` (satu sumber, supaya keduanya tidak pernah berbeda soal entrypoint).
 */
export function daemonSpawnArgs(
  execPath: string,
  mainModule: string,
  runtimeArgs: readonly string[] = [],
): string[] {
  return [...thinClientSpawnArgs(execPath, mainModule, runtimeArgs), DAEMON_FLAG];
}

export interface DaemonSpawnResult {
  pid: number | null;
  error?: string;
}

function rotateLog(path: string): void {
  try {
    const stat = Deno.statSync(path);
    if (stat.size < MAX_DAEMON_LOG_BYTES) return;
  } catch {
    return; // berkas belum ada
  }
  try {
    Deno.removeSync(`${path}.1`);
  } catch {
    // belum ada log lama
  }
  try {
    Deno.renameSync(path, `${path}.1`);
  } catch {
    // gagal memutar: lanjut append ke berkas yang sama
  }
}

/**
 * Spawn proses detached (induk langsung keluar): stdin/stdout/stderr `null`
 * karena tidak ada yang membaca keluarannya.
 *
 * BG-11: `env` hanya berisi tambahan (mis. `LULLABY_THIN_CLIENT_OPEN_PATH`);
 * `Deno.Command` tetap mewarisi environment induk (`clearEnv` default `false`).
 */
function spawnDetached(args: string[], env?: Record<string, string>): DaemonSpawnResult {
  try {
    const child = new Deno.Command(Deno.execPath(), {
      args,
      stdin: "null",
      stdout: "null",
      stderr: "null",
      detached: true,
      ...(env && Object.keys(env).length > 0 ? { env } : {}),
    }).spawn();
    child.unref();
    return { pid: child.pid };
  } catch (error) {
    return { pid: null, error: (error as Error).message };
  }
}

/**
 * Spawn daemon detached:
 * `new Deno.Command(Deno.execPath(), { args: ["--daemon"], detached: true })`.
 *
 * stdout/stderr `null` karena induknya langsung keluar; daemon menulis lognya
 * sendiri ke `<appData>/daemon.log` lewat `installDaemonLog()`.
 */
export function spawnDetachedDaemon(options: { args?: string[] } = {}): DaemonSpawnResult {
  return spawnDetached(
    options.args ?? daemonSpawnArgs(Deno.execPath(), Deno.mainModule, Deno.args),
  );
}

/**
 * BG-7: buka window thin client dari proses daemon (menu tray "Show window").
 *
 * Daemon tidak boleh membuat window sendiri (`createMainWindow()` /
 * `createSecondaryWindow()` menolak di mode daemon), jadi window dibuka sebagai
 * proses terpisah yang menempel ke `http://127.0.0.1:<port>` milik daemon.
 *
 * BG-11: `openPath` (mis. `/panel/workflow-params?projectId=…&slug=…`) dikirim
 * lewat env `LULLABY_THIN_CLIENT_OPEN_PATH` setelah dinormalisasi
 * (`normalizeThinClientOpenPath()`): path tidak aman = diabaikan, thin client
 * terbuka seperti biasa.
 */
export function spawnDetachedThinClient(
  options: { args?: string[]; openPath?: string } = {},
): DaemonSpawnResult {
  return spawnDetached(
    options.args ?? thinClientSpawnArgs(Deno.execPath(), Deno.mainModule, Deno.args),
    thinClientOpenPathEnv(options.openPath),
  );
}

function formatLogArg(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Alihkan `console.*` ke berkas log daemon.
 *
 * Wajib di mode daemon: proses di-spawn `detached`, jadi stdout induknya hilang
 * (atau menunjuk `/dev/null`) dan seluruh jejak run/workflow ikut lenyap.
 * `src/core/logger.ts` memakai `console.log`/`console.error` tepat saat emit,
 * jadi penimpaan ini juga menangkap `log.info()` dkk.
 *
 * Best-effort: gagal membuka berkas → `false` dan console tetap apa adanya.
 */
export function installDaemonLog(path = daemonLogPath()): boolean {
  try {
    rotateLog(path);
    const file = Deno.openSync(path, { create: true, append: true, write: true, mode: 0o600 });
    const encoder = new TextEncoder();
    const write = (level: string, args: unknown[]) => {
      const line = `[${new Date().toISOString()}] ${level} ${args.map(formatLogArg).join(" ")}\n`;
      try {
        file.writeSync(encoder.encode(line));
      } catch {
        // disk penuh / berkas dipindah: log tidak boleh menjatuhkan proses
      }
    };
    console.log = (...args: unknown[]) => write("INFO", args);
    console.warn = (...args: unknown[]) => write("WARN", args);
    console.error = (...args: unknown[]) => write("ERROR", args);
    console.debug = (...args: unknown[]) => write("DEBUG", args);
    return true;
  } catch {
    return false;
  }
}

/** URL loopback milik instance (dipakai thin client untuk memuat UI daemon). */
export function instanceUrl(info: InstanceInfo): string {
  return `http://127.0.0.1:${info.port}/`;
}

/**
 * Tunggu instance hidup setelah daemon di-spawn (`instance.json` + `/api/health`).
 * Dipakai proses window saat membuka aplikasi: daemon dulu, baru thin client.
 */
export async function waitForLiveInstance(
  timeoutMs = DAEMON_READY_WAIT_MS,
  pollMs = DAEMON_READY_POLL_MS,
): Promise<InstanceInfo | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const info = readInstanceFile();
    if (info && (await probeInstance(info))) return info;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  const info = readInstanceFile();
  if (info && (await probeInstance(info))) return info;
  return null;
}

function spawnedProcessAlive(pid: number): boolean {
  try {
    Deno.kill(pid, "SIGCONT");
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not found|ESRCH|no such process|tidak/i.test(message)) return false;
    return true;
  }
}

/**
 * Hentikan daemon yang gagal siap supaya fallback in-process tidak menulis
 * SQLite bersamaan. Best-effort: SIGTERM, lalu SIGKILL bila masih hidup.
 */
export async function stopSpawnedDaemon(pid: number | null): Promise<void> {
  if (pid === null) return;
  try {
    Deno.kill(pid, "SIGTERM");
  } catch {
    // sudah mati / tidak bisa disinyal
  }
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && spawnedProcessAlive(pid)) {
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  if (spawnedProcessAlive(pid)) {
    try {
      Deno.kill(pid, "SIGKILL");
    } catch {
      // ignore
    }
  }
}

/**
 * Timer keepalive daemon.
 *
 * Dua tugas: menjaga runtime tetap hidup (proses tanpa window dan tanpa async
 * work akan keluar sendiri) dan memulihkan `instance.json` bila berkasnya
 * hilang/terhapus sementara daemon masih melayani.
 */
export function startDaemonKeepAlive(
  info: InstanceInfo,
  intervalMs = DAEMON_KEEPALIVE_MS,
): () => void {
  const timer = setInterval(() => {
    const current = readInstanceFile();
    if (!current || current.pid !== info.pid || current.port !== info.port) {
      writeInstanceFile(info);
    }
  }, intervalMs);
  return () => clearInterval(timer);
}

/**
 * Matikan instance lalu **tunggu** sampai benar-benar berhenti (`/api/health`
 * berhenti menjawab). Dipakai thin client / skrip: `POST /api/instance/shutdown`
 * saja tidak cukup karena respons bisa hilang saat server menutup koneksi.
 */
export async function shutdownInstance(
  info: InstanceInfo,
  waitMs = INSTANCE_SHUTDOWN_WAIT_MS,
): Promise<boolean> {
  await requestShutdown(info);
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (!(await probeInstance(info, 250))) return true;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return false;
}
