/**
 * Klien API template project (PROD-7 · LOCAL-CA872D).
 *
 * Server: `src/server/templates.ts`
 * ```
 * GET  /api/templates
 * POST /api/projects/from-template   body { templateId, name, workspacePath? }
 * ```
 * `POST /api/projects` yang membawa `templateId` juga diterima server, dipakai
 * dialog template supaya cukup memanggil `onCreate` milik `WorkspacePanel`
 * (daftar project + project aktif ikut diperbarui oleh `App.tsx`).
 */

export interface ProjectTemplate {
  id: string;
  name: string;
  description?: string;
  version?: string;
  integrations: string[];
  workflows: string[];
  skills: string[];
  roles: string[];
  workspaceFiles: number;
  /** Terisi bila folder template rusak (mis. tanpa `template.json`). */
  error?: string;
}

export interface ProjectTemplatesResponse {
  root: string;
  templates: ProjectTemplate[];
}

export interface ApplyProjectTemplateInput {
  templateId: string;
  name: string;
  workspacePath?: string;
}

export interface ApplyProjectTemplateResult {
  project: {
    id: string;
    name: string;
    workspace_path: string | null;
  };
  template: { id: string; name: string; version?: string };
  workspace: { path: string; written: string[]; skipped: string[] };
  workflows: string[];
  skills: string[];
  roles: string[];
  llmProviders: string[];
  integrations: string[];
}

function errorMessage(data: unknown, status: number): string {
  const payload = data as { error?: string; message?: string } | null;
  return payload?.message ?? payload?.error ?? `HTTP ${status}`;
}

/** Template valid saja — entri rusak tidak bisa dipilih di dialog. */
export function selectableTemplates(list: ProjectTemplate[]): ProjectTemplate[] {
  return list.filter((template) => !template.error);
}

export async function listProjectTemplates(): Promise<ProjectTemplatesResponse> {
  const res = await fetch("/api/templates");
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(errorMessage(data, res.status));
  return data as ProjectTemplatesResponse;
}

export async function createProjectFromTemplate(
  input: ApplyProjectTemplateInput,
): Promise<ApplyProjectTemplateResult> {
  const res = await fetch("/api/projects/from-template", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(errorMessage(data, res.status));
  return data as ApplyProjectTemplateResult;
}
