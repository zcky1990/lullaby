/**
 * GIT-SUGGEST — saran pesan commit dari diff workspace.
 *
 * ```
 * POST /api/projects/:id/git/commit-message
 *      body { providerId?, variant? } → { ok, message, staged }
 * ```
 *
 * Modul mandiri (pola sama seperti `routes/git-actions.ts`): dimount dari
 * `main.ts` SEBELUM `router.ts`, jadi berkas router besar itu tidak berubah dan
 * mengembalikan `null` bila path bukan milik modul ini.
 *
 * Provider: `providerId` eksplisit → provider default Global Settings
 * (`docstudio` config: `defaultProviderId`) → provider pertama. Tanpa provider
 * jawabannya `400 llm_not_configured` (bukan error 500) supaya UI bisa
 * menampilkan pesan yang jelas.
 */
import { z } from "zod";
import { getLlmProvider, type LlmProviderRow } from "../../db/db.ts";
import { suggestCommitMessage } from "../commit-message.ts";
import { readDocStudioConfig, resolveDocStudioProvider } from "../docstudio/config.ts";
import { HttpError, isAuthorized, json, readJson, record } from "../http.ts";
import { resolveGitCwd } from "./git-actions.ts";

const PATTERN = /^\/api\/projects\/([^/]+)\/git\/commit-message$/;

const CommitMessageInput = z.object({
  providerId: z.string().trim().max(80).optional(),
  variant: z.enum(["low", "medium", "high"]).optional(),
});

async function resolveProvider(providerId?: string): Promise<LlmProviderRow | null> {
  if (providerId) {
    const explicit = await getLlmProvider(providerId);
    if (explicit) return explicit;
  }
  const cfg = await readDocStudioConfig();
  return await resolveDocStudioProvider(cfg);
}

function errorStatus(error: string): number {
  return error === "suggestion_failed" ? 502 : 400;
}

/** Handler saran pesan commit; `null` bila path bukan milik modul ini. */
export async function handleGitCommitMessageRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const match = PATTERN.exec(url.pathname);
  if (!match) return null;

  if (req.method.toUpperCase() !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const projectId = decodeURIComponent(match[1]);
  try {
    const parsed = CommitMessageInput.safeParse(await readJson(req));
    if (!parsed.success) {
      return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
    }

    const cwd = await resolveGitCwd(projectId);
    if (cwd instanceof Response) return cwd;

    const provider = await resolveProvider(parsed.data.providerId);
    if (!provider) return json({ error: "llm_not_configured" }, 400);

    const result = await suggestCommitMessage({
      workspace: cwd,
      provider,
      variant: parsed.data.variant,
    });
    if (!result.ok) {
      return json({ error: result.error, message: result.detail }, errorStatus(result.error));
    }

    await record("git.commit_message_suggested", { projectId, staged: result.staged });
    return json({ ok: true, message: result.message, staged: result.staged });
  } catch (error) {
    if (error instanceof HttpError) return json(error.body, error.status);
    return json({ error: (error as Error).message }, 400);
  }
}
