import { ApiError } from "@/lib/api-error";

/**
 * NEXT-2 (LOCAL-78B1CF): klien untuk Project Settings → **Project rules & memory**
 * (`src/server/routes/project-context.ts`).
 */
export interface ProjectRuleFileInfo {
  path: string;
  chars: number;
  truncated: boolean;
}

export interface ProjectMemory {
  id: string;
  content: string;
  createdAt: string;
}

export interface ProjectContextLimits {
  maxRuleFileChars: number;
  maxRulesTotalChars: number;
  maxRuleFiles: number;
  maxMemoryChars: number;
  maxMemoriesPerProject: number;
  maxInjectedMemories: number;
  maxInjectedMemoryChars: number;
}

export interface ProjectContextPayload {
  rulesEnabled: boolean;
  memoryEnabled: boolean;
  rules: {
    files: ProjectRuleFileInfo[];
    truncated: boolean;
    skipped: string[];
    chars: number;
    candidates: string[];
    directory: string;
  };
  memories: ProjectMemory[];
  limits: ProjectContextLimits;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const payload = data as { error?: string; message?: string } | null;
    throw new ApiError(
      res.status,
      payload?.message ?? payload?.error ?? `HTTP ${res.status}`,
      data,
    );
  }
  return data as T;
}

export async function fetchProjectContext(projectId: string): Promise<ProjectContextPayload> {
  return await requestJson<ProjectContextPayload>(`/api/projects/${projectId}/project-context`);
}

export async function saveProjectContextSettings(
  projectId: string,
  patch: { rulesEnabled?: boolean; memoryEnabled?: boolean },
): Promise<ProjectContextPayload> {
  return await requestJson<ProjectContextPayload>(`/api/projects/${projectId}/project-context`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function createProjectMemory(
  projectId: string,
  content: string,
): Promise<ProjectContextPayload> {
  return await requestJson<ProjectContextPayload>(`/api/projects/${projectId}/project-memories`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
}

export async function deleteProjectMemory(
  projectId: string,
  memoryId: string,
): Promise<ProjectContextPayload> {
  return await requestJson<ProjectContextPayload>(
    `/api/projects/${projectId}/project-memories/${encodeURIComponent(memoryId)}`,
    { method: "DELETE" },
  );
}
