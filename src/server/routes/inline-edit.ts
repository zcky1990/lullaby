/**
 * NEXT-5 (LOCAL-C20B45) — Inline AI edit (`Cmd/Ctrl+K`) + Quick Fix Problems.
 *
 * ```
 * POST /api/projects/:id/inline-edit
 *      body { path, instruction, startLine, endLine, content?, followUp?, providerId?, variant? }
 *      → { ok, runId, callId, path, replacement, added, removed, hunks, before, after }
 * ```
 *
 * Modul mandiri (pola `routes/git-commit-message.ts`): dimount dari `main.ts`
 * SEBELUM `router.ts`, jadi berkas router besar itu tidak berubah dan
 * mengembalikan `null` bila path bukan milik modul ini.
 *
 * Perubahan **tidak** ditulis ke disk di sini: hasilnya masuk antrean
 * `pendingChanges` (run ephemeral) dan baru diterapkan lewat API Review yang
 * sudah ada (`POST /api/chat/change-all`) saat user menekan Accept.
 */
import { z } from "zod";
import {
  getLlmProvider,
  getProject,
  listLlmProviders,
  type LlmProviderRow,
} from "../../db/db.ts";
import { readDocStudioConfig, resolveDocStudioProvider } from "../docstudio/config.ts";
import { HttpError, isAuthorized, json, readJson, record } from "../http.ts";
import { suggestInlineEdit } from "../inline-edit.ts";

const PATTERN = /^\/api\/projects\/([^/]+)\/inline-edit$/;

const FollowUpInput = z.object({
  instruction: z.string().trim().max(4_000),
  replacement: z.string().max(200_000),
});

const InlineEditInput = z.object({
  path: z.string().trim().min(1).max(400),
  instruction: z.string().trim().min(1).max(4_000),
  startLine: z.number().int().min(1).max(2_000_000),
  endLine: z.number().int().min(1).max(2_000_000),
  /** Isi buffer editor (termasuk edit yang belum disimpan); fallback: baca disk. */
  content: z.string().max(400_000).optional(),
  followUp: FollowUpInput.optional(),
  providerId: z.string().trim().max(80).optional(),
  variant: z.enum(["low", "medium", "high"]).optional(),
});

async function resolveProvider(providerId?: string): Promise<LlmProviderRow | null> {
  if (providerId) {
    const explicit = await getLlmProvider(providerId);
    if (explicit) return explicit;
  }
  const cfg = await readDocStudioConfig();
  const resolved = await resolveDocStudioProvider(cfg);
  return resolved ?? (await listLlmProviders())[0] ?? null;
}

function errorStatus(error: string): number {
  if (error === "suggestion_failed") return 502;
  if (error === "file_not_found") return 404;
  return 400;
}

/** Handler inline AI edit; `null` bila path bukan milik modul ini. */
export async function handleInlineEditRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const match = PATTERN.exec(url.pathname);
  if (!match) return null;

  if (req.method.toUpperCase() !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const projectId = decodeURIComponent(match[1]);
  try {
    const parsed = InlineEditInput.safeParse(await readJson(req));
    if (!parsed.success) {
      return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
    }

    const project = await getProject(projectId);
    if (!project) return json({ error: "project_not_found" }, 404);

    const provider = await resolveProvider(parsed.data.providerId);
    if (!provider) return json({ error: "llm_not_configured" }, 400);

    const result = await suggestInlineEdit({
      projectId,
      workspace: project.workspace_path ?? null,
      provider,
      path: parsed.data.path,
      content: parsed.data.content,
      startLine: parsed.data.startLine,
      endLine: parsed.data.endLine,
      instruction: parsed.data.instruction,
      followUp: parsed.data.followUp,
      variant: parsed.data.variant,
    });
    if (!result.ok) {
      const body = { error: result.error, message: result.detail };
      return json(body, errorStatus(result.error));
    }

    await record("inline_edit.suggested", {
      projectId,
      path: result.path,
      added: result.added,
      removed: result.removed,
    });
    return json(result);
  } catch (error) {
    if (error instanceof HttpError) return json(error.body, error.status);
    return json({ error: (error as Error).message }, 400);
  }
}
