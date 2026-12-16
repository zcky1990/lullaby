import { join } from "node:path";

export function appDataDir(): string {
  const override = Deno.env.get("RND_APP_DATA_DIR")?.trim();
  if (override) return override;

  const home = Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE") ?? Deno.cwd();
  switch (Deno.build.os) {
    case "darwin":
      return join(home, "Library", "Application Support", "Lullaby");
    case "windows":
      return join(Deno.env.get("APPDATA") ?? home, "Lullaby");
    default:
      return join(
        Deno.env.get("XDG_DATA_HOME") ?? join(home, ".local", "share"),
        "lullaby",
      );
  }
}

/** Pre-rebrand location; used once to migrate existing installs. */
function legacyAppDataDir(): string | null {
  if (Deno.env.get("RND_APP_DATA_DIR")?.trim()) return null;
  const home = Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE") ?? Deno.cwd();
  switch (Deno.build.os) {
    case "darwin":
      return join(home, "Library", "Application Support", "RND Workflow");
    case "windows":
      return join(Deno.env.get("APPDATA") ?? home, "RND Workflow");
    default:
      return join(
        Deno.env.get("XDG_DATA_HOME") ?? join(home, ".local", "share"),
        "rnd-workflow",
      );
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}

async function migrateLegacyAppData(dir: string): Promise<void> {
  const legacy = legacyAppDataDir();
  if (!legacy || legacy === dir) return;
  if (await exists(join(dir, "data.db"))) return;
  if (!(await exists(join(legacy, "data.db")))) return;

  if (!(await exists(dir))) {
    try {
      await Deno.rename(legacy, dir);
      return;
    } catch {
      // fall through
    }
  }

  await Deno.mkdir(dir, { recursive: true });
  try {
    await Deno.rename(join(legacy, "data.db"), join(dir, "data.db"));
  } catch {
    try {
      await Deno.copyFile(join(legacy, "data.db"), join(dir, "data.db"));
    } catch {
      // leave legacy in place
    }
  }
}

export async function ensureAppDataDir(): Promise<string> {
  const dir = appDataDir();
  await migrateLegacyAppData(dir);
  await Deno.mkdir(dir, { recursive: true });
  return dir;
}

export function dbPath(): string {
  return join(appDataDir(), "data.db");
}

export function configPath(): string {
  return join(appDataDir(), "config.json");
}

/**
 * Geometri window desktop terakhir (LOCAL-C7E1A4).
 *
 * `Deno.BrowserWindow` tidak menyimpan ukuran/posisi antar-run, jadi aplikasi
 * yang menyimpannya sendiri di sini. Berkas terpisah dari `config.json` supaya
 * menulis geometri tidak pernah menimpa konfigurasi pengguna.
 * Lihat `src/desktop/window-state.ts` untuk normalisasi dan batas nilainya.
 */
export function windowStatePath(): string {
  return join(appDataDir(), "window.json");
}

/**
 * Penanda instance yang sedang berjalan (BG-3, single-instance).
 *
 * Isinya `{ pid, port, token, startedAt }`; `main.ts` menolak membuka server
 * kedua bila instance di berkas ini masih hidup. Berkas memuat token sesi,
 * jadi ditulis dengan mode 0600 (lihat `src/core/instance.ts`).
 */
export function instancePath(): string {
  return join(appDataDir(), "instance.json");
}

/**
 * Berkas log daemon headless (BG-5).
 *
 * Daemon di-spawn `detached` (induknya langsung keluar) sehingga stdout/stderr
 * tidak punya tujuan; semua `console.*` dialihkan ke berkas ini oleh
 * `src/core/daemon.ts`. Dipisah dari `data.db` dan ditulis mode 0600.
 */
export function daemonLogPath(): string {
  return join(appDataDir(), "daemon.log");
}

/**
 * cwd untuk sesi terminal milik aplikasi (tanpa project).
 *
 * Sesi project memakai `projects.workspace_path`; sesi aplikasi tidak punya
 * project, jadi shell dijalankan di direktori home pengguna (fallback ke
 * `appDataDir()` bila `HOME`/`USERPROFILE` tidak tersedia).
 */
export function appTerminalCwd(): string {
  const home = Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE");
  return home?.trim() || appDataDir();
}
