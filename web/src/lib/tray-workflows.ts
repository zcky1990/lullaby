/**
 * Daftar workflow untuk permukaan tray (popover panel di bawah ikon tray).
 *
 * Sumbernya `GET /api/tray/workflows` (`src/server/routes/tray-workflows.ts`):
 * panel web tidak punya DB, jadi server/daemon yang membaca berkas
 * `.workflows/*.yaml` dan mengirim slug + params. Bentuk respons divalidasi di
 * sini (`parseTrayWorkflowGroups`) supaya payload aneh tidak pernah menjatuhkan
 * panel.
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
