import {
  BitbucketConfig,
  CodeHostProvider,
  GithubConfig,
  GitlabConfig,
  type IntegrationKind,
} from "../config/schema.ts";
import { getAppSetting, getIntegration, setAppSetting } from "../db/db.ts";
import { createBitbucketCodeHost } from "../integrations/bitbucket.ts";
import type { CodeHostIntegration } from "../integrations/code-host.ts";
import { createGithubCodeHost } from "../integrations/github.ts";
import { createGitlabCodeHost } from "../integrations/gitlab.ts";

/**
 * NEXT-8 (`LOCAL-5E7F94`) — pemilihan code hosting aktif per project.
 *
 * Urutan resolusi provider:
 * 1. override eksplisit (`?provider=gitlab` / body `provider`),
 * 2. setelan project `code_host_provider` (dipilih di Project Settings),
 * 3. provider pertama yang integrasinya ada: GitHub → GitLab → Bitbucket.
 *
 * Modul ini dipakai route PR (`routes/github-pr.ts`) dan Automation
 * (`auto_open_pr_after_review`) supaya keduanya tidak pernah menyebut provider
 * tertentu secara hardcode.
 */

export const CODE_HOST_SETTING_PREFIX = "code_host_provider:";

/** Urutan fallback bila project belum memilih provider. */
export const CODE_HOST_ORDER: readonly CodeHostProvider[] = ["github", "gitlab", "bitbucket"];

export function codeHostSettingKey(projectId: string): string {
  return `${CODE_HOST_SETTING_PREFIX}${projectId}`;
}

export async function readCodeHostProvider(projectId: string): Promise<CodeHostProvider | null> {
  const raw = await getAppSetting(codeHostSettingKey(projectId));
  if (!raw) return null;
  const parsed = CodeHostProvider.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function writeCodeHostProvider(
  projectId: string,
  provider: CodeHostProvider,
): Promise<CodeHostProvider> {
  await setAppSetting(codeHostSettingKey(projectId), provider);
  return provider;
}

export function parseCodeHostProvider(value: string | null | undefined): CodeHostProvider | null {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return null;
  const parsed = CodeHostProvider.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export interface CodeHostProviderStatus {
  provider: CodeHostProvider;
  /** Integrasi provider ini ada di project. */
  configured: boolean;
  /** Token + repo/project lengkap. */
  ready: boolean;
  /** Pesan konfigurasi yang kurang (null = siap). */
  error: string | null;
}

export interface ResolvedCodeHost {
  provider: CodeHostProvider;
  integration: CodeHostIntegration;
  /** Konfigurasi mentah (dengan secret) — hanya untuk `maskConfigSecrets`. */
  rawConfig: Record<string, unknown>;
}

export interface CodeHostResolved {
  ok: true;
  value: ResolvedCodeHost;
}

export interface CodeHostResolveError {
  ok: false;
  error: string;
}

export type ResolveCodeHostResult = CodeHostResolved | CodeHostResolveError;

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function codeHostFor(
  provider: CodeHostProvider,
  rawConfig: Record<string, unknown>,
  githubRepo?: string | null,
): { integration: CodeHostIntegration; config: Record<string, unknown> } | null {
  if (provider === "github") {
    const parsed = GithubConfig.safeParse(rawConfig);
    if (!parsed.success) return null;
    const cfg: GithubConfig = { ...parsed.data };
    // `project.github_repo` ("org/repo") mengisi org/repo yang kosong.
    const [org, repo] = (githubRepo ?? "").trim().replace(/\.git$/, "").split("/");
    if (!cfg.org && org) cfg.org = org;
    if (!cfg.repo && repo) cfg.repo = repo;
    return { integration: createGithubCodeHost(cfg), config: cfg as Record<string, unknown> };
  }
  if (provider === "gitlab") {
    const parsed = GitlabConfig.safeParse(rawConfig);
    if (!parsed.success) return null;
    return {
      integration: createGitlabCodeHost(parsed.data),
      config: parsed.data as Record<string, unknown>,
    };
  }
  const parsed = BitbucketConfig.safeParse(rawConfig);
  if (!parsed.success) return null;
  return {
    integration: createBitbucketCodeHost(parsed.data),
    config: parsed.data as Record<string, unknown>,
  };
}

/** Status ketiga provider untuk project (dipakai pemilih provider di UI). */
export async function listCodeHostProviders(
  projectId: string,
  githubRepo?: string | null,
): Promise<CodeHostProviderStatus[]> {
  const out: CodeHostProviderStatus[] = [];
  for (const provider of CODE_HOST_ORDER) {
    const row = await getIntegration(projectId, provider as IntegrationKind);
    if (!row) {
      out.push({ provider, configured: false, ready: false, error: null });
      continue;
    }
    const built = codeHostFor(provider, parseJsonObject(row.config), githubRepo);
    if (!built) {
      out.push({
        provider,
        configured: true,
        ready: false,
        error: "Konfigurasi integrasi tidak valid.",
      });
      continue;
    }
    out.push({
      provider,
      configured: true,
      ready: built.integration.isReady(),
      error: built.integration.configError(),
    });
  }
  return out;
}

/** Provider yang dipakai untuk project ini (lihat urutan resolusi di atas). */
export async function activeCodeHostProvider(
  projectId: string,
  override?: string | null,
): Promise<CodeHostProvider | null> {
  const explicit = parseCodeHostProvider(override);
  if (explicit) return explicit;

  const saved = await readCodeHostProvider(projectId);
  if (saved) {
    const row = await getIntegration(projectId, saved as IntegrationKind);
    if (row) return saved;
  }

  for (const provider of CODE_HOST_ORDER) {
    const row = await getIntegration(projectId, provider as IntegrationKind);
    if (row) return provider;
  }
  return null;
}

/**
 * Resolve integrasi code hosting project → `CodeHostIntegration` siap pakai.
 * `error` sudah berupa pesan yang bisa ditampilkan langsung ke UI.
 */
export async function resolveCodeHost(
  projectId: string,
  options: { provider?: string | null; githubRepo?: string | null } = {},
): Promise<ResolveCodeHostResult> {
  const provider = await activeCodeHostProvider(projectId, options.provider);
  if (!provider) {
    return {
      ok: false,
      error: "Integrasi code hosting (GitHub/GitLab/Bitbucket) project belum diatur.",
    };
  }

  const row = await getIntegration(projectId, provider as IntegrationKind);
  if (!row) {
    return { ok: false, error: `Integrasi ${provider} project belum diatur.` };
  }

  const rawConfig = parseJsonObject(row.config);
  const built = codeHostFor(provider, rawConfig, options.githubRepo);
  if (!built) {
    return { ok: false, error: `invalid_${provider}_config` };
  }

  const configError = built.integration.configError();
  if (configError) return { ok: false, error: configError };

  return {
    ok: true,
    value: { provider, integration: built.integration, rawConfig },
  };
}
