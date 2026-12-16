import type { LinearConfig } from "../config/schema.ts";
import { htmlToPlainText } from "../core/html.ts";
import { canonicalTicketColumn, isCanonicalTicketColumn } from "../tickets/status.ts";
import { request, type TestResult, truncate } from "./http.ts";
import type { TicketDetail, TicketSummary } from "./jira.ts";

/**
 * Klien Linear (PROD-6).
 *
 * Linear **bukan REST**: satu endpoint GraphQL (`POST /graphql`) untuk semua
 * operasi. Perbedaan penting dari Jira/ClickUp:
 * - header `Authorization: <api key>` **tanpa** `Bearer `,
 * - error otentikasi/izin sering datang sebagai HTTP 200 + `errors[].extensions`
 *   (bukan status 401/403), jadi keduanya dipetakan ke `LinearError.status`.
 */
export const LINEAR_ENDPOINT = "https://api.linear.app/graphql";

const TEAM_STATES_QUERY = `query TeamStates($teamId: String!) {
  team(id: $teamId) {
    id
    states(first: 100) {
      nodes { id name type position }
    }
  }
}`;

const ISSUE_FIELDS = `
  id
  identifier
  title
  description
  url
  priority
  priorityLabel
  createdAt
  updatedAt
  state { name type }
  assignee { name email }
  labels { nodes { name } }
`;

export interface LinearState {
  id?: string;
  name?: string | null;
  type?: string | null;
}

export interface LinearIssueNode {
  id?: string;
  identifier?: string;
  title?: string;
  description?: string | null;
  url?: string;
  priority?: number | null;
  priorityLabel?: string | null;
  createdAt?: string;
  updatedAt?: string;
  state?: LinearState | null;
  assignee?: { name?: string | null; email?: string | null } | null;
  labels?: { nodes?: Array<{ name?: string | null }> } | null;
}

export class LinearError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "LinearError";
  }
}

function statusMessage(status: number): string {
  if (status === 401) {
    return "Ditolak (401): API key Linear tidak valid (header Authorization tanpa 'Bearer').";
  }
  if (status === 403) return "Ditolak (403): API key tidak punya akses ke resource Linear ini.";
  if (status === 404) return "Tidak ditemukan (404): periksa teamId/projectId/issue id.";
  if (status === 429) {
    return "Rate limit (429): Linear membatasi kompleksitas query; coba lagi nanti.";
  }
  return `Linear merespons HTTP ${status}.`;
}

function authHeader(cfg: LinearConfig): string | null {
  const apiKey = cfg.apiKey?.trim();
  return apiKey || null;
}

function graphqlErrorStatus(error: { extensions?: { code?: string; type?: string } }): number {
  const code = `${error.extensions?.code ?? ""} ${error.extensions?.type ?? ""}`.toUpperCase();
  if (/AUTHENTICATION|UNAUTHENTICATED|UNAUTHORIZED/.test(code)) return 401;
  if (/FORBIDDEN|PERMISSION/.test(code)) return 403;
  return 400;
}

interface GraphQLBody<T> {
  data?: T;
  errors?: Array<{ message?: string; extensions?: { code?: string; type?: string } }>;
}

async function query<T>(
  cfg: LinearConfig,
  document: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const authorization = authHeader(cfg);
  if (!authorization) throw new LinearError("API key Linear belum diisi.", 401);

  const res = await request(LINEAR_ENDPOINT, {
    method: "POST",
    // Linear tidak memakai "Bearer " — API key dikirim apa adanya.
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ query: document, variables }),
  });

  if (!res.ok) {
    throw new LinearError(`${statusMessage(res.status)} ${truncate(res.text, 200)}`, res.status);
  }

  let body: GraphQLBody<T>;
  try {
    body = JSON.parse(res.text || "{}") as GraphQLBody<T>;
  } catch {
    throw new LinearError("Respons Linear bukan JSON.", 502);
  }

  const first = body.errors?.[0];
  if (first) {
    const status = graphqlErrorStatus(first);
    throw new LinearError(
      `${statusMessage(status)} ${first.message ?? "GraphQL error"}`,
      status,
    );
  }
  if (!body.data) throw new LinearError("Linear tidak mengembalikan data.", 502);
  return body.data;
}

/* ------------------------------------------------------------------ *
 * Mapping state Linear → kolom Kanban lokal (via `src/tickets/status.ts`).
 * ------------------------------------------------------------------ */

/** Tipe state Linear → kolom kanonik (fallback saat nama state custom). */
const TYPE_TO_COLUMN: Record<string, string> = {
  triage: "Backlog",
  backlog: "Backlog",
  unstarted: "To Do",
  started: "In Progress",
  completed: "Done",
  canceled: "Backlog",
  cancelled: "Backlog",
};

/**
 * Petakan state Linear ke kolom Kanban lokal.
 *
 * Nama state lebih spesifik daripada tipe (mis. `In Review` → `Test`),
 * jadi `canonicalTicketColumn( nama )` dipakai lebih dulu; tipe Linear hanya
 * jadi fallback, dan `Canceled`/`Cancelled` selalu `Backlog`.
 */
export function mapLinearState(state?: LinearState | null): string {
  const type = `${state?.type ?? ""}`.trim().toLowerCase();
  if (type === "canceled" || type === "cancelled") return "Backlog";
  const byName = canonicalTicketColumn(state?.name ?? undefined);
  if (isCanonicalTicketColumn(byName)) return byName;
  return TYPE_TO_COLUMN[type] ?? byName;
}

/** Prioritas Linear: angka 0–4 dan `priorityLabel` → nama prioritas lokal. */
export function mapLinearPriority(node: {
  priority?: number | null;
  priorityLabel?: string | null;
}): string | undefined {
  const label = node.priorityLabel?.trim();
  if (label && !/^no priority$/i.test(label)) {
    if (/urgent/i.test(label)) return "Urgent";
    if (/high/i.test(label)) return "High";
    if (/medium|normal/i.test(label)) return "Medium";
    if (/low/i.test(label)) return "Low";
    return label;
  }
  switch (node.priority) {
    case 1:
      return "Urgent";
    case 2:
      return "High";
    case 3:
      return "Medium";
    case 4:
      return "Low";
    default:
      return undefined;
  }
}

function priorityToLinear(name?: string): number | undefined {
  if (!name) return undefined;
  const lower = name.toLowerCase();
  if (lower === "urgent") return 1;
  if (lower === "high") return 2;
  if (lower === "medium" || lower === "normal") return 3;
  if (lower === "low") return 4;
  return undefined;
}

function assigneeName(node: LinearIssueNode): string | undefined {
  const name = node.assignee?.name?.trim();
  if (name) return name;
  return node.assignee?.email?.trim() || undefined;
}

function issueUrl(node: LinearIssueNode): string {
  return typeof node.url === "string" && node.url ? node.url : "";
}

export function mapLinearIssue(
  node: LinearIssueNode,
): TicketSummary & { source: "linear" } {
  return {
    key: String(node.identifier ?? node.id ?? ""),
    summary: String(node.title ?? ""),
    status: mapLinearState(node.state),
    assignee: assigneeName(node),
    priority: mapLinearPriority(node),
    url: issueUrl(node),
    source: "linear",
  };
}

export function mapLinearIssueDetail(
  node: LinearIssueNode,
): TicketDetail & { source: "linear" } {
  const summary = mapLinearIssue(node);
  return {
    ...summary,
    reporter: undefined,
    type: "Issue",
    created: node.createdAt,
    updated: node.updatedAt,
    labels: (node.labels?.nodes ?? [])
      .map((label) => label.name?.trim() ?? "")
      .filter(Boolean),
    description: typeof node.description === "string" ? node.description : "",
  };
}

/* ------------------------------------------------------------------ *
 * Operasi
 * ------------------------------------------------------------------ */

export async function testLinear(cfg: LinearConfig): Promise<TestResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  if (!authHeader(cfg)) {
    return { ok: false, message: "API key Linear belum diisi.", latencyMs: elapsed() };
  }

  try {
    const data = await query<{ viewer?: { name?: string; email?: string } }>(
      cfg,
      "query Viewer { viewer { id name email } }",
    );
    const viewer = data.viewer?.name || data.viewer?.email;
    return {
      ok: true,
      status: 200,
      message: viewer ? `Terhubung sebagai ${viewer}.` : "Koneksi Linear berhasil.",
      latencyMs: elapsed(),
    };
  } catch (error) {
    const status = error instanceof LinearError ? error.status : undefined;
    return {
      ok: false,
      status,
      message: `Gagal menghubungi Linear: ${(error as Error).message}`,
      latencyMs: elapsed(),
    };
  }
}

export interface LinearTeam {
  id: string;
  key?: string;
  name?: string;
}

export async function listLinearTeams(cfg: LinearConfig): Promise<LinearTeam[]> {
  const data = await query<{
    teams?: { nodes?: Array<{ id?: string; key?: string; name?: string }> };
  }>(
    cfg,
    "query Teams { teams(first: 50) { nodes { id key name } } }",
  );
  return (data.teams?.nodes ?? [])
    .map((team) => ({
      id: String(team.id ?? ""),
      key: team.key ?? undefined,
      name: team.name ?? undefined,
    }))
    .filter((team) => team.id);
}

export interface LinearIssuePage {
  tickets: Array<TicketSummary & { source: "linear" }>;
  nextCursor?: string;
}

const ISSUES_QUERY = `query Issues($filter: IssueFilter, $first: Int!, $after: String) {
  issues(first: $first, after: $after, filter: $filter) {
    nodes {${ISSUE_FIELDS}}
    pageInfo { hasNextPage endCursor }
  }
}`;

/** Satu halaman issue Linear (opsional difilter ke `teamIds`). */
export async function listLinearIssues(
  cfg: LinearConfig,
  teamIds?: string[],
  cursor?: string | null,
): Promise<LinearIssuePage> {
  const ids = (teamIds ?? []).map((id) => id.trim()).filter(Boolean);
  const data = await query<{
    issues?: {
      nodes?: LinearIssueNode[];
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    };
  }>(cfg, ISSUES_QUERY, {
    filter: ids.length ? { team: { id: { in: ids } } } : undefined,
    first: 50,
    after: cursor ?? undefined,
  });

  const pageInfo = data.issues?.pageInfo;
  return {
    tickets: (data.issues?.nodes ?? []).map((node) => mapLinearIssue(node)),
    nextCursor: pageInfo?.hasNextPage && pageInfo.endCursor ? pageInfo.endCursor : undefined,
  };
}

/** Semua issue Linear milik `cfg.teamId` (maks 5 halaman / 250 issue). */
export async function listTickets(
  cfg: LinearConfig,
): Promise<Array<TicketSummary & { source: "linear" }>> {
  const teamIds = cfg.teamId?.trim() ? [cfg.teamId.trim()] : undefined;
  const tickets: Array<TicketSummary & { source: "linear" }> = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const result = await listLinearIssues(cfg, teamIds, cursor);
    tickets.push(...result.tickets);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return tickets;
}

/** Detail satu issue: `id` Linear (UUID) atau identifier (`ENG-123`). */
export async function getTicket(
  cfg: LinearConfig,
  idOrIdentifier: string,
): Promise<TicketDetail & { source: "linear" }> {
  const data = await query<{ issue?: LinearIssueNode | null }>(
    cfg,
    `query Issue($id: String!) { issue(id: $id) {${ISSUE_FIELDS}} }`,
    { id: idOrIdentifier },
  );
  if (!data.issue) throw new LinearError(`Issue Linear "${idOrIdentifier}" tidak ditemukan.`, 404);
  return mapLinearIssueDetail(data.issue);
}

export interface CreateTicketInput {
  summary: string;
  description?: string;
  status?: string;
  priority?: string;
  labels?: string[];
}

export async function createLinearIssue(
  cfg: LinearConfig,
  input: CreateTicketInput,
): Promise<{ key: string; id: string; url: string }> {
  const teamId = cfg.teamId?.trim();
  if (!teamId) throw new LinearError("Team ID Linear belum diisi.", 400);

  const payload: Record<string, unknown> = {
    teamId,
    title: input.summary,
  };
  if (input.description) payload.description = htmlToPlainText(input.description);
  const priority = priorityToLinear(input.priority);
  if (priority != null) payload.priority = priority;
  const projectId = cfg.projectId?.trim();
  if (projectId) payload.projectId = projectId;

  const data = await query<{
    issueCreate?: {
      success?: boolean;
      issue?: { id?: string; identifier?: string; url?: string } | null;
    };
  }>(
    cfg,
    `mutation IssueCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue { id identifier url }
  }
}`,
    { input: payload },
  );

  const issue = data.issueCreate?.issue;
  if (!data.issueCreate?.success || !issue?.identifier) {
    throw new LinearError("Linear tidak mengembalikan issue yang dibuat.", 502);
  }
  return {
    key: issue.identifier,
    id: String(issue.id ?? ""),
    url: issue.url ?? "",
  };
}

async function teamStates(
  cfg: LinearConfig,
  teamId: string,
): Promise<Array<{ id: string; name: string; type: string }>> {
  const data = await query<{
    team?: { states?: { nodes?: Array<{ id?: string; name?: string; type?: string }> } } | null;
  }>(cfg, TEAM_STATES_QUERY, { teamId });
  return (data.team?.states?.nodes ?? [])
    .map((state) => ({
      id: String(state.id ?? ""),
      name: String(state.name ?? ""),
      type: String(state.type ?? ""),
    }))
    .filter((state) => state.id);
}

/**
 * Cari workflow state Linear untuk status target: cocokkan nama dulu, lalu
 * bandingkan kolom kanonik hasil mapping state.
 */
export function pickLinearState<T extends { name?: string; type?: string }>(
  states: T[],
  targetStatus: string,
): T | undefined {
  const target = targetStatus.trim().toLowerCase();
  const exact = states.find((state) => (state.name ?? "").trim().toLowerCase() === target);
  if (exact) return exact;
  const column = canonicalTicketColumn(targetStatus);
  return states.find((state) => mapLinearState(state) === column);
}

export async function updateLinearIssueState(
  cfg: LinearConfig,
  issueId: string,
  targetStatus: string,
): Promise<void> {
  const teamId = cfg.teamId?.trim();
  if (!teamId) throw new LinearError("Team ID Linear belum diisi.", 400);

  const states = await teamStates(cfg, teamId);
  const match = pickLinearState(states, targetStatus);
  if (!match) {
    const available = states.map((state) => state.name).join(", ") || "(tidak ada)";
    throw new LinearError(
      `State Linear untuk "${targetStatus}" tidak ditemukan. Tersedia: ${available}`,
      400,
    );
  }

  const data = await query<{ issueUpdate?: { success?: boolean } }>(
    cfg,
    `mutation IssueUpdate($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) { success issue { id identifier } }
}`,
    { id: issueId, input: { stateId: match.id } },
  );
  if (!data.issueUpdate?.success) {
    throw new LinearError(`Linear menolak perubahan state issue ${issueId}.`, 502);
  }
}

/** Alias supaya pemanggil bisa memakai nama yang sama dengan provider lain. */
export const transitionTicket = updateLinearIssueState;
export const createTicket = createLinearIssue;
