/**
 * NEXT-11 (LOCAL-A270CD) — incoming webhook trigger + secret per workflow.
 *
 * ```
 * POST /api/hooks/workflows/:projectId/:slug            (publik; auth token workflow)
 * GET  /api/projects/:id/workflows/:slug/webhook         info URL + status secret
 * POST /api/projects/:id/workflows/:slug/webhook-secret  rotate secret (token tampil sekali)
 * ```
 *
 * Guard `SEC-1`:
 * - route webhook **tidak** memakai cookie/`x-app-token` sesi aplikasi, jadi
 *   tidak ada permukaan CSRF; request yang membawa `Origin` ditolak 403 karena
 *   browser cross-site selalu mengirimnya (curl/script lokal tidak).
 * - tidak ada header CORS yang dipancarkan → browser tidak bisa membaca respons.
 * - body dibatasi `WEBHOOK_MAX_BODY_BYTES`, rate-limit per workflow
 *   (`WEBHOOK_RATE_MAX`/menit) → 429 + `Retry-After`.
 * - `X-Lullaby-Signature` (HMAC-SHA256) opsional; bila dipakai wajib disertai
 *   `X-Lullaby-Timestamp` segar + `X-Lullaby-Nonce` sekali pakai (anti-replay).
 */
import { getProject } from "../../db/db.ts";
import { isAuthorized, json, record } from "../http.ts";
import { parseWorkflow } from "../workflow/parse.ts";
import { startWorkflowRun } from "../workflow/runner.ts";
import { readWorkflow, type WorkflowProject } from "../workflow/store.ts";
import { WorkflowError, type WorkflowDefinition } from "../workflow/types.ts";
import {
  authenticateWebhookRequest,
  checkWebhookRateLimit,
  readWebhookCredentials,
  WEBHOOK_MAX_BODY_BYTES,
  webhookPayloadParams,
} from "../workflow/webhook.ts";
import {
  readWorkflowWebhookStatus,
  readWorkflowWebhookToken,
  rotateWorkflowWebhookSecret,
} from "../workflow/webhook-secrets.ts";

const HOOK_PATTERN = /^\/api\/hooks\/workflows\/([^/]+)\/([^/]+)$/;
const SECRET_SUFFIX_PATTERN =
  /^\/api\/projects\/([^/]+)\/workflows\/([^/]+)\/(webhook|webhook-secret)$/;

interface LoadedWorkflow {
  yaml: string;
  path: string;
  definition: WorkflowDefinition;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hookPath(projectId: string, slug: string): string {
  return `/api/hooks/workflows/${encodeURIComponent(projectId)}/${encodeURIComponent(slug)}`;
}

async function projectFor(projectId: string): Promise<WorkflowProject | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  return { id: project.id, name: project.name, workspace_path: project.workspace_path };
}

function workflowError(error: unknown): Response {
  if (error instanceof WorkflowError) {
    return json({ error: "invalid_workflow", message: error.message, issues: error.issues }, 400);
  }
  return json({ error: "workflow_failed", message: (error as Error).message }, 400);
}

function rateLimited(retryAfterSec: number): Response {
  return new Response(JSON.stringify({ error: "rate_limited", retryAfterSec }), {
    status: 429,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "retry-after": String(retryAfterSec),
    },
  });
}

async function loadWorkflow(
  project: WorkflowProject,
  slug: string,
): Promise<LoadedWorkflow | Response> {
  try {
    const read = await readWorkflow(project, slug);
    return { yaml: read.yaml, path: read.path, definition: parseWorkflow(read.yaml, slug) };
  } catch (error) {
    if (error instanceof WorkflowError && error.message.includes("tidak ditemukan")) {
      return json({ error: "workflow_not_found" }, 404);
    }
    return workflowError(error);
  }
}

async function handleHook(projectId: string, slug: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  // SEC-1: browser cross-site selalu mengirim `Origin`; endpoint ini bukan
  // untuk browser (token workflow ada di header, bukan cookie).
  if (req.headers.has("origin")) {
    return json({
      error: "origin_not_allowed",
      message: "Webhook hanya menerima request non-browser (tanpa header Origin).",
    }, 403);
  }

  const limit = checkWebhookRateLimit(`${projectId}:${slug}`);
  if (!limit.allowed) return rateLimited(limit.retryAfterSec);

  const rawBody = await req.text();
  if (rawBody.length > WEBHOOK_MAX_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }
  let payload: Record<string, unknown> = {};
  if (rawBody.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json({ error: "invalid_payload", message: "Payload harus objek JSON." }, 400);
    }
    payload = parsed as Record<string, unknown>;
  }

  const project = await projectFor(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  const loaded = await loadWorkflow(project, slug);
  if (loaded instanceof Response) return loaded;
  const { definition, yaml, path: workflowPath } = loaded;

  if (definition.trigger !== "webhook") {
    return json({
      error: "webhook_not_enabled",
      message: "Tambahkan `trigger: webhook` di YAML workflow lalu simpan.",
    }, 409);
  }

  const secret = await readWorkflowWebhookToken(projectId, slug);
  if (!secret) {
    return json({
      error: "webhook_not_configured",
      message: "Secret webhook belum ada. Rotate secret di tab Workflow.",
    }, 401);
  }

  const auth = await authenticateWebhookRequest({
    secret,
    body: rawBody,
    credentials: readWebhookCredentials(req.headers),
    namespace: `${projectId}:${slug}`,
  });
  if (!auth.ok) return json({ error: auth.error }, 401);

  if (!project.workspace_path) {
    return json({ error: "workspace_required", message: "Workspace project belum diatur." }, 400);
  }

  const params = webhookPayloadParams(definition, payload, rawBody);
  try {
    const runId = await startWorkflowRun({
      project,
      projectId,
      slug,
      definition,
      yaml,
      workflowPath,
      params,
      trigger: "webhook",
    });
    await record("workflow.webhook.received", { projectId, slug, runId, authMode: auth.mode });
    return json({ ok: true, runId }, 202);
  } catch (error) {
    if (error instanceof Error && error.message.includes("sedang berjalan")) {
      return json({ error: "run_in_progress", message: error.message }, 409);
    }
    return workflowError(error);
  }
}

async function handleWebhookInfo(
  projectId: string,
  slug: string,
  url: URL,
  req: Request,
): Promise<Response> {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  const project = await projectFor(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  const loaded = await loadWorkflow(project, slug);
  if (loaded instanceof Response) return loaded;

  const status = await readWorkflowWebhookStatus(projectId, slug);
  const path = hookPath(projectId, slug);
  return json({
    webhook: {
      enabled: loaded.definition.trigger === "webhook",
      path,
      url: `${url.origin}${path}`,
      configured: status.configured,
      createdAt: status.createdAt,
      rotatedAt: status.rotatedAt,
    },
  });
}

async function handleWebhookSecretRotate(
  projectId: string,
  slug: string,
  url: URL,
  req: Request,
): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  const project = await projectFor(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  const loaded = await loadWorkflow(project, slug);
  if (loaded instanceof Response) return loaded;
  if (loaded.definition.trigger !== "webhook") {
    return json({
      error: "webhook_not_enabled",
      message: "Tambahkan `trigger: webhook` di YAML workflow lalu simpan.",
    }, 409);
  }

  const rotated = await rotateWorkflowWebhookSecret(projectId, slug);
  await record("workflow.webhook.rotated", { projectId, slug });
  const path = hookPath(projectId, slug);
  return json({
    token: rotated.token,
    webhook: {
      enabled: true,
      path,
      url: `${url.origin}${path}`,
      configured: true,
      createdAt: rotated.createdAt,
      rotatedAt: rotated.rotatedAt,
    },
  });
}

export async function handleWorkflowHookRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);

  const hook = HOOK_PATTERN.exec(url.pathname);
  if (hook) {
    return await handleHook(safeDecode(hook[1]), safeDecode(hook[2]), req);
  }

  const match = SECRET_SUFFIX_PATTERN.exec(url.pathname);
  if (!match) return null;
  const projectId = safeDecode(match[1]);
  const slug = safeDecode(match[2]);
  if (match[3] === "webhook") {
    return await handleWebhookInfo(projectId, slug, url, req);
  }
  return await handleWebhookSecretRotate(projectId, slug, url, req);
}
