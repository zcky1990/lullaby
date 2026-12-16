/**
 * Route PROD-8 (`LOCAL-8703B4`) — graf dependensi tiket + breakdown PRD.
 *
 * Modul mandiri (pola sama seperti `routes/doc-studio.ts`): mengembalikan
 * `null` bila path bukan milik modul ini, lalu dirangkai di `main.ts`
 * SEBELUM `router.ts` sehingga berkas router yang besar tidak perlu disentuh.
 *
 * Endpoint:
 * - `GET  /api/projects/:id/ticket-graph`      → node/edge + jalur kritis + blocker
 * - `POST /api/projects/:id/ticket-breakdown`  → PRD → epic/story (satu batch)
 */
import { getLlmProvider, getProject, listLocalTickets } from "../../db/db.ts";
import { breakdownTicketsFromDocument } from "../../tickets/breakdown.ts";
import { analyzeTicketGraph, parseDependsOn } from "../../tickets/graph.ts";
import { ticketKeyOf } from "../../tickets/status.ts";
import {
  readDocStudioConfig,
  resolveDocStudioProvider,
  resolveDocStudioRole,
} from "../docstudio/config.ts";
import { HttpError, isAuthorized, json, readJson, record } from "../http.ts";

const GRAPH_PATTERN = /^\/api\/projects\/([^/]+)\/ticket-graph$/;
const BREAKDOWN_PATTERN = /^\/api\/projects\/([^/]+)\/ticket-breakdown$/;
const VARIANTS = ["low", "medium", "high"] as const;

export type TicketGraphRoute =
  | { kind: "graph"; projectId: string }
  | { kind: "breakdown"; projectId: string };

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Pencocokan path + method (dipakai juga oleh test). */
export function matchTicketGraphRoute(
  pathname: string,
  method: string,
): TicketGraphRoute | null {
  const verb = method.toUpperCase();
  const graph = GRAPH_PATTERN.exec(pathname);
  if (graph && verb === "GET") {
    return { kind: "graph", projectId: safeDecode(graph[1]) };
  }
  const breakdown = BREAKDOWN_PATTERN.exec(pathname);
  if (breakdown && verb === "POST") {
    return { kind: "breakdown", projectId: safeDecode(breakdown[1]) };
  }
  return null;
}

function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) return json(error.body, error.status);
  return json({ error: (error as Error).message }, 500);
}

/** Payload graf: node = tiket lokal, edge = depends_on (blocker → dependent). */
async function handleGraph(projectId: string): Promise<Response> {
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  const rows = await listLocalTickets(projectId);
  const nodes = rows.map((row) => ({
    id: row.id,
    key: ticketKeyOf(row),
    title: row.title,
    status: row.status,
    type: row.type,
    priority: row.priority,
    parentId: row.parent_id ?? null,
    dependsOn: parseDependsOn(row.depends_on),
  }));
  const analysis = analyzeTicketGraph(nodes);
  const known = new Set(nodes.map((node) => node.id));
  const critical = new Set(analysis.criticalPath);
  const criticalEdge = new Set(analysis.criticalEdges.map(([from, to]) => `${from}->${to}`));
  const blocking = new Set(analysis.blocking);

  return json({
    nodes: nodes.map((node) => ({
      ...node,
      blocking: blocking.has(node.id),
      critical: critical.has(node.id),
    })),
    edges: nodes.flatMap((node) =>
      node.dependsOn
        .filter((dep) => known.has(dep))
        .map((dep) => ({
          from: dep,
          to: node.id,
          critical: criticalEdge.has(`${dep}->${node.id}`),
        }))
    ),
    order: analysis.order,
    criticalPath: analysis.criticalPath,
    cycle: analysis.cycle,
  });
}

async function resolveBreakdownProvider(providerId?: string) {
  if (providerId) {
    const explicit = await getLlmProvider(providerId);
    if (explicit) return explicit;
  }
  const cfg = await readDocStudioConfig();
  const role = await resolveDocStudioRole("prd", cfg);
  return await resolveDocStudioProvider(cfg, role);
}

function pickVariant(value: unknown): "low" | "medium" | "high" {
  const wanted = String(value ?? "").trim().toLowerCase();
  return VARIANTS.find((item) => item === wanted) ?? "medium";
}

async function handleBreakdown(projectId: string, req: Request): Promise<Response> {
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  const body = (await readJson(req)) as Record<string, unknown>;
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content) return json({ error: "content_required" }, 400);
  const title = typeof body.title === "string" && body.title.trim()
    ? body.title.trim().slice(0, 200)
    : "PRD";
  const providerId = typeof body.providerId === "string" ? body.providerId.trim() : "";
  const provider = await resolveBreakdownProvider(providerId || undefined);
  if (!provider) return json({ error: "llm_not_configured" }, 400);

  const result = await breakdownTicketsFromDocument({
    projectId,
    provider,
    title,
    content,
    variant: pickVariant(body.variant),
  });

  if (!result.ok) {
    return json(
      { error: result.error ?? "breakdown_failed", tickets: [], message: result.message },
      400,
    );
  }
  await record("tickets.breakdown", { projectId, count: result.tickets.length });
  return json({ tickets: result.tickets, message: result.message }, 201);
}

async function dispatch(route: TicketGraphRoute, req: Request): Promise<Response> {
  switch (route.kind) {
    case "graph":
      return await handleGraph(route.projectId);
    case "breakdown":
      return await handleBreakdown(route.projectId, req);
    default:
      return json({ error: "not_found" }, 404);
  }
}

/** Handler modul PROD-8; `null` bila path bukan milik modul ini. */
export async function handleTicketGraphRequest(req: Request): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const route = matchTicketGraphRoute(pathname, req.method);
  if (!route) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  try {
    return await dispatch(route, req);
  } catch (error) {
    return errorResponse(error);
  }
}
