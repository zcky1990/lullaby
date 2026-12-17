/**
 * Daftar workflow untuk permukaan tray (popover panel di bawah ikon tray).
 *
 * Sumbernya `GET /api/tray/workflows` (`src/server/routes/tray-workflows.ts`):
 * panel web tidak punya DB, jadi server/daemon yang membaca berkas
 * `.workflows/*.yaml` dan mengirim slug + params. Bentuk respons divalidasi di
 * sini (`parseTrayWorkflowGroups`) supaya payload aneh tidak pernah menjatuhkan
 * panel.
 *
 * BG-11 (in-app dialog): menu tray native juga bisa meminta **dialog
 * konfirmasi** di window aplikasi yang sudah terbuka. Permintaannya datang
 * sebagai event SSE `workflow.dialog` atau lewat
 * `GET /api/tray/workflow-dialog/pending` (window baru connect / reconnect);
 * keduanya di-parse di sini (`workflowDialogFromEvent`,
 * `parseWorkflowDialogRequests`).
 */
import { ApiError, type WorkflowParam } from "@/lib/api";

export interface TrayWorkflowEntry {
  projectId: string;
  projectName: string;
  slug: string;
  name: string;
  params: WorkflowParam[];
  /** `true` = harus lewat dialog params dulu sebelum dijalankan. */
  requiresParams: boolean;
}

/** Kunci stabil satu workflow (dipakai sebagai React key + penanda sibuk). */
export function workflowEntryKey(entry: { projectId: string; slug: string }): string {
  return `${entry.projectId}:${entry.slug}`;
}

interface RawGroup {
  projectId?: unknown;
  name?: unknown;
  workflows?: unknown;
}

interface RawWorkflow {
  slug?: unknown;
  name?: unknown;
  params?: unknown;
  requiresParams?: unknown;
}

/** Ratakan grup dari server jadi daftar entri; entri rusak dilewati. */
export function parseTrayWorkflowGroups(data: unknown): TrayWorkflowEntry[] {
  const groups = (data as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groups)) return [];
  const entries: TrayWorkflowEntry[] = [];
  for (const group of groups as RawGroup[]) {
    const projectId = typeof group?.projectId === "string" ? group.projectId : "";
    const projectName = typeof group?.name === "string" ? group.name : "";
    if (!projectId || !Array.isArray(group?.workflows)) continue;
    for (const workflow of group!.workflows as RawWorkflow[]) {
      const slug = typeof workflow?.slug === "string" ? workflow.slug.trim() : "";
      if (!slug) continue;
      const params = Array.isArray(workflow.params)
        ? workflow.params as WorkflowParam[]
        : [];
      const name = typeof workflow.name === "string" && workflow.name.trim()
        ? workflow.name
        : slug;
      entries.push({
        projectId,
        projectName,
        slug,
        name,
        params,
        requiresParams: workflow.requiresParams === true || params.length > 0,
      });
    }
  }
  return entries;
}

export async function loadTrayWorkflows(): Promise<TrayWorkflowEntry[]> {
  const res = await fetch("/api/tray/workflows");
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const error = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    throw new ApiError(res.status, error, data);
  }
  return parseTrayWorkflowGroups(data);
}

/** BG-11: satu permintaan dialog workflow dari menu tray native. */
export interface TrayWorkflowDialogRequest {
  reqId: string;
  projectId: string;
  slug: string;
}

function parseDialogRequest(value: unknown): TrayWorkflowDialogRequest | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const reqId = typeof record.reqId === "string" ? record.reqId.trim() : "";
  const projectId = typeof record.projectId === "string" ? record.projectId.trim() : "";
  const slug = typeof record.slug === "string" ? record.slug.trim() : "";
  if (!reqId || !projectId || !slug) return null;
  return { reqId, projectId, slug };
}

/** Payload event SSE `workflow.dialog` (`src/server/tray-workflow-dialog.ts`). */
export function workflowDialogFromEvent(event: unknown): TrayWorkflowDialogRequest | null {
  const payload = (event as { payload?: unknown } | null)?.payload;
  return parseDialogRequest(payload);
}

/** Jawaban `GET /api/tray/workflow-dialog/pending`; entri rusak dilewati. */
export function parseWorkflowDialogRequests(data: unknown): TrayWorkflowDialogRequest[] {
  const requests = (data as { requests?: unknown } | null)?.requests;
  if (!Array.isArray(requests)) return [];
  const out: TrayWorkflowDialogRequest[] = [];
  for (const raw of requests) {
    const parsed = parseDialogRequest(raw);
    if (parsed) out.push(parsed);
  }
  return out;
}

/** Permintaan dialog yang belum ditangani (dibaca saat mount / reconnect). */
export async function loadPendingWorkflowDialogs(): Promise<TrayWorkflowDialogRequest[]> {
  try {
    const res = await fetch("/api/tray/workflow-dialog/pending");
    if (!res.ok) return [];
    return parseWorkflowDialogRequests(await res.json());
  } catch {
    return [];
  }
}

/** Tandai permintaan dialog sudah ditangani (workflow dijalankan / dialog ditutup). */
export async function consumeWorkflowDialog(reqId: string): Promise<void> {
  try {
    await fetch("/api/tray/workflow-dialog/consume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reqId }),
    });
  } catch {
    // best-effort: permintaan kedaluwarsa sendiri setelah TTL server
  }
}
