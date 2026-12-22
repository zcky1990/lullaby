import { isCliLlmProviderName, LlmProviderInput } from "../../config/schema.ts";
import {
  createLlmProvider,
  deleteLlmProvider,
  getLlmProvider,
  listLlmProviders,
  updateLlmProvider,
} from "../../db/db.ts";
import { isMaskedSecret, json, readJson, record } from "../http.ts";
import { serializeLlm } from "../serializers.ts";
import { listCliProviderModels } from "../chat/cli-provider.ts";

function rejectCursorProvider(provider: string): Response | null {
  if (provider.toLowerCase() !== "cursor") return null;
  return json({
    error: "cursor_provider_removed",
    message:
      "Provider Cursor SDK telah dihapus. Gunakan cursor-cli, OpenAI, Anthropic, atau provider OpenAI-compatible.",
  }, 400);
}

function resolveMode(provider: string, mode: string): "api" | "mcp" | "cli" {
  if (isCliLlmProviderName(provider)) return "cli";
  if (mode === "mcp" || mode === "cli") return mode;
  return "api";
}

export async function listLlmHandler(): Promise<Response> {
  return json({ providers: (await listLlmProviders()).map(serializeLlm) });
}

export async function createLlmHandler(req: Request): Promise<Response> {
  const parsed = LlmProviderInput.safeParse(await readJson(req));
  if (!parsed.success) {
    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
  }
  const rejected = rejectCursorProvider(parsed.data.provider);
  if (rejected) return rejected;

  const provider = await createLlmProvider({
    id: crypto.randomUUID(),
    name: parsed.data.name,
    provider: parsed.data.provider,
    model: parsed.data.model,
    baseUrl: parsed.data.baseUrl,
    apiKey: parsed.data.apiKey,
    mode: resolveMode(parsed.data.provider, parsed.data.mode),
    config: parsed.data.config ?? {},
  });
  await record("llm.created", { name: provider.name });
  return json({ provider: serializeLlm((await getLlmProvider(provider.id)) ?? provider) }, 201);
}

export async function updateLlmHandler(providerId: string, req: Request): Promise<Response> {
  const existing = await getLlmProvider(providerId);
  if (!existing) return json({ error: "provider_not_found" }, 404);

  const parsed = LlmProviderInput.safeParse(await readJson(req));
  if (!parsed.success) {
    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
  }
  const rejected = rejectCursorProvider(parsed.data.provider);
  if (rejected) return rejected;

  const provider = await updateLlmProvider(providerId, {
    name: parsed.data.name,
    provider: parsed.data.provider,
    model: parsed.data.model,
    baseUrl: parsed.data.baseUrl,
    apiKey: isMaskedSecret(parsed.data.apiKey)
      ? (existing.api_key ?? undefined)
      : parsed.data.apiKey,
    mode: resolveMode(parsed.data.provider, parsed.data.mode),
    ...(parsed.data.config !== undefined ? { config: parsed.data.config } : {}),
  });
  await record("llm.saved", { providerId });
  return json({ provider: serializeLlm((await getLlmProvider(providerId)) ?? provider!) });
}

export async function deleteLlmHandler(providerId: string): Promise<Response> {
  const existing = await getLlmProvider(providerId);
  if (!existing) return json({ error: "provider_not_found" }, 404);
  await deleteLlmProvider(providerId);
  await record("llm.deleted", { providerId });
  return json({ ok: true });
}

export async function listCliModelsHandler(req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const body = await readJson(req).catch(() => ({}));
  const data = (body ?? {}) as Record<string, unknown>;
  const provider = typeof data.provider === "string" ? data.provider.trim() : "";
  if (!isCliLlmProviderName(provider)) {
    return json({ error: "invalid_input", message: "Provider CLI tidak dikenali." }, 400);
  }
  let apiKey = typeof data.apiKey === "string" ? data.apiKey.trim() : "";
  const providerId = typeof data.providerId === "string" ? data.providerId.trim() : "";
  if ((!apiKey || isMaskedSecret(apiKey)) && providerId) {
    apiKey = (await getLlmProvider(providerId))?.api_key?.trim() || "";
  }
  const command = typeof data.command === "string" ? data.command.trim() : undefined;
  try {
    const result = await listCliProviderModels({ provider, command, apiKey });
    return json(result);
  } catch (error) {
    return json({ error: "cli_models_failed", message: (error as Error).message }, 400);
  }
}
