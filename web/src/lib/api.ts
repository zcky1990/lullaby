import { ApiError } from "@/lib/api-error";

export { ApiError };

export interface Project {
  id: string;
  name: string;
  workspace_path: string | null;
  document_path: string | null;
  docmost_space_id: string | null;
  jira_project_key: string | null;
  github_repo: string | null;
  created_at: string;
  updated_at: string;
}

export interface Integration {
  kind: string;
  mode: string;
  config: Record<string, unknown>;
  updatedAt: string;
  hasSecrets?: boolean;
}

export interface LlmCliConfig {
  command?: string;
  extraArgs?: string[];
  sandbox?: "default" | "enabled" | "disabled";
  allowEdits?: boolean;
  autoApprove?: boolean;
  timeoutSec?: number;
}

export interface LlmProvider {
  id: string;
  name: string;
  provider: string;
  model: string | null;
  baseUrl: string | null;
  apiKey: string | null;
  hasApiKey?: boolean;
  mode: string;
  config?: LlmCliConfig | Record<string, unknown>;
  updatedAt: string;
}

export const SECRET_MASK = "••••••••";

export interface ProjectDetail {
  project: Project;
  integrations: Integration[];
}

export interface TestResult {
  ok: boolean;
  status?: number;
  message: string;
  detail?: unknown;
  latencyMs: number;
}

export type DocumentSource = "docmost" | "notion" | "confluence";

export interface DocSummary {
  id: string;
  title: string;
  spaceId?: string;
  hasChildren?: boolean;
  children?: DocSummary[];
}

export interface DocContent {
  id: string;
  title?: string;
  content: string;
}

export interface McpServer {
  id: string;
  name: string;
  transport: "stdio" | "http";
  command?: string;
  args: string[];
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled: boolean;
}

export interface Role {
  id: string;
  name: string;
  description?: string;
  persona: string;
  providerId?: string;
  updatedAt: string;
}

export interface GitFile {
  path: string;
  status: string;
  staged: boolean;
  untracked: boolean;
}

export interface GitStatus {
  branch: string;
  ahead: number;
  behind: number;
  staged: GitFile[];
  unstaged: GitFile[];
  untracked: GitFile[];
  clean: boolean;
}

export interface GitBranch {
  name: string;
  current: boolean;
}

export interface GitRemoteBranch {
  name: string;
  remote: string;
  shortName: string;
}

export interface GitStash {
  index: number;
  label: string;
  message: string;
}

export interface GitCommit {
  hash: string;
  short: string;
  subject: string;
  author: string;
  date: string;
  refs: string;
}

export interface GitCommitDetail extends GitCommit {
  body: string;
  diff: string;
}

/**
 * VSX-8 (LOCAL-EC43A3): dua sisi isi file untuk diff editor Monaco +
 * `git diff --unified=0` untuk penanda gutter editor.
 */
export interface GitFileViewResponse {
  original: string;
  modified: string;
  unified0: string;
  binary: boolean;
  truncated: boolean;
  untracked: boolean;
}

/**
 * NEXT-14 (LOCAL-94755A): Test Explorer — runner terdeteksi + state run
 * terakhir. Parsing output tetap di klien (`lib/tests-parse.ts`).
 */
export interface TestRunnerInfo {
  id: string;
  kind: string;
  label: string;
  /** Direktori relatif workspace tempat runner dijalankan ("" = root). */
  cwd: string;
  manifest: string;
  task?: string;
  script?: string;
}

export type TestRunStatus = "running" | "passed" | "failed" | "canceled" | "error";

export interface TestRunState {
  id: string;
  projectId: string;
  runnerId: string;
  runnerLabel: string;
  kind: string;
  command: string;
  files: string[];
  status: TestRunStatus;
  exitCode: number | null;
  startedAt: string;
  finishedAt?: string;
  durationMs: number;
  output: string;
  error?: string;
}

export interface TestsStateResponse {
  workspace: string;
  runners: TestRunnerInfo[];
  run: TestRunState | null;
  running: boolean;
}

export type WorkflowRunStatus =
  | "running"
  | "success"
  | "failed"
  | "canceled"
  | "interrupted";

export type WorkflowStepStatus =
  | "pending"
  | "running"
  | "success"
  | "failed"
  | "skipped"
  | "canceled";

export interface WorkflowRunSummary {
  id: string;
  workflowSlug: string;
  workflowName: string;
  status: WorkflowRunStatus;
  trigger: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
  continuable?: boolean;
}

export interface WorkflowRunStep {
  id: string;
  stepId: string;
  status: WorkflowStepStatus;
  command: string;
  exitCode?: number;
  log: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface WorkflowEventTrigger {
  event: string;
  status?: string;
}

export interface WorkflowScheduleInfo {
  cron?: string;
  timezone?: string;
  enabled: boolean;
  events: WorkflowEventTrigger[];
  nextRunAt?: string;
  lastRunAt?: string;
  lastRunId?: string;
}

/** NEXT-11: `webhook` membuka `POST /api/hooks/workflows/:projectId/:slug`. */
export type WorkflowTrigger = "manual" | "webhook";

/** NEXT-11: URL webhook + status secret (token hanya tampil saat rotate). */
export interface WorkflowWebhookInfo {
  enabled: boolean;
  path: string;
  url: string;
  configured: boolean;
  createdAt?: string;
  rotatedAt?: string;
}

export interface WorkflowSummary {
  slug: string;
  name: string;
  description?: string;
  path: string;
  source: "workspace" | "app";
  updatedAt?: string;
  stepCount: number;
  trigger?: WorkflowTrigger;
  schedule?: WorkflowScheduleInfo;
  error?: string;
  lastRun?: WorkflowRunSummary;
}

export interface WorkflowLlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface WorkflowLlmWith {
  prompt?: string;
  messages?: WorkflowLlmMessage[];
  system?: string;
  provider?: string;
  role?: string;
  session?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  mode?: "plan" | "build";
  skill?: string;
  variant?: "short" | "medium" | "long";
  maxSteps?: number;
}

export interface WorkflowRouterWith {
  value: string;
  routes: Record<string, string[]>;
  loopBacks: string[];
  maxLoops: number;
}

export type WorkflowParamType = "string" | "integer" | "number" | "boolean" | "agent";

export interface WorkflowParam {
  name: string;
  type?: WorkflowParamType;
  default?: string;
  description?: string;
}

export interface WorkflowNotifyWith {
  channel: string;
  message: string;
}

export interface WorkflowDefinitionStep {
  id: string;
  kind: "shell" | "llm" | "agent" | "router" | "notify";
  run?: string;
  action?: string;
  with?: WorkflowLlmWith;
  router?: WorkflowRouterWith;
  notify?: WorkflowNotifyWith;
  output?: string;
  outputs: string[];
  depends: string[];
  env: Record<string, string>;
  workingDir?: string;
  retry: { limit: number; intervalSec: number };
  timeoutSec?: number;
  continueOn?: string;
  next: string[];
  routeGate?: { routerId: string };
}

export interface WorkflowDefinition {
  name: string;
  description?: string;
  type?: string;
  trigger?: WorkflowTrigger;
  params: WorkflowParam[];
  env: Record<string, string>;
  workingDir?: string;
  timeoutSec?: number;
  llm?: {
    provider?: string;
    model?: string;
    role?: string;
    session?: string;
    system?: string;
    temperature?: number;
  };
  schedule?: {
    cron: string;
    enabled: boolean;
    timezone?: string;
  };
  on?: WorkflowEventTrigger[];
  steps: WorkflowDefinitionStep[];
  layers: string[][];
}

export type NotificationChannelType = "slack" | "google_chat" | "discord" | "webhook";

export interface NotificationChannel {
  id: string;
  name: string;
  type: NotificationChannelType;
  enabled: boolean;
  webhookUrl: string;
}

export interface NotificationSettings {
  channels: NotificationChannel[];
}

export interface PromptsSettings {
  systemPrompt: string;
  planPrompt: string;
  defaultSystemPrompt: string;
  defaultPlanPrompt: string;
  customized: { systemPrompt: boolean; planPrompt: boolean };
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpSettingsResponse {
  servers: McpServer[];
  enabled: boolean;
  injectIntoChat: boolean;
  disabledTools: string[];
}

export interface ChatToolCatalogEntry {
  name: string;
  description: string;
  requiresApproval: boolean;
}

export type WriteReviewMode = "end" | "before";

/** BG-2: perilaku saat window ditutup sementara run chat masih berjalan. */
export type ChatBackgroundMode = "off" | "park" | "background";

export interface ChatToolsSettingsResponse {
  autoApproveWrites: boolean;
  disabledTools: string[];
  autoApproveTools: string[];
  /** null = unlimited (OpenCode-style). */
  maxSteps: number | null;
  writeReviewMode: WriteReviewMode;
  /** Hours to keep deferred-review runs (default 24). */
  reviewKeepHours: number;
  /** NEXT-4: auto-compaction saat context window melewati ambang. */
  autoCompact?: boolean;
  /** NEXT-4: ambang fraksi 0–1 (default 0.8). */
  autoCompactThreshold?: number;
  /** BG-2: mode efektif menutup window saat run chat berjalan. */
  chatBackgroundMode?: ChatBackgroundMode;
  /** Sakelar lama (master switch) yang dipakai server. */
  keepRunningOnClose?: boolean;
  tools: ChatToolCatalogEntry[];
}

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  source: "global" | "workspace" | "project" | "builtin";
  path: string;
  enabled: boolean;
}

export interface SkillsResponse {
  enabled: boolean;
  disabled: string[];
  globalPath: string;
  builtinPath: string;
  workspacePath: string | null;
  projectPath: string | null;
  skills: SkillInfo[];
}

export interface LocalDocSummary {
  id: string;
  path: string;
  title: string;
  syncStatus: "local" | "synced" | "error";
  pageId?: string;
  syncTarget?: DocumentSource;
  syncError?: string;
}

export interface LocalDocContent extends LocalDocSummary {
  content: string;
}

export interface LocalDocumentsResponse {
  configured: boolean;
  path?: string;
  error?: string;
  documents: LocalDocSummary[];
}

export type TicketSource = "local" | "jira" | "clickup" | "linear";
export type TicketProvider = "jira" | "clickup" | "linear";

export interface TicketSummary {
  key: string;
  summary: string;
  description?: string;
  status?: string;
  assignee?: string;
  priority?: string;
  url: string;
  source?: TicketSource;
  localId?: string;
  parentId?: string | null;
  dependsOn?: string[];
  relatedTo?: string[];
  syncStatus?: "local" | "synced" | "error";
  syncProvider?: TicketProvider | string;
  syncError?: string;
}

export interface TicketDetail {
  key: string;
  summary: string;
  status?: string;
  priority?: string;
  assignee?: string;
  reporter?: string;
  type?: string;
  created?: string;
  updated?: string;
  labels: string[];
  description: string;
  url: string;
  source?: TicketSource;
  localId?: string;
  parentId?: string | null;
  dependsOn?: string[];
  relatedTo?: string[];
  syncStatus?: "local" | "synced" | "error";
  syncProvider?: TicketProvider | string;
  syncError?: string;
}

export interface LocalTicketPayload {
  title: string;
  description?: string;
  status?: string;
  priority?: string | null;
  type?: string;
  assignee?: string;
  labels?: string[];
  parentId?: string | null;
  dependsOn?: string[];
  relatedTo?: string[];
}

/** PROD-8: graf dependensi tiket (node = tiket, edge = dependsOn). */
export interface TicketGraphResponse {
  nodes: Array<{
    id: string;
    key: string;
    title: string;
    status?: string;
    type?: string;
    priority?: string | null;
    parentId?: string | null;
    dependsOn: string[];
    /** true = tiket ini memblokir tiket lain yang belum selesai. */
    blocking: boolean;
    /** true = bagian dari jalur kritis. */
    critical: boolean;
  }>;
  edges: Array<{ from: string; to: string; critical: boolean }>;
  order: string[];
  criticalPath: string[];
  cycle: string[] | null;
}

/** PROD-8: hasil breakdown PRD → epic/story (satu batch, rollback bila gagal). */
export interface TicketBreakdownResult {
  tickets: Array<{ id: string; key: string; title: string; type?: string; parentId?: string | null; dependsOn?: string[] }>;
  message: string;
}

export type ChatMode = "plan" | "build";
export type TerminalShell = "zsh" | "bash";

export type LspMode = "local" | "npx";

export interface LspServer {
  id?: string;
  name: string;
  languages: string[];
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
  mode: LspMode;
  initializationOptions?: Record<string, unknown>;
}

export interface LspSettings {
  enabled: boolean;
  servers: LspServer[];
}

export interface LspPresetVariant {
  label: string;
  mode: LspMode;
  command: string;
  args: string[];
}

export interface LspPreset {
  id: string;
  name: string;
  languages: string[];
  note?: string;
  variants: LspPresetVariant[];
}

export interface UiPreferences {
  theme?: "light" | "dark" | "system";
  colorTheme?:
    | "vscode"
    | "shadcn"
    | "claude"
    | "supabase"
    | "lullaby"
    | "apple"
    | "apple-glass";
  appFont?: "system" | "inter" | "manrope" | "jetbrains";
  editorTheme?: "auto" | "vs" | "vs-dark" | "hc-black" | "hc-light";
  editorFont?: "jetbrains" | "fira" | "menlo" | "consolas" | "monospace";
  editorFontSize?: number;
  chatFont?: "system" | "inter" | "manrope" | "jetbrains";
  chatFontSize?: number;
  iconSize?: "sm" | "md" | "lg";
  iconWeight?: "light" | "regular" | "bold";
  iconStyle?: "outline" | "rounded" | "toon" | "pixel" | "neon";
  language?: "id" | "en";
  /** NEXT-13: override keybinding (`command id` → chord kanonik, "" = unbind). */
  keybindings?: Record<string, string>;
}

export interface LspProbeResult {
  found: boolean;
  path?: string;
  command: string;
}

export interface ChatPending {
  id: string;
  tool: string;
  summary: string;
}

export interface ChatAttachment {
  type: "image" | "text" | "workspace";
  name: string;
  mime?: string;
  path?: string;
  data?: string;
}

export interface FileChange {
  path: string;
  action: "create" | "update";
  diff: string;
  added: number;
  removed: number;
}

export interface DiffHunkLine {
  type: " " | "+" | "-";
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface PendingHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffHunkLine[];
  decision: "pending" | "accepted" | "rejected";
}

export interface PendingFileChange {
  callId: string;
  path: string;
  action: "create" | "update";
  added: number;
  removed: number;
  hunks: PendingHunk[];
}

export interface CreatedTicket {
  id: string;
  key: string;
  title: string;
}

export type ChatResponse =
  | {
    status: "done";
    message: string;
    sessionId: string;
    changes: FileChange[];
    createdTickets: CreatedTicket[];
    /** Present when the finished run still offers an end-of-run review. */
    runId?: string;
    pendingChanges?: PendingFileChange[];
    reviewDeferred?: boolean;
  }
  | {
    status: "approval_required";
    runId: string;
    pending: ChatPending[];
    pendingChanges: PendingFileChange[];
    sessionId: string;
    changes: FileChange[];
    createdTickets: CreatedTicket[];
  }
  | { status: "error"; error: string; sessionId?: string }
  | { status: "cancelled"; message: string; sessionId: string };

export type ChatStepKind = "thinking" | "tool" | "approval" | "permission" | "assistant";

export interface ChatStep {
  id: string;
  kind: ChatStepKind;
  status: "running" | "done" | "error";
  title: string;
  detail?: string;
  toolName?: string;
  ts: number;
  runId?: string;
  projectId?: string;
  sessionId?: string;
}

/** NEXT-3: kategori mention konteks di composer chat. */
export type ChatMentionKind = "file" | "doc" | "ticket" | "git" | "problems" | "api";

export interface ChatMentionProblem {
  path: string;
  line: number;
  column: number;
  severity: string;
  message: string;
  source?: string;
}

/** Referensi mentah yang di-resolve server saat pesan dikirim. */
export interface ChatMentionRef {
  kind: ChatMentionKind;
  /** Path file, path/pageId dokumen, key tiket, `<koleksi>/<request>`, `diff|branch`. */
  value?: string;
  source?: string;
  /** Snapshot diagnostics editor untuk `@problems` (hanya error/warning). */
  problems?: ChatMentionProblem[];
}

export interface ChatRequestPayload {
  providerId?: string;
  model?: string;
  sessionId?: string;
  roleId?: string;
  skillName?: string;
  variant?: string;
  mode?: ChatMode;
  /** NEXT-3: mention konteks; server me-resolve isinya sebelum run dimulai. */
  mentions?: ChatMentionRef[];
  /** NEXT-6: jalankan Build di git worktree terisolasi (working tree utama aman). */
  isolatedWorktree?: boolean;
  /** New turn(s) only; server loads prior transcript from sessionId. */
  messages: { role: string; content: string; attachments?: ChatAttachment[] }[];
}

/** NEXT-6: worktree agent (Build paralel / "Dream Mode"). */
export interface AgentWorktree {
  path: string;
  branch: string;
  head: string | null;
  baseBranch: string;
  baseRef: string | null;
  commits: number;
  dirty: boolean;
  active: boolean;
  run: {
    runId: string;
    sessionId: string;
    status: string;
    createdAt: string;
  } | null;
}

export interface AgentWorktreeFileChange {
  status: string;
  path: string;
  untracked: boolean;
}

export interface AgentWorktreeDiff {
  path: string;
  branch: string;
  baseBranch: string;
  baseRef: string | null;
  stat: string;
  diff: string;
  files: AgentWorktreeFileChange[];
  commits: number;
  truncated: boolean;
}

export type AgentWorktreeMergeMode = "merge" | "cherry-pick";

export interface AutomationSettings {
  autoBuildOnInProgress: boolean;
  /** NEXT-6: auto-build dijalankan di worktree git terisolasi. */
  autoBuildIsolatedWorktree: boolean;
  autoTransitionAfterBuild: boolean;
  autoOpenPrAfterReview: boolean;
}

export interface ChatStreamOptions {
  onStep?: (step: ChatStep) => void;
  signal?: AbortSignal;
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: string;
  source?: "app" | "cursor";
  cursorAgentId?: string;
}

export interface ChatSessionDetail {
  session: ChatSession;
  messages: Array<{
    role: "user" | "assistant";
    content: string;
    changes?: FileChange[];
  }>;
}

export interface DocumentsResponse {
  configured: boolean;
  source?: DocumentSource;
  error?: string;
  documents: DocSummary[];
  debug?: string;
}

export interface TicketsResponse {
  configured: boolean;
  providers?: TicketProvider[];
  error?: string;
  errors?: Partial<Record<TicketProvider, string>>;
  tickets: TicketSummary[];
}

export interface FileEntry {
  name: string;
  path: string;
  type: "file" | "dir";
  size?: number;
}

export interface FilesResponse {
  configured: boolean;
  path: string;
  entries: FileEntry[];
  truncated?: boolean;
  error?: string;
}

export interface FileContentResponse {
  path: string;
  content: string;
  size: number;
  truncated: boolean;
  binary: boolean;
}

export interface WorkspaceFileIndexResponse {
  files: string[];
  truncated: boolean;
  error?: string;
}

export interface WorkspaceFindMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
}

export interface WorkspaceFindResponse {
  matches: WorkspaceFindMatch[];
  scanned: number;
  truncated: boolean;
  error?: string;
}

export interface WorkspaceReplaceFile {
  path: string;
  replacements: number;
}

export interface WorkspaceReplaceResponse {
  files: WorkspaceReplaceFile[];
  total: number;
  skipped: string[];
  truncated: boolean;
  error?: string;
}

export interface IntegrationPayload {
  kind: string;
  mode: string;
  config: Record<string, string>;
}

export interface LlmProviderPayload {
  name: string;
  provider: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  mode: string;
  config?: LlmCliConfig;
}

export function isCliLlmProvider(provider: { provider?: string | null; mode?: string | null }): boolean {
  const value = (provider.provider ?? "").trim().toLowerCase();
  return value === "cursor-cli" || value === "antigravity-cli";
}

export type RequestOptions = RequestInit & {
  timeoutMs?: number;
};

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const timeoutMs = init?.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  init?.signal?.addEventListener("abort", onAbort);
  try {
    const { timeoutMs: _timeout, signal: _signal, ...rest } = init ?? {};
    const res = await fetch(path, { ...rest, signal: controller.signal });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const error = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
      throw new ApiError(res.status, error, data);
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if ((error as Error).name === "AbortError") {
      throw new ApiError(408, "Request timeout");
    }
    throw error;
  } finally {
    clearTimeout(timer);
    init?.signal?.removeEventListener("abort", onAbort);
  }
}

const jsonInit = (
  method: string,
  body: unknown,
  options?: { timeoutMs?: number },
): RequestOptions => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
  ...(options?.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
});

export const api = {
  health: () =>
    request<{ ok: boolean; name: string; version: string; dataDir: string }>("/api/health"),
  listProjects: () => request<{ projects: Project[] }>("/api/projects"),
  createProject: (input: { name: string; workspacePath?: string }) =>
    request<{ project: Project }>("/api/projects", jsonInit("POST", input)),
  updateProject: (
    id: string,
    input: { name?: string; workspacePath?: string; documentPath?: string },
  ) => request<{ project: Project }>(`/api/projects/${id}`, jsonInit("PUT", input)),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${id}`, { method: "DELETE" }),
  listFiles: (projectId: string, path: string) =>
    request<FilesResponse>(`/api/projects/${projectId}/files?path=${encodeURIComponent(path)}`),
  listFileIndex: (projectId: string) =>
    request<WorkspaceFileIndexResponse>(`/api/projects/${projectId}/files/index`),
  findInFiles: (
    projectId: string,
    query: string,
    options: { caseSensitive?: boolean; regex?: boolean } = {},
  ) =>
    request<WorkspaceFindResponse>(
      `/api/projects/${projectId}/files/find?q=${encodeURIComponent(query)}&case=${
        options.caseSensitive ? "1" : "0"
      }&regex=${options.regex ? "1" : "0"}`,
    ),
  replaceInFiles: (
    projectId: string,
    payload: {
      q: string;
      replace: string;
      case?: boolean;
      regex?: boolean;
      paths?: string[];
      skip?: string[];
    },
  ) =>
    request<WorkspaceReplaceResponse>(
      `/api/projects/${projectId}/files/replace`,
      jsonInit("POST", payload, { timeoutMs: 120_000 }),
    ),
  readFile: (projectId: string, path: string) =>
    request<FileContentResponse>(
      `/api/projects/${projectId}/files/content?path=${encodeURIComponent(path)}`,
    ),
  writeFile: (projectId: string, path: string, content: string) =>
    request<{ ok: boolean; path: string; size: number }>(
      `/api/projects/${projectId}/files/content`,
      jsonInit("PUT", { path, content }),
    ),
  createPath: (
    projectId: string,
    payload: { type: "file" | "dir"; parent?: string; name: string; content?: string },
  ) =>
    request<{ ok: boolean; type: "file" | "dir"; path: string }>(
      `/api/projects/${projectId}/files`,
      jsonInit("POST", payload),
    ),
  deletePath: (projectId: string, path: string) =>
    request<{ ok: boolean; path: string }>(
      `/api/projects/${projectId}/files`,
      jsonInit("DELETE", { path }),
    ),
  movePath: (
    projectId: string,
    payload: { from: string; parent?: string; name?: string },
  ) =>
    request<{ ok: boolean; mode: "move"; from: string; path: string }>(
      `/api/projects/${projectId}/files/move`,
      jsonInit("POST", payload),
    ),
  copyPath: (
    projectId: string,
    payload: { from: string; parent?: string; name?: string },
  ) =>
    request<{ ok: boolean; mode: "copy"; from: string; path: string }>(
      `/api/projects/${projectId}/files/copy`,
      jsonInit("POST", payload),
    ),
  projectDetail: (id: string) => request<ProjectDetail>(`/api/projects/${id}`),
  listDocuments: (projectId: string, pageId?: string, source: DocumentSource = "docmost") => {
    const params = new URLSearchParams({ source });
    if (pageId) params.set("pageId", pageId);
    return request<DocumentsResponse>(`/api/projects/${projectId}/documents?${params}`);
  },
  getDocument: (projectId: string, pageId: string, source: DocumentSource = "docmost") =>
    request<{ document: DocContent; source?: DocumentSource }>(
      `/api/projects/${projectId}/documents/${encodeURIComponent(pageId)}?source=${source}`,
    ),
  createDocument: (
    projectId: string,
    payload: { title: string; parentPageId?: string; source?: DocumentSource },
  ) =>
    request<{ document: DocSummary; source?: DocumentSource }>(
      `/api/projects/${projectId}/documents`,
      jsonInit("POST", payload),
    ),
  updateDocument: (
    projectId: string,
    pageId: string,
    payload: { title?: string; content: string },
    source: DocumentSource = "docmost",
  ) =>
    request<{ document: DocContent; source?: DocumentSource }>(
      `/api/projects/${projectId}/documents/${encodeURIComponent(pageId)}?source=${source}`,
      jsonInit("PUT", payload),
    ),
  listLocalDocuments: (projectId: string) =>
    request<LocalDocumentsResponse>(`/api/projects/${projectId}/local-documents`),
  getLocalDocument: (projectId: string, path: string) =>
    request<{ document: LocalDocContent }>(
      `/api/projects/${projectId}/local-documents/content?path=${encodeURIComponent(path)}`,
    ),
  createLocalDocument: (projectId: string, payload: { title: string }) =>
    request<{ document: LocalDocContent }>(
      `/api/projects/${projectId}/local-documents`,
      jsonInit("POST", payload),
    ),
  updateLocalDocument: (
    projectId: string,
    payload: { path: string; title?: string; content?: string },
  ) =>
    request<{ document: LocalDocContent }>(
      `/api/projects/${projectId}/local-documents`,
      jsonInit("PUT", payload),
    ),
  syncLocalDocument: (projectId: string, path: string, target: DocumentSource = "docmost") =>
    request<{ document: LocalDocContent }>(
      `/api/projects/${projectId}/local-documents/sync`,
      jsonInit("POST", { path, target }),
    ),
  listTickets: (projectId: string) =>
    request<TicketsResponse>(`/api/projects/${projectId}/tickets`),
  generateTickets: (
    projectId: string,
    payload: { title: string; content: string; providerId?: string; variant?: string },
  ) =>
    request<{ tickets: CreatedTicket[]; message: string }>(
      `/api/projects/${projectId}/generate-tickets`,
      jsonInit("POST", payload),
    ),
  ticketGraph: (projectId: string) =>
    request<TicketGraphResponse>(`/api/projects/${projectId}/ticket-graph`),
  breakdownTickets: (
    projectId: string,
    payload: { documentPath?: string; content?: string; title?: string; providerId?: string },
  ) =>
    request<TicketBreakdownResult>(
      `/api/projects/${projectId}/ticket-breakdown`,
      jsonInit("POST", payload, { timeoutMs: 240_000 }),
    ),
  getTicket: (projectId: string, key: string, source?: TicketProvider) =>
    request<{ ticket: TicketDetail }>(
      `/api/projects/${projectId}/tickets/${encodeURIComponent(key)}${
        source ? `?source=${encodeURIComponent(source)}` : ""
      }`,
    ),
  transitionTicket: (
    projectId: string,
    key: string,
    status: string,
    source?: TicketProvider,
  ) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/tickets/${encodeURIComponent(key)}/transition`,
      jsonInit("POST", { status, source }),
    ),
  createLocalTicket: (projectId: string, payload: LocalTicketPayload) =>
    request<{ ticket: TicketDetail }>(
      `/api/projects/${projectId}/local-tickets`,
      jsonInit("POST", payload),
    ),
  getLocalTicket: (projectId: string, id: string) =>
    request<{ ticket: TicketDetail }>(
      `/api/projects/${projectId}/local-tickets/${encodeURIComponent(id)}`,
    ),
  updateLocalTicket: (projectId: string, id: string, payload: Partial<LocalTicketPayload>) =>
    request<{ ticket: TicketDetail }>(
      `/api/projects/${projectId}/local-tickets/${encodeURIComponent(id)}`,
      jsonInit("PATCH", payload),
    ),
  deleteLocalTicket: (projectId: string, id: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/local-tickets/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
  syncLocalTicket: (projectId: string, id: string, provider?: TicketProvider) =>
    request<{ ticket: TicketDetail }>(
      `/api/projects/${projectId}/local-tickets/${encodeURIComponent(id)}/sync`,
      jsonInit("POST", provider ? { provider } : {}),
    ),
  saveIntegration: (projectId: string, payload: IntegrationPayload) =>
    request<{ integration: Integration }>(
      `/api/projects/${projectId}/integrations/${payload.kind}`,
      jsonInit("PUT", payload),
    ),
  testIntegration: (payload: IntegrationPayload, projectId?: string) =>
    request<{ result: TestResult }>(
      "/api/integrations/test",
      jsonInit("POST", projectId ? { ...payload, projectId } : payload),
    ),
  listRoles: () => request<{ roles: Role[] }>("/api/roles"),
  createRole: (
    payload: { name: string; description?: string; persona: string; providerId?: string },
  ) => request<{ role: Role }>("/api/roles", jsonInit("POST", payload)),
  updateRole: (
    id: string,
    payload: { name: string; description?: string; persona: string; providerId?: string },
  ) => request<{ role: Role }>(`/api/roles/${id}`, jsonInit("PUT", payload)),
  deleteRole: (id: string) => request<{ ok: boolean }>(`/api/roles/${id}`, { method: "DELETE" }),
  listLlm: () => request<{ providers: LlmProvider[] }>("/api/llm"),
  createLlm: (payload: LlmProviderPayload) =>
    request<{ provider: LlmProvider }>("/api/llm", jsonInit("POST", payload)),
  updateLlm: (id: string, payload: LlmProviderPayload) =>
    request<{ provider: LlmProvider }>(`/api/llm/${id}`, jsonInit("PUT", payload)),
  deleteLlm: (id: string) => request<{ ok: boolean }>(`/api/llm/${id}`, { method: "DELETE" }),
  listCliModels: (payload: {
    provider: string;
    command?: string;
    apiKey?: string;
    providerId?: string;
  }) =>
    request<{ models: Array<{ id: string; label: string }>; command: string }>(
      "/api/llm/cli/models",
      jsonInit("POST", payload, { timeoutMs: 30_000 }),
    ),
  chatStream: async (
    projectId: string,
    payload: ChatRequestPayload,
    options: ChatStreamOptions = {},
  ): Promise<ChatResponse> => {
    const res = await fetch(`/api/projects/${projectId}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: options.signal,
    });
    if (!res.ok || !res.body) {
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      const error = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
      throw new ApiError(res.status, error, data);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let result: ChatResponse | null = null;

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let message: {
        type?: string;
        step?: ChatStep;
        result?: ChatResponse;
      };
      try {
        message = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (message.type === "step" && message.step) options.onStep?.(message.step);
      else if (message.type === "result" && message.result) result = message.result;
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        handleLine(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
      }
    }
    if (buffer.trim()) handleLine(buffer);
    if (!result) throw new ApiError(500, "chat_stream_incomplete", null);
    return result;
  },
  cancelChat: (projectId: string, payload: { runId?: string; sessionId?: string }) =>
    request<{ ok: boolean; cancelled: boolean }>(
      `/api/projects/${projectId}/chat/cancel`,
      jsonInit("POST", payload, { timeoutMs: 15_000 }),
    ),
  decideToolPermission: (payload: {
    runId: string;
    permissionId: string;
    decision: "once" | "always" | "deny";
  }) =>
    request<{ ok: boolean; decision: string }>(
      "/api/chat/tool-permission",
      jsonInit("POST", payload, { timeoutMs: 15_000 }),
    ),
  chatChange: (payload: { runId: string; callId: string; hunk: number; accept: boolean }) =>
    request<ChatResponse>("/api/chat/change", jsonInit("POST", payload, { timeoutMs: 900_000 })),
  chatChangeAll: (payload: { runId: string; accept: boolean }) =>
    request<ChatResponse>(
      "/api/chat/change-all",
      jsonInit("POST", payload, { timeoutMs: 900_000 }),
    ),
  listChatSessions: (projectId: string) =>
    request<{ sessions: ChatSession[] }>(`/api/projects/${projectId}/chat/sessions`),
  getChatSession: (projectId: string, sessionId: string) =>
    request<ChatSessionDetail>(
      `/api/projects/${projectId}/chat/sessions/${encodeURIComponent(sessionId)}`,
    ),
  deleteChatSession: (projectId: string, sessionId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/chat/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
    ),
  deleteChatSessions: (projectId: string, sessionIds: string[]) =>
    request<{ ok: boolean; deleted: number; sessionIds: string[] }>(
      `/api/projects/${projectId}/chat/sessions/bulk-delete`,
      jsonInit("POST", { sessionIds }),
    ),
  listCliSessions: (input: {
    scope: "workspace" | "project" | "all";
    projectId?: string;
    q?: string;
  }) => {
    const params = new URLSearchParams({ scope: input.scope });
    if (input.projectId) params.set("projectId", input.projectId);
    if (input.q) params.set("q", input.q);
    return request<{
      sessions: Array<{
        id: string;
        agent: "cursor" | "antigravity";
        store: string;
        title: string;
        preview: string;
        workspacePath: string | null;
        updatedAt: string;
        createdAt: string | null;
        resumeId: string;
        canResume: boolean;
      }>;
      scope: "workspace" | "project" | "all";
      projectId: string | null;
    }>(`/api/cli-sessions?${params.toString()}`);
  },
  getCliSession: (agent: "cursor" | "antigravity", id: string) =>
    request<{
      session: {
        id: string;
        agent: "cursor" | "antigravity";
        store: string;
        title: string;
        preview: string;
        workspacePath: string | null;
        updatedAt: string;
        createdAt: string | null;
        resumeId: string;
        canResume: boolean;
        messages: Array<{ role: "user" | "assistant"; content: string }>;
      };
    }>(`/api/cli-sessions/${agent}/${encodeURIComponent(id)}`),
  resumeCliSession: (input: {
    agent: "cursor" | "antigravity";
    id: string;
    projectId?: string;
  }) =>
    request<{
      projectId: string;
      sessionId: string;
      providerId: string | null;
      nativeResume: boolean;
      created: boolean;
    }>("/api/cli-sessions/resume", jsonInit("POST", input)),
  testRaw: (body: IntegrationPayload) =>
    request<{ result: TestResult }>("/api/integrations/test", jsonInit("POST", body)),
  getSkills: (projectId?: string) =>
    request<SkillsResponse>(
      `/api/skills${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
    ),
  saveSkillsSettings: (payload: { enabled: boolean; disabled: string[] }) =>
    request<{ ok: boolean }>("/api/settings/skills", jsonInit("PUT", payload)),
  listWorkflows: (projectId: string) =>
    request<{ root: string; source: "workspace" | "app"; workflows: WorkflowSummary[] }>(
      `/api/projects/${projectId}/workflows`,
    ),
  getWorkflow: (projectId: string, slug: string) =>
    request<{ workflow: WorkflowSummary; yaml: string; definition: WorkflowDefinition }>(
      `/api/projects/${projectId}/workflows/${encodeURIComponent(slug)}`,
    ),
  createWorkflow: (projectId: string, payload: { name: string; yaml?: string }) =>
    request<{ workflow: WorkflowSummary }>(
      `/api/projects/${projectId}/workflows`,
      jsonInit("POST", payload),
    ),
  saveWorkflow: (projectId: string, slug: string, yaml: string) =>
    request<{ workflow: WorkflowSummary }>(
      `/api/projects/${projectId}/workflows/${encodeURIComponent(slug)}`,
      jsonInit("PUT", { yaml }),
    ),
  deleteWorkflow: (projectId: string, slug: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/workflows/${encodeURIComponent(slug)}`,
      { method: "DELETE" },
    ),
  runWorkflow: (
    projectId: string,
    slug: string,
    payload?: { params?: Record<string, string> },
  ) =>
    request<{ runId: string }>(
      `/api/projects/${projectId}/workflows/${encodeURIComponent(slug)}/run`,
      jsonInit("POST", payload ?? {}),
    ),
  patchWorkflowSchedule: (projectId: string, slug: string, enabled: boolean) =>
    request<{ schedule: WorkflowScheduleInfo }>(
      `/api/projects/${projectId}/workflows/${encodeURIComponent(slug)}/schedule`,
      jsonInit("PATCH", { enabled }),
    ),
  // NEXT-11: URL webhook + rotate secret (token hanya dikembalikan sekali).
  getWorkflowWebhook: (projectId: string, slug: string) =>
    request<{ webhook?: WorkflowWebhookInfo; error?: string; message?: string }>(
      `/api/projects/${projectId}/workflows/${encodeURIComponent(slug)}/webhook`,
    ),
  rotateWorkflowWebhookSecret: (projectId: string, slug: string) =>
    request<{ token: string; webhook: WorkflowWebhookInfo }>(
      `/api/projects/${projectId}/workflows/${encodeURIComponent(slug)}/webhook-secret`,
      jsonInit("POST", {}),
    ),
  listWorkflowRuns: (projectId: string, options?: { workflow?: string; limit?: number }) =>
    request<{ runs: WorkflowRunSummary[] }>(
      `/api/projects/${projectId}/workflow-runs?${
        new URLSearchParams({
          ...(options?.workflow ? { workflow: options.workflow } : {}),
          limit: String(options?.limit ?? 50),
        }).toString()
      }`,
    ),
  getWorkflowRun: (projectId: string, runId: string) =>
    request<{ run: WorkflowRunSummary; steps: WorkflowRunStep[] }>(
      `/api/projects/${projectId}/workflow-runs/${encodeURIComponent(runId)}`,
    ),
  cancelWorkflowRun: (projectId: string, runId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/workflow-runs/${encodeURIComponent(runId)}/cancel`,
      { method: "POST" },
    ),
  continueWorkflowRun: (
    projectId: string,
    runId: string,
    payload?: { fromStep?: string },
  ) =>
    request<{ runId: string; parentRunId: string; fromStep: string | null }>(
      `/api/projects/${projectId}/workflow-runs/${encodeURIComponent(runId)}/continue`,
      jsonInit("POST", payload ?? {}),
    ),
  deleteWorkflowRun: (projectId: string, runId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/workflow-runs/${encodeURIComponent(runId)}`,
      { method: "DELETE" },
    ),
  gitStatus: (projectId: string) =>
    request<{ status: GitStatus }>(`/api/projects/${projectId}/git/status`),
  gitBranches: (projectId: string) =>
    request<{
      branches: GitBranch[];
      remotes: GitRemoteBranch[];
      stashes: GitStash[];
    }>(`/api/projects/${projectId}/git/branches`),
  gitStashApply: (projectId: string, payload: { index: number; pop?: boolean }) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/git/stash/apply`,
      jsonInit("POST", payload),
    ),
  gitLog: (projectId: string, limit = 50) =>
    request<{ commits: GitCommit[] }>(`/api/projects/${projectId}/git/log?limit=${limit}`),
  gitDiff: (projectId: string, path: string, staged: boolean) =>
    request<{ diff: string }>(
      `/api/projects/${projectId}/git/diff?path=${encodeURIComponent(path)}&staged=${
        staged ? "1" : "0"
      }`,
    ),
  // VSX-8: isi dua sisi file (diff editor) + `--unified=0` (gutter editor).
  // `sides: false` melewati pembacaan isi — dipakai gutter yang hanya butuh diff.
  gitFileView: (
    projectId: string,
    path: string,
    staged: boolean,
    options: { sides?: boolean } = {},
  ) =>
    request<GitFileViewResponse>(
      `/api/projects/${projectId}/git/file-view?path=${encodeURIComponent(path)}&staged=${
        staged ? "1" : "0"
      }&sides=${options.sides === false ? "0" : "1"}`,
    ),
  gitShow: (projectId: string, hash: string) =>
    request<{ commit: GitCommitDetail }>(
      `/api/projects/${projectId}/git/show?hash=${encodeURIComponent(hash)}`,
    ),
  gitStage: (projectId: string, paths: string[]) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/git/stage`,
      jsonInit("POST", { paths }),
    ),
  gitUnstage: (projectId: string, paths: string[]) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/git/unstage`,
      jsonInit("POST", { paths }),
    ),
  gitDiscard: (projectId: string, paths: string[]) =>
    request<{ ok: boolean; count: number }>(
      `/api/projects/${projectId}/git/discard`,
      jsonInit("POST", { paths }),
    ),
  gitApplyPatch: (
    projectId: string,
    payload: { path: string; patch: string; cached?: boolean; reverse?: boolean },
  ) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/git/apply-patch`,
      jsonInit("POST", payload),
    ),
  gitCommit: (projectId: string, message: string) =>
    request<{ ok: boolean; output: string }>(
      `/api/projects/${projectId}/git/commit`,
      jsonInit("POST", { message }),
    ),
  // GIT-SUGGEST: saran pesan commit dari diff (LLM, satu kali chat completion).
  gitCommitMessage: (
    projectId: string,
    payload: { providerId?: string; variant?: "low" | "medium" | "high" } = {},
  ) =>
    request<{ ok: boolean; message: string; staged?: boolean }>(
      `/api/projects/${projectId}/git/commit-message`,
      jsonInit("POST", payload, { timeoutMs: 120_000 }),
    ),
  gitCheckout: (projectId: string, branch: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/git/checkout`,
      jsonInit("POST", { branch }),
    ),
  gitClone: (
    projectId: string,
    payload: { url: string; protocol?: "https" | "ssh" },
  ) =>
    request<{ ok: boolean; path: string; output: string; project: Project }>(
      `/api/projects/${projectId}/git/clone`,
      jsonInit("POST", payload, { timeoutMs: 320_000 }),
    ),
  gitFetch: (projectId: string) =>
    request<{ ok: boolean; output: string }>(
      `/api/projects/${projectId}/git/fetch`,
      jsonInit("POST", {}, { timeoutMs: 180_000 }),
    ),
  gitPull: (projectId: string) =>
    request<{ ok: boolean; output: string }>(
      `/api/projects/${projectId}/git/pull`,
      jsonInit("POST", {}, { timeoutMs: 180_000 }),
    ),
  gitPush: (projectId: string) =>
    request<{ ok: boolean; output: string }>(
      `/api/projects/${projectId}/git/push`,
      jsonInit("POST", {}, { timeoutMs: 180_000 }),
    ),
  gitCreateBranch: (projectId: string, payload: { name: string; checkout?: boolean }) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/git/branch`,
      jsonInit("POST", payload),
    ),
  gitMerge: (projectId: string, branch: string) =>
    request<{ ok: boolean; output: string }>(
      `/api/projects/${projectId}/git/merge`,
      jsonInit("POST", { branch }),
    ),
  gitStashCreate: (
    projectId: string,
    payload: { message?: string; includeUntracked?: boolean } = {},
  ) =>
    request<{ ok: boolean; output: string }>(
      `/api/projects/${projectId}/git/stash`,
      jsonInit("POST", payload),
    ),
  getPrompts: () => request<PromptsSettings>("/api/settings/prompts"),
  savePrompts: (payload: { systemPrompt: string; planPrompt: string }) =>
    request<{ ok: boolean }>("/api/settings/prompts", jsonInit("PUT", payload)),
  getMcpSettings: () => request<McpSettingsResponse>("/api/settings/mcp"),
  saveMcpSettings: (payload: {
    servers: McpServer[];
    enabled: boolean;
    injectIntoChat: boolean;
    disabledTools: string[];
  }) => request<McpSettingsResponse>("/api/settings/mcp", jsonInit("PUT", payload)),
  listMcpTools: (server: McpServer) =>
    request<{ tools: McpTool[] }>(
      "/api/settings/mcp/tools",
      // Cold npx / first Playwright start can exceed the default 60s client abort.
      jsonInit("POST", { server }, { timeoutMs: 120_000 }),
    ),
  getChatToolsSettings: () => request<ChatToolsSettingsResponse>("/api/settings/chat-tools"),
  saveChatToolsSettings: (payload: {
    autoApproveWrites: boolean;
    disabledTools: string[];
    autoApproveTools?: string[];
    maxSteps?: number | null;
    writeReviewMode?: WriteReviewMode;
    reviewKeepHours?: number;
    autoCompact?: boolean;
    autoCompactThreshold?: number;
    chatBackgroundMode?: ChatBackgroundMode;
    keepRunningOnClose?: boolean;
  }) =>
    request<ChatToolsSettingsResponse>(
      "/api/settings/chat-tools",
      jsonInit("PUT", payload),
    ),
  getAutomationSettings: () => request<AutomationSettings>("/api/settings/automation"),
  saveAutomationSettings: (payload: Partial<AutomationSettings>) =>
    request<AutomationSettings>("/api/settings/automation", jsonInit("PUT", payload)),
  // NEXT-6: worktree agent (Build paralel) — daftar, diff, merge, buang.
  listWorktrees: (projectId: string) =>
    request<{ workspace: string; worktrees: AgentWorktree[] }>(
      `/api/projects/${projectId}/worktrees`,
    ),
  worktreeDiff: (projectId: string, path: string) =>
    request<{ worktree: AgentWorktreeDiff }>(
      `/api/projects/${projectId}/worktrees/diff?path=${encodeURIComponent(path)}`,
    ),
  mergeWorktree: (projectId: string, payload: { path: string; mode?: AgentWorktreeMergeMode }) =>
    request<{ ok: boolean; output: string; branch: string; mode: AgentWorktreeMergeMode }>(
      `/api/projects/${projectId}/worktrees/merge`,
      jsonInit("POST", payload, { timeoutMs: 120_000 }),
    ),
  discardWorktree: (projectId: string, path: string) =>
    request<{ ok: boolean; path: string; branch: string | null; branchDeleted: boolean }>(
      `/api/projects/${projectId}/worktrees/discard`,
      jsonInit("POST", { path }),
    ),
  // VSX-4: format on save (`app_settings.editor_format_on_save`).
  getEditorSettings: () => request<{ formatOnSave: boolean }>("/api/settings/editor"),
  saveEditorSettings: (payload: { formatOnSave: boolean }) =>
    request<{ formatOnSave: boolean }>(
      "/api/settings/editor",
      jsonInit("PUT", payload),
    ),
  getWorkflowSettings: () =>
    request<{ cacheKeepHours: number }>("/api/settings/workflow"),
  saveWorkflowSettings: (payload: { cacheKeepHours: number }) =>
    request<{ cacheKeepHours: number }>(
      "/api/settings/workflow",
      jsonInit("PUT", payload),
    ),
  getNotificationSettings: () =>
    request<{ settings: NotificationSettings }>("/api/settings/notifications"),
  saveNotificationSettings: (payload: NotificationSettings) =>
    request<{ settings: NotificationSettings }>(
      "/api/settings/notifications",
      jsonInit("PUT", payload),
    ),
  testNotificationSettings: (payload: { channelId?: string } = {}) =>
    request<{
      ok: boolean;
      results: Array<{
        channelId: string;
        channelName: string;
        ok: boolean;
        status?: number;
        error?: string;
      }>;
    }>("/api/settings/notifications/test", jsonInit("POST", payload)),
  getTerminalSettings: () => request<{ shell: TerminalShell }>("/api/settings/terminal"),
  saveTerminalSettings: (payload: { shell: TerminalShell }) =>
    request<{ shell: TerminalShell }>("/api/settings/terminal", jsonInit("PUT", payload)),
  getUiPreferences: () => request<{ preferences: UiPreferences }>("/api/settings/ui"),
  saveUiPreferences: (preferences: UiPreferences) =>
    request<{ preferences: UiPreferences }>("/api/settings/ui", jsonInit("PUT", preferences)),
  getLspSettings: () =>
    request<{ settings: LspSettings; presets: LspPreset[] }>("/api/settings/lsp"),
  saveLspSettings: (payload: LspSettings) =>
    request<{ settings: LspSettings }>("/api/settings/lsp", jsonInit("PUT", payload)),
  probeLspServer: (command: string) =>
    request<LspProbeResult>("/api/settings/lsp/probe", jsonInit("POST", { command })),
  // NEXT-14: Test Explorer — deteksi runner + jalankan/hentikan test.
  testsState: (projectId: string) =>
    request<TestsStateResponse>(`/api/projects/${projectId}/tests`),
  runTests: (projectId: string, payload: { runnerId?: string; files?: string[] }) =>
    request<{ run: TestRunState; runners: TestRunnerInfo[] }>(
      `/api/projects/${projectId}/tests/run`,
      jsonInit("POST", payload, { timeoutMs: 20_000 }),
    ),
  cancelTests: (projectId: string) =>
    request<{ ok: boolean; cancelled: boolean }>(
      `/api/projects/${projectId}/tests/cancel`,
      jsonInit("POST", {}, { timeoutMs: 15_000 }),
    ),
  runAutoskills: (projectId: string, payload: { dryRun?: boolean } = {}) =>
    request<{
      ok: boolean;
      dryRun: boolean;
      output: string;
      skills: Array<{
        id: string;
        name: string;
        description: string;
        source: string;
        path: string;
      }>;
      error?: string;
      code?: number;
    }>(`/api/projects/${projectId}/autoskills`, jsonInit("POST", payload, { timeoutMs: 320_000 })),
};
