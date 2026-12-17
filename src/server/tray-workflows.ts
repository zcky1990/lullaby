/**
 * Daftar workflow per project untuk permukaan tray (`GET /api/tray/workflows`).
 *
 * Popover panel tray (`/panel/sessions`) memuatnya satu kali lalu menampilkan
 * daftar workflow + tombol jalankan; workflow yang punya `params` membuka
 * dialog params dulu (`requiresParams`).
 *
 * Workflow dengan YAML rusak dilewati: item tray harus bisa dijalankan, dan
 * kegagalan parse hanya bisa dijelaskan di tab Workflows.
 */
import {
  type TrayWorkflowGroup,
  type TrayWorkflowItem,
  trayWorkflowNeedsParams,
  type TrayWorkflowParam,
} from "../desktop/tray-workflows.ts";
import { listProjects } from "../db/db.ts";
import { parseWorkflow } from "./workflow/parse.ts";
import { listWorkflows, readWorkflow, type WorkflowProject } from "./workflow/store.ts";

export interface TrayWorkflowSource {
  slug: string;
  name: string;
  params: TrayWorkflowParam[];
  error?: string;
}

function paramsOf(definition: { params: readonly TrayWorkflowParam[] }): TrayWorkflowParam[] {
  return definition.params.map((param) => ({
    name: param.name,
    type: param.type,
    default: param.default,
    description: param.description,
  }));
}

/** Builder murni supaya bisa diuji tanpa DB/berkas. */
export function buildTrayWorkflowGroups(
  projects: readonly { id: string; name: string }[],
  workflowsByProject: ReadonlyMap<string, readonly TrayWorkflowSource[]>,
): TrayWorkflowGroup[] {
  const groups: TrayWorkflowGroup[] = [];
  for (const project of projects) {
    const rows = workflowsByProject.get(project.id) ?? [];
    const workflows: TrayWorkflowItem[] = [];
    for (const row of rows) {
      if (row.error) continue;
      workflows.push({
        projectId: project.id,
        slug: row.slug,
        name: row.name,
        params: row.params,
        requiresParams: trayWorkflowNeedsParams(row),
      });
    }
    if (workflows.length > 0) {
      groups.push({ projectId: project.id, name: project.name, workflows });
    }
  }
  return groups;
}

export async function loadTrayWorkflows(): Promise<TrayWorkflowGroup[]> {
  const projects = await listProjects();
  const workflowsByProject = new Map<string, TrayWorkflowSource[]>();
  for (const project of projects) {
    const target: WorkflowProject = {
      id: project.id,
      name: project.name,
      workspace_path: project.workspace_path,
    };
    const summaries = await listWorkflows(target);
    const rows: TrayWorkflowSource[] = [];
    for (const summary of summaries) {
      if (summary.error) {
        rows.push({
          slug: summary.slug,
          name: summary.name,
          params: [],
          error: summary.error,
        });
        continue;
      }
      try {
        const { yaml } = await readWorkflow(target, summary.slug);
        const definition = parseWorkflow(yaml, summary.slug);
        rows.push({
          slug: summary.slug,
          name: definition.name,
          params: paramsOf(definition),
        });
      } catch (error) {
        rows.push({
          slug: summary.slug,
          name: summary.name,
          params: [],
          error: (error as Error).message,
        });
      }
    }
    workflowsByProject.set(project.id, rows);
  }
  return buildTrayWorkflowGroups(projects, workflowsByProject);
}
