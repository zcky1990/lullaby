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
 * "tidak terjadi apa-apa". Sekarang setiap klik memunculkan
 * `WorkflowParamsDialog` — param workflow (kalau ada) plus tombol **Jalankan**
 * sebagai konfirmasi. Workflow baru berjalan setelah user menekan tombol itu
 * (`api.runWorkflow` → `POST /api/projects/:id/workflows/:slug/run`).
 *
 * **Dialog in-app dulu (BG-11 fix), window hanya fallback.** Kalau sudah ada
 * window aplikasi yang terbuka (klien SSE di `/api/events`), dialognya
 * ditampilkan di window itu (`web/src/components/WorkflowDialogHost.tsx`) lewat
 * `POST /api/tray/workflow-dialog` → event SSE `workflow.dialog`. Tidak ada
 * window/proses baru; window yang tersembunyi diminta tampil lewat
 * `POST /api/instance/open-window`. Window baru hanya dibuat bila server
 * menjawab `delivered: 0` (tidak ada window hidup sama sekali):
 * - proses yang boleh punya window (`allowWindow: true`, mode `background`):
 *   window frameless kecil ke `/panel/workflow-params` (`workflow-params-window.ts`),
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

/** Endpoint permintaan dialog in-app (`src/server/routes/tray-workflows.ts`). */
export const TRAY_WORKFLOW_DIALOG_API_PATH = "api/tray/workflow-dialog";

/** Endpoint "tampilkan window yang sudah ada" (BG-3, didaftarkan `main.ts`). */
export const INSTANCE_OPEN_WINDOW_API_PATH = "api/instance/open-window";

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

/** Buang body respons yang tidak dipakai supaya koneksi loopback ditutup rapi. */
async function discardBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // body sudah dibaca / tidak ada
  }
}

/**
 * Minta window yang sudah terbuka menampilkan dialog workflow.
 * `0` = tidak ada klien SSE hidup / permintaan gagal (pemanggil fallback).
 */
async function requestInAppDialog(
  item: TrayWorkflowItem,
  target: TrayWorkflowTarget,
  fetchImpl: typeof fetch,
): Promise<number> {
  try {
    const res = await fetchImpl(new URL(TRAY_WORKFLOW_DIALOG_API_PATH, target.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", "x-app-token": target.token },
      body: JSON.stringify({ projectId: item.projectId, slug: item.slug }),
    });
    if (!res.ok) {
      await discardBody(res);
      return 0;
    }
    const data = await res.json() as { delivered?: unknown } | null;
    const delivered = typeof data?.delivered === "number" ? data.delivered : 0;
    return delivered > 0 ? delivered : 0;
  } catch {
    return 0;
  }
}

/**
 * Pastikan window yang memuat dialog terlihat (BG-3). Best-effort: gagal tidak
 * membatalkan permintaan dialog.
 */
async function requestShowWindow(
  target: TrayWorkflowTarget,
  fetchImpl: typeof fetch,
): Promise<void> {
  try {
    const res = await fetchImpl(new URL(INSTANCE_OPEN_WINDOW_API_PATH, target.baseUrl), {
      method: "POST",
      headers: { "x-app-token": target.token },
    });
    await discardBody(res);
  } catch {
    // window mungkin sudah terlihat / daemon menjawab { ok: false }
  }
}

/**
 * Buka dialog konfirmasi workflow di window baru: window frameless (proses
 * ber-window) atau thin client (daemon). Dipakai hanya bila tidak ada window
 * hidup (`delivered === 0`).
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
 * Urutan: (1) minta dialog di window yang sudah terbuka (tanpa window baru),
 * (2) tidak ada window hidup → window frameless / thin client `openPath`.
 * `false` = id bukan workflow / workflow tidak ditemukan / dialog gagal dibuka.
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
  const fetchImpl = deps.fetch ?? fetch;
  const delivered = await requestInAppDialog(item, target, fetchImpl);
  if (delivered > 0) {
    // Dialog tampil di window yang sudah ada — tidak ada proses/window baru.
    await requestShowWindow(target, fetchImpl);
    console.log("dialog workflow diminta di window yang sudah terbuka", {
      slug: item.slug,
      delivered,
    });
    return true;
  }
  return openConfirmDialog(item, target, options, deps);
}
