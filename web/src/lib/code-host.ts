/**
 * Klien + helper code hosting (NEXT-8 · LOCAL-5E7F94).
 *
 * Satu project bisa punya integrasi GitHub, GitLab, dan Bitbucket; yang dipakai
 * adalah **provider aktif** (dipilih di Project Settings → Code, fallback
 * GitHub → GitLab → Bitbucket). Semua panggilan PR/MR tetap lewat route yang
 * sama (`/api/projects/:id/code-host/pulls…`), server yang memilih provider.
 */

export type CodeHostProvider = "github" | "gitlab" | "bitbucket";

export const CODE_HOST_PROVIDERS: CodeHostProvider[] = ["github", "gitlab", "bitbucket"];

/** Nama tampilan provider. */
export function codeHostLabel(provider: CodeHostProvider | null | undefined): string {
  switch (provider) {
    case "gitlab":
      return "GitLab";
    case "bitbucket":
      return "Bitbucket";
    case "github":
      return "GitHub";
    default:
      return "GitHub";
  }
}

/** `MR` untuk GitLab (merge request), `PR` untuk GitHub/Bitbucket. */
export function codeHostRequestKind(provider: CodeHostProvider | null | undefined): "PR" | "MR" {
  return provider === "gitlab" ? "MR" : "PR";
}

export function codeHostIsKnown(value: unknown): value is CodeHostProvider {
  return value === "github" || value === "gitlab" || value === "bitbucket";
}

/** Provider yang integrasinya sudah siap (token + repo/project terisi). */
export function readyCodeHostProviders(
  providers: CodeHostProviderStatus[] | undefined,
): CodeHostProvider[] {
  return (providers ?? []).filter((item) => item.configured && item.ready).map((item) =>
    item.provider
  );
}

export interface CodeHostProviderStatus {
  provider: CodeHostProvider;
  /** Integrasi provider ini ada di project. */
  configured: boolean;
  /** Token + repo/project lengkap. */
  ready: boolean;
  error: string | null;
}

export interface CodeHostState {
  ok: true;
  /** Provider yang dipakai sekarang (null = belum ada integrasi). */
  active: CodeHostProvider | null;
  providers: CodeHostProviderStatus[];
}

function errorMessage(data: unknown, status: number): string {
  const payload = data as { error?: string } | null;
  return payload?.error ?? `HTTP ${status}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(errorMessage(data, res.status));
  return data as T;
}

export function fetchCodeHostState(projectId: string): Promise<CodeHostState> {
  return requestJson<CodeHostState>(
    `/api/projects/${encodeURIComponent(projectId)}/code-host`,
  );
}

export function saveCodeHostProvider(
  projectId: string,
  provider: CodeHostProvider,
): Promise<CodeHostState> {
  return requestJson<CodeHostState>(
    `/api/projects/${encodeURIComponent(projectId)}/code-host`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider }),
    },
  );
}
