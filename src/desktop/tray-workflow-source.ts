/**
 * BG-11: sumber data daftar workflow untuk menu tray native.
 *
 * Panel popover (BG-10) memuat `GET /api/tray/workflows` dari webview; menu
 * native tidak punya webview, jadi modul ini yang mengambil endpoint yang sama
 * lewat HTTP loopback + `x-app-token` dari `instance.json`. Kontrak data tetap
 * milik server (`src/server/tray-workflows.ts`) — proses desktop (window, thin
 * client, maupun daemon) tidak membaca berkas `.workflows/*.yaml` sendiri.
 *
 * Modul ini **tidak** boleh meng-import `src/core/daemon.ts` (`node:url`):
 * modul ini ada di graf `src/desktop/window.ts` dan modul itu menghapus tipe
 * `Deno.BrowserWindow` dari `deno check --desktop`.
 */
import { readInstanceFile } from "../core/instance.ts";
import {
  trayWorkflowNeedsParams,
  type TrayWorkflowGroup,
  type TrayWorkflowItem,
  type TrayWorkflowParam,
} from "./tray-workflows.ts";

/** Target HTTP endpoint tray: base URL server + token sesi proses itu. */
export interface TrayWorkflowTarget {
  /** `http://127.0.0.1:<port>/` (selalu berakhiran `/`). */
  baseUrl: string;
  token: string;
}

/** Jeda poll snapshot (menu tray hanya butuh data yang cukup segar). */
export const TRAY_WORKFLOW_REFRESH_MS = 15_000;

/** Base URL + token dari `instance.json`; `null` bila belum ada instance hidup. */
export function trayWorkflowTarget(): TrayWorkflowTarget | null {
  const info = readInstanceFile();
  if (!info || !(info.port > 0) || !info.token) return null;
  return { baseUrl: `http://127.0.0.1:${info.port}/`, token: info.token };
}

function paramList(value: unknown): TrayWorkflowParam[] {
  if (!Array.isArray(value)) return [];
  const params: TrayWorkflowParam[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) continue;
    params.push({
      name,
      ...(typeof record.type === "string" ? { type: record.type } : {}),
      ...(typeof record.default === "string" ? { default: record.default } : {}),
      ...(typeof record.description === "string" ? { description: record.description } : {}),
    });
  }
  return params;
}

function workflowItem(
  projectId: string,
  value: unknown,
): TrayWorkflowItem | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const slug = typeof record.slug === "string" ? record.slug.trim() : "";
  if (!slug) return null;
  const params = paramList(record.params);
  const name = typeof record.name === "string" && record.name.trim() ? record.name : slug;
  return {
    projectId,
    slug,
    name,
    params,
    // `requiresParams` dari server dihormati, tapi jumlah param tetap sumber
    // kebenaran terakhir (payload lama/aneh tidak boleh menjalankan workflow
    // ber-params tanpa dialog).
    requiresParams: record.requiresParams === true || trayWorkflowNeedsParams({ params }),
  };
}

/**
 * Validasi longgar payload `GET /api/tray/workflows` → grup + item yang aman
 * dipakai menu tray (entri rusak dilewati, bukan dilempar).
 */
export function parseTrayWorkflowGroups(data: unknown): TrayWorkflowGroup[] {
  const groups = (data as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groups)) return [];
  const parsed: TrayWorkflowGroup[] = [];
  for (const raw of groups) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const projectId = typeof record.projectId === "string" ? record.projectId.trim() : "";
    if (!projectId || !Array.isArray(record.workflows)) continue;
    const workflows: TrayWorkflowItem[] = [];
    for (const workflow of record.workflows) {
      const item = workflowItem(projectId, workflow);
      if (item) workflows.push(item);
    }
    if (workflows.length === 0) continue;
    const name = typeof record.name === "string" && record.name.trim()
      ? record.name
      : projectId;
    parsed.push({ projectId, name, workflows });
  }
  return parsed;
}

/** Ambil daftar workflow dari server/daemon; kegagalan → daftar kosong. */
export async function fetchTrayWorkflowGroups(
  target: TrayWorkflowTarget,
  fetchImpl: typeof fetch = fetch,
): Promise<TrayWorkflowGroup[]> {
  try {
    const res = await fetchImpl(new URL("api/tray/workflows", target.baseUrl), {
      headers: { "x-app-token": target.token },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        // body sudah dibuang / tidak ada
      }
      return [];
    }
    return parseTrayWorkflowGroups(await res.json());
  } catch {
    return [];
  }
}

let snapshot: TrayWorkflowGroup[] = [];
let refreshTimer: ReturnType<typeof setInterval> | undefined;

/** Snapshot terakhir yang dipakai `trayMenuItems()`. */
export function trayWorkflowSnapshot(): readonly TrayWorkflowGroup[] {
  return snapshot;
}

/** Ganti snapshot langsung (dipakai refresh + test). */
export function setTrayWorkflowSnapshot(groups: readonly TrayWorkflowGroup[]): void {
  snapshot = [...groups];
}

export function resetTrayWorkflowSnapshotForTest(): void {
  snapshot = [];
  if (refreshTimer !== undefined) clearInterval(refreshTimer);
  refreshTimer = undefined;
}

/**
 * Segarkan snapshot dari `GET /api/tray/workflows`.
 * `true` = isi daftar berubah (pemanggil perlu menyusun ulang menu tray).
 */
export async function refreshTrayWorkflowSnapshot(
  deps: { target?: () => TrayWorkflowTarget | null; fetch?: typeof fetch } = {},
): Promise<boolean> {
  const target = (deps.target ?? trayWorkflowTarget)();
  if (!target) return false;
  const next = await fetchTrayWorkflowGroups(target, deps.fetch ?? fetch);
  const before = JSON.stringify(snapshot);
  const after = JSON.stringify(next);
  if (before === after) return false;
  snapshot = next;
  return true;
}

/**
 * Poll snapshot selama tray hidup; `onChange` dipanggil hanya saat isinya
 * berubah (menu disusun ulang oleh pemanggil). Idempoten: pemanggilan kedua
 * tidak menumpuk timer.
 */
export function startTrayWorkflowRefresh(
  onChange: () => void,
  intervalMs = TRAY_WORKFLOW_REFRESH_MS,
): void {
  if (refreshTimer !== undefined) return;
  const tick = () => {
    void refreshTrayWorkflowSnapshot().then((changed) => {
      if (!changed) return;
      try {
        onChange();
      } catch {
        // error handler tidak boleh lolos ke event loop native
      }
    });
  };
  refreshTimer = setInterval(tick, Math.max(1_000, Math.round(intervalMs)));
  tick();
}
