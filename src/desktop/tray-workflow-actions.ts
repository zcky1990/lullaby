/**
 * BG-11: aksi menu tray native untuk workflow.
 *
 * Dipanggil `handleTrayMenuAction()` (window mode `background`) dan
 * `handleDaemonTrayAction()` (daemon headless) di `src/desktop/window.ts`
 * lewat `isTrayWorkflowMenuId(id)` → `handleTrayWorkflowAction(id, …)`.
 *
 * Dua jalur, sesuai kontrak data BG-10 (`src/desktop/tray-workflows.ts`):
 *
 * - `requiresParams === false` → `POST /api/projects/:id/workflows/:slug/run`
 *   langsung (HTTP + `x-app-token` dari `instance.json`), jadi tetap jalan di
 *   thin client maupun daemon yang tidak punya DB sendiri.
 * - `requiresParams === true` → halaman `/panel/workflow-params?projectId=…&slug=…`:
 *   window frameless kecil (`workflow-params-window.ts`) pada proses yang punya
 *   window, atau thin client dengan `LULLABY_THIN_CLIENT_OPEN_PATH` pada daemon
 *   (launcher disuntik `main.ts` lewat `setTrayWorkflowThinClientLauncher()` —
 *   sama seperti `setThinClientLauncher()` untuk "Show window").
 */
import {
  findTrayWorkflowItem,
  parseTrayWorkflowMenuId,
  trayWorkflowParamsPath,
  trayWorkflowRunUrl,
  trayWorkflowUrl,
} from "./tray-workflow-menu.ts";
import {
  refreshTrayWorkflowSnapshot,
  trayWorkflowSnapshot,
  type TrayWorkflowTarget,
  trayWorkflowTarget,
} from "./tray-workflow-source.ts";
import type { TrayWorkflowGroup, TrayWorkflowItem } from "./tray-workflows.ts";
import { openWorkflowParamsWindow } from "./workflow-params-window.ts";

/**
 * Router aksi menu tray (`window.ts`) meng-import `isTrayWorkflowMenuId` dan
 * `handleTrayWorkflowAction` dari modul ini, jadi guard id di-re-export di sini
 * (definisinya tetap satu tempat: `tray-workflow-menu.ts`).
 */
export { isTrayWorkflowMenuId } from "./tray-workflow-menu.ts";

/**
 * Launcher thin client (BG-7) yang menerima `openPath`, disuntik `main.ts`.
 * Sengaja tidak di-import langsung dari `../core/daemon.ts`: modul itu menarik
 * `node:url` yang menghapus tipe `Deno.BrowserWindow` dari graf `window.ts`.
 */
export type TrayWorkflowThinClientLauncher = (
  options?: { openPath?: string },
) => { pid: number | null; error?: string };

let thinClientLauncher: TrayWorkflowThinClientLauncher | null = null;

export function setTrayWorkflowThinClientLauncher(
  launcher: TrayWorkflowThinClientLauncher,
): void {
  thinClientLauncher = launcher;
}

/** Dependensi yang bisa ditukar di test (default: runtime sungguhan). */
export interface TrayWorkflowActionDeps {
  target?: () => TrayWorkflowTarget | null;
  fetch?: typeof fetch;
  groups?: () => readonly TrayWorkflowGroup[];
  openWindow?: (url: string) => boolean;
  launchThinClient?: TrayWorkflowThinClientLauncher;
}

export interface TrayWorkflowActionOptions {
  /**
   * `true` = proses ini boleh membuat window sendiri (window mode
   * `background`). `false` = daemon headless: dialog params dibuka thin client.
   */
  allowWindow: boolean;
}

function snapshotOf(deps: TrayWorkflowActionDeps): readonly TrayWorkflowGroup[] {
  return (deps.groups ?? trayWorkflowSnapshot)();
}

async function resolveWorkflowItem(
  id: unknown,
  deps: TrayWorkflowActionDeps,
): Promise<TrayWorkflowItem | null> {
  const ref = parseTrayWorkflowMenuId(id);
  if (!ref) return null;
  const cached = findTrayWorkflowItem(snapshotOf(deps), ref);
  if (cached) return cached;
  // Menu bisa saja disusun sebelum snapshot pertama selesai: segarkan sekali.
  await refreshTrayWorkflowSnapshot({ target: deps.target, fetch: deps.fetch });
  return findTrayWorkflowItem(snapshotOf(deps), ref);
}

/** Jalankan workflow tanpa params (`POST …/workflows/:slug/run`). */
export async function runTrayWorkflow(
  item: TrayWorkflowItem,
  target: TrayWorkflowTarget,
  deps: TrayWorkflowActionDeps = {},
): Promise<boolean> {
  const url = trayWorkflowRunUrl(target.baseUrl, item);
  if (!url) return false;
  try {
    const res = await (deps.fetch ?? fetch)(url, {
      method: "POST",
      headers: { "x-app-token": target.token, "content-type": "application/json" },
      body: "{}",
    });
    try {
      await res.body?.cancel();
    } catch {
      // body sudah dibuang / tidak ada
    }
    if (!res.ok) {
      console.warn("gagal menjalankan workflow dari tray", { slug: item.slug, status: res.status });
    }
    return res.ok;
  } catch (error) {
    console.error("gagal menjalankan workflow dari tray", {
      slug: item.slug,
      error: (error as Error).message,
    });
    return false;
  }
}

/** Buka dialog params: window frameless (proses ber-window) atau thin client. */
function openParamsDialog(
  item: TrayWorkflowItem,
  target: TrayWorkflowTarget,
  options: TrayWorkflowActionOptions,
  deps: TrayWorkflowActionDeps,
): boolean {
  const path = trayWorkflowParamsPath(item);
  if (options.allowWindow) {
    const url = trayWorkflowUrl(target.baseUrl, path);
    if (url) {
      const open = deps.openWindow ??
        ((target: string) => openWorkflowParamsWindow({ url: target }));
      if (open(url)) return true;
    }
  }
  const launch = deps.launchThinClient ?? thinClientLauncher;
  if (!launch) {
    console.error("launcher thin client belum disuntik (setTrayWorkflowThinClientLauncher)");
    return false;
  }
  const spawned = launch({ openPath: path });
  if (spawned.pid === null) {
    console.error("gagal membuka dialog params workflow", { error: spawned.error });
    return false;
  }
  console.log("dialog params workflow dibuka di thin client", {
    pid: spawned.pid,
    slug: item.slug,
  });
  return true;
}

/**
 * Tangani id item menu `workflow::<projectId>::<slug>`.
 * `false` = id bukan workflow / workflow tidak ditemukan / aksi gagal.
 */
export async function handleTrayWorkflowAction(
  id: unknown,
  options: TrayWorkflowActionOptions,
  deps: TrayWorkflowActionDeps = {},
): Promise<boolean> {
  const item = await resolveWorkflowItem(id, deps);
  if (!item) return false;
  const target = (deps.target ?? trayWorkflowTarget)();
  if (!target) {
    console.error("instance.json belum ada: workflow tray tidak bisa dijalankan", {
      slug: item.slug,
    });
    return false;
  }
  if (item.requiresParams) return openParamsDialog(item, target, options, deps);
  return await runTrayWorkflow(item, target, deps);
}
