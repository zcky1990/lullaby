/**
 * BG-11: aksi menu tray native untuk workflow.
 *
 * Dipanggil `handleTrayMenuAction()` (window mode `background`) dan
 * `handleDaemonTrayAction()` (daemon headless) di `src/desktop/window.ts`
 * lewat `isTrayWorkflowMenuId(id)` → `handleTrayWorkflowAction(id, …)`.
 *
 * **Selalu dialog konfirmasi.** Klik item submenu **Workflows** tidak pernah
 * menjalankan workflow langsung: dulu `requiresParams === false` memanggil
 * `POST …/workflows/:slug/run` tanpa umpan balik apa pun, sehingga klik terasa
 * "tidak terjadi apa-apa". Sekarang setiap klik membuka halaman
 * `/panel/workflow-params?projectId=…&slug=…`
 * (`web/src/components/WorkflowParamsPanel.tsx`) yang menampilkan
 * `WorkflowParamsDialog` — param workflow (kalau ada) plus tombol **Jalankan**
 * sebagai konfirmasi. Workflow baru berjalan setelah user menekan tombol itu
 * (`api.runWorkflow` → `POST /api/projects/:id/workflows/:slug/run`).
 *
 * Cara halaman dibuka:
 * - proses yang boleh punya window (`allowWindow: true`, mode `background`):
 *   window frameless kecil (`workflow-params-window.ts`),
 * - daemon headless (`allowWindow: false`, BG-5): spawn thin client dengan env
 *   `LULLABY_THIN_CLIENT_OPEN_PATH`. Launcher disuntik `main.ts` lewat
 *   `setTrayWorkflowThinClientLauncher()` — sama seperti `setThinClientLauncher()`
 *   untuk "Show window".
 */
import {
  findTrayWorkflowItem,
  parseTrayWorkflowMenuId,
  trayWorkflowParamsPath,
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
   * `background`). `false` = daemon headless: dialog dibuka thin client.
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

/**
 * Buka dialog konfirmasi workflow: window frameless (proses ber-window) atau
 * thin client (daemon). Dialog yang menjalankan workflow setelah user menekan
 * **Jalankan** — modul ini tidak pernah `POST …/run` sendiri.
 */
function openConfirmDialog(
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
    console.error("gagal membuka dialog workflow", { error: spawned.error });
    return false;
  }
  console.log("dialog workflow dibuka di thin client", {
    pid: spawned.pid,
    slug: item.slug,
  });
  return true;
}

/**
 * Tangani id item menu `workflow::<projectId>::<slug>`.
 *
 * Selalu membuka dialog konfirmasi (params workflow bila ada + tombol
 * **Jalankan**); `false` = id bukan workflow / workflow tidak ditemukan /
 * dialog gagal dibuka.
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
  return openConfirmDialog(item, target, options, deps);
}
