/**
 * BG-11: item menu tray native untuk workflow (submenu **Workflows**).
 *
 * Popover panel tray (BG-9/BG-10) menampilkan daftar workflow lewat komponen
 * web. Di runtime yang tidak punya `tray.attachPanel` (mis. Linux tanpa status
 * area, `trayId === 0`) tray hanya punya menu native — submenu ini memakai
 * kontrak data yang sama (`GET /api/tray/workflows`, `src/desktop/tray-workflows.ts`)
 * supaya daftar workflow tetap bisa dijalankan dari tray.
 *
 * Modul **murni** (tanpa DB, jaringan, atau `Deno.BrowserWindow`) supaya aman
 * di-import dari `src/desktop/window.ts` (graf `deno check --desktop`) dan diuji
 * lewat `deno test` tanpa `--desktop`.
 */
import type { TrayWorkflowGroup, TrayWorkflowItem } from "./tray-workflows.ts";

/** Label submenu di menu tray. */
export const TRAY_WORKFLOW_SUBMENU_LABEL = "Workflows";

/** Prefix id item menu; `workflow::<projectId>::<slug>`. */
export const TRAY_WORKFLOW_MENU_PREFIX = "workflow::";

/** Halaman dialog params workflow (dibuka di window frameless / thin client). */
export const TRAY_WORKFLOW_PARAMS_PATH = "/panel/workflow-params";

/** Panjang maksimum label item menu (sama seperti label chat tray). */
const MAX_LABEL = 44;

function clipLabel(value: string, max = MAX_LABEL): string {
  const clean = value.replace(/\s+/g, " ").trim() || "(untitled)";
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Id item menu untuk satu workflow. */
export function trayWorkflowMenuId(item: { projectId: string; slug: string }): string {
  return `${TRAY_WORKFLOW_MENU_PREFIX}${item.projectId}::${item.slug}`;
}

/**
 * Baca id item menu jadi `{ projectId, slug }`; `null` bila bukan id workflow
 * (mis. `chat:…`, `show`, `sessions`).
 */
export function parseTrayWorkflowMenuId(
  value: unknown,
): { projectId: string; slug: string } | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw.startsWith(TRAY_WORKFLOW_MENU_PREFIX)) return null;
  const rest = raw.slice(TRAY_WORKFLOW_MENU_PREFIX.length);
  const at = rest.indexOf("::");
  if (at <= 0) return null;
  const projectId = rest.slice(0, at).trim();
  const slug = rest.slice(at + 2).trim();
  if (!projectId || !slug) return null;
  return { projectId, slug };
}

/** `true` bila id menu ini milik workflow (dipakai router aksi menu tray). */
export function isTrayWorkflowMenuId(value: unknown): boolean {
  return parseTrayWorkflowMenuId(value) !== null;
}

/**
 * Item submenu **Workflows**.
 *
 * Satu item per workflow; bila project lebih dari satu, nama project ditempel
 * di label supaya workflow bernama sama tidak ambigu (menu tray tidak punya
 * kolom kedua). Daftar kosong tetap menghasilkan satu item non-aktif supaya
 * submenu tidak pernah kosong di sebagian backend.
 */
export function trayWorkflowMenuItems(groups: readonly TrayWorkflowGroup[]): unknown[] {
  const items: unknown[] = [];
  const multi = groups.length > 1;
  for (const group of groups) {
    for (const workflow of group.workflows) {
      const label = multi ? `${workflow.name} · ${group.name}` : workflow.name;
      items.push({
        item: {
          label: clipLabel(label),
          id: trayWorkflowMenuId(workflow),
          enabled: true,
        },
      });
    }
  }
  if (items.length > 0) return items;
  return [{ item: { label: "No workflows", id: "no-workflows", enabled: false } }];
}

/** Submenu siap pakai untuk `trayMenuItems()` (`{ submenu: { label, items } }`). */
export function trayWorkflowSubmenu(groups: readonly TrayWorkflowGroup[]): unknown {
  return { submenu: { label: TRAY_WORKFLOW_SUBMENU_LABEL, items: trayWorkflowMenuItems(groups) } };
}

/** Path halaman dialog params workflow. */
export function trayWorkflowParamsPath(item: { projectId: string; slug: string }): string {
  const query = new URLSearchParams({ projectId: item.projectId, slug: item.slug });
  return `${TRAY_WORKFLOW_PARAMS_PATH}?${query.toString()}`;
}

/** Path endpoint run (sama dengan tab Workflows: `POST …/workflows/:slug/run`). */
export function trayWorkflowRunPath(item: { projectId: string; slug: string }): string {
  const projectId = encodeURIComponent(item.projectId);
  const slug = encodeURIComponent(item.slug);
  return `/api/projects/${projectId}/workflows/${slug}/run`;
}

/** Gabungkan base URL aplikasi + path internal; `null` bila base tidak valid. */
export function trayWorkflowUrl(base: string | null | undefined, path: string): string | null {
  const raw = (base ?? "").trim();
  if (!raw || !/^https?:\/\//i.test(raw)) return null;
  const trimmed = raw.replace(/\/+$/, "");
  if (!trimmed) return null;
  return `${trimmed}${path.startsWith("/") ? path : `/${path}`}`;
}

/** URL dialog params (window frameless / thin client). */
export function trayWorkflowParamsUrl(
  base: string | null | undefined,
  item: { projectId: string; slug: string },
): string | null {
  return trayWorkflowUrl(base, trayWorkflowParamsPath(item));
}

/** URL `POST` untuk menjalankan workflow tanpa dialog params. */
export function trayWorkflowRunUrl(
  base: string | null | undefined,
  item: { projectId: string; slug: string },
): string | null {
  return trayWorkflowUrl(base, trayWorkflowRunPath(item));
}

/** Cari item workflow di snapshot menu berdasarkan `{ projectId, slug }`. */
export function findTrayWorkflowItem(
  groups: readonly TrayWorkflowGroup[],
  ref: { projectId: string; slug: string } | null | undefined,
): TrayWorkflowItem | null {
  if (!ref) return null;
  for (const group of groups) {
    for (const workflow of group.workflows) {
      if (workflow.projectId === ref.projectId && workflow.slug === ref.slug) return workflow;
    }
  }
  return null;
}
