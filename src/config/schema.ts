import { z } from "zod";

export * from "./schema-api.ts";

export const IntegrationKind = z.enum([
  "llm",
  "docmost",
  "notion",
  "confluence",
  "jira",
  "clickup",
  "linear",
  "github",
  "gitlab",
  "bitbucket",
]);
export const SingletonKind = z.enum([
  "docmost",
  "notion",
  "confluence",
  "jira",
  "clickup",
  "linear",
  "github",
  "gitlab",
  "bitbucket",
]);
export type SingletonKind = z.infer<typeof SingletonKind>;
export type IntegrationKind = z.infer<typeof IntegrationKind>;

/** NEXT-8 (LOCAL-5E7F94): code hosting yang didukung (`CodeHostIntegration`). */
export const CodeHostProvider = z.enum(["github", "gitlab", "bitbucket"]);
export type CodeHostProvider = z.infer<typeof CodeHostProvider>;

export const TicketProvider = z.enum(["jira", "clickup", "linear"]);
export type TicketProvider = z.infer<typeof TicketProvider>;

export const DocumentSource = z.enum(["docmost", "notion", "confluence"]);
export type DocumentSource = z.infer<typeof DocumentSource>;

export const IntegrationMode = z.enum(["api", "mcp", "cli"]);
export type IntegrationMode = z.infer<typeof IntegrationMode>;

/** Tipe provider LLM yang dieksekusi lewat CLI lokal (Cursor / Antigravity). */
export const CLI_LLM_PROVIDERS = ["cursor-cli", "antigravity-cli"] as const;
export type CliLlmProvider = typeof CLI_LLM_PROVIDERS[number];

export function isCliLlmProviderName(provider: string | null | undefined): boolean {
  const value = (provider ?? "").trim().toLowerCase();
  return value === "cursor-cli" || value === "antigravity-cli";
}

const optionalCliText = z
  .string()
  .trim()
  .max(400)
  .optional()
  .transform((v) => (v === "" ? undefined : v));

/**
 * Konfigurasi opsional provider CLI (`llm_providers.config`).
 * Field kosong diabaikan supaya provider HTTP lama tetap valid tanpa `config`.
 */
export const LlmCliConfig = z.object({
  command: optionalCliText,
  extraArgs: z.array(z.string().trim().min(1).max(200)).max(40).optional(),
  sandbox: z.enum(["default", "enabled", "disabled"]).optional(),
  allowEdits: z.boolean().optional(),
  autoApprove: z.boolean().optional(),
  timeoutSec: z.number().int().min(30).max(1800).optional(),
});
export type LlmCliConfig = z.infer<typeof LlmCliConfig>;

const optionalText = z
  .string()
  .trim()
  .max(400)
  .optional()
  .transform((v) => (v === "" ? undefined : v));

const httpOnly = (value: string) => /^https?:\/\//i.test(value);
const httpUrl = z
  .string()
  .trim()
  .url()
  .refine(httpOnly, { message: "URL harus http(s)" });

export const ProjectInput = z.object({
  name: z.string().trim().min(1).max(120),
  workspacePath: optionalText,
  documentPath: optionalText,
  docmostSpaceId: optionalText,
  jiraProjectKey: optionalText,
  githubRepo: optionalText,
});
export type ProjectInput = z.infer<typeof ProjectInput>;

export const ProjectUpdateInput = ProjectInput.partial();
export type ProjectUpdateInput = z.infer<typeof ProjectUpdateInput>;

export const IntegrationInput = z.object({
  kind: IntegrationKind,
  mode: IntegrationMode.default("api"),
  config: z.record(z.string(), z.unknown()).default({}),
});
export type IntegrationInput = z.infer<typeof IntegrationInput>;

const optionalUrl = z.preprocess(
  (v) => (v === "" ? undefined : v),
  httpUrl.optional(),
);

export const LlmProviderInput = z.object({
  name: z.string().trim().min(1).max(80),
  provider: z.string().trim().min(1).max(40).default("openai"),
  model: optionalText,
  baseUrl: optionalUrl,
  apiKey: optionalText,
  mode: IntegrationMode.default("api"),
  config: LlmCliConfig.optional(),
});
export type LlmProviderInput = z.infer<typeof LlmProviderInput>;

export const ChatVariant = z.enum(["low", "medium", "high"]);
export type ChatVariant = z.infer<typeof ChatVariant>;

export const ChatMode = z.enum(["plan", "build"]);
export type ChatMode = z.infer<typeof ChatMode>;

export const ChatAttachmentInput = z
  .object({
    type: z.enum(["image", "text", "workspace"]),
    name: z.string().trim().min(1).max(200),
    mime: z.string().trim().max(120).optional(),
    path: z.string().trim().max(500).optional(),
    data: z.string().max(8_000_000).optional(),
  })
  .refine((value) => (value.type === "workspace" ? Boolean(value.path) : Boolean(value.data)), {
    message: "Lampiran tidak lengkap",
  });
export type ChatAttachmentInput = z.infer<typeof ChatAttachmentInput>;

export const RoleInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional(),
  persona: z.string().trim().min(1).max(8000),
  providerId: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().max(80).optional(),
  ),
});
export type RoleInput = z.infer<typeof RoleInput>;

/**
 * NEXT-3 (LOCAL-6EBB0E): mention konteks di composer chat (`@file`, `@doc`,
 * `@ticket`, `@git`, `@problems`, `@api`). Klien mengirim referensi mentah;
 * server yang me-resolve isinya saat pesan dikirim (`src/server/chat/mentions.ts`).
 */
export const ChatContextMentionInput = z.object({
  kind: z.enum(["file", "doc", "ticket", "git", "problems", "api"]),
  value: z.string().trim().max(500).default(""),
  /** Asal dokumen (`local|docmost|notion|confluence`) atau tiket (provider). */
  source: z.string().trim().max(40).optional(),
  /**
   * Snapshot diagnostics editor untuk `@problems`: marker Monaco hanya ada di
   * webview, jadi daftarnya dikirim klien. Field lain dibuang zod + resolver.
   */
  problems: z
    .array(
      z.object({
        path: z.string().trim().max(500),
        line: z.number().int().nonnegative(),
        column: z.number().int().nonnegative(),
        severity: z.string().trim().max(20),
        message: z.string().trim().max(2000),
        source: z.string().trim().max(80).optional(),
      }),
    )
    .max(500)
    .optional(),
});
export type ChatContextMentionInput = z.infer<typeof ChatContextMentionInput>;

export const ChatInput = z.object({
  providerId: z.string().trim().optional(),
  model: z.string().trim().max(200).optional(),
  sessionId: z.string().trim().optional(),
  roleId: z.string().trim().optional(),
  skillName: z
    .preprocess(
      (value) => (value === "" || value == null ? undefined : value),
      z.string().trim().max(64).regex(/^[a-z0-9][a-z0-9_-]*$/i).optional(),
    ),
  variant: ChatVariant.default("medium"),
  mode: ChatMode.default("build"),
  // NEXT-3: mention konteks yang di-resolve server saat pesan dikirim.
  mentions: z.array(ChatContextMentionInput).max(10).optional(),
  /**
   * NEXT-6: jalankan Build di git worktree terisolasi
   * (`{appDataDir}/agent-worktrees/...`) supaya working tree utama tidak tersentuh.
   */
  isolatedWorktree: z.boolean().optional(),
  // Session-centric: send only the new user turn(s). Server loads prior turns from DB.
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string().min(1).max(200_000),
        attachments: z.array(ChatAttachmentInput).max(6).optional(),
      }),
    )
    .min(1)
    .max(60),
});
export type ChatInput = z.infer<typeof ChatInput>;

export const WorkflowCreateInput = z.object({
  name: z.string().trim().min(1).max(60),
  yaml: z.string().max(200_000).optional(),
});

export const WorkflowSaveInput = z.object({
  yaml: z.string().min(1).max(200_000),
});

export const WorkflowRunInput = z.object({
  params: z
    .record(
      z.string().trim().min(1).max(120),
      z.union([z.string().max(100_000), z.number(), z.boolean()]),
    )
    .optional(),
});
export type WorkflowRunInput = z.infer<typeof WorkflowRunInput>;

export const WorkflowContinueInput = z.object({
  fromStep: z.string().trim().min(1).max(120).optional(),
});
export type WorkflowContinueInput = z.infer<typeof WorkflowContinueInput>;

export const WorkflowSchedulePatchInput = z.object({
  enabled: z.boolean(),
});
export type WorkflowSchedulePatchInput = z.infer<typeof WorkflowSchedulePatchInput>;

export const GitPathsInput = z.object({
  paths: z.array(z.string().trim().min(1).max(1000)).min(1).max(200),
});

export const GitCommitInput = z.object({
  message: z.string().trim().min(1).max(2000),
});

export const GitCheckoutInput = z.object({
  branch: z.string().trim().min(1).max(200),
});

export const GitStashApplyInput = z.object({
  index: z.number().int().min(0).max(100),
  pop: z.boolean().optional().default(false),
});
export type GitStashApplyInput = z.infer<typeof GitStashApplyInput>;

export const GitBranchCreateInput = z.object({
  name: z.string().trim().min(1).max(200),
  checkout: z.boolean().optional().default(true),
});
export type GitBranchCreateInput = z.infer<typeof GitBranchCreateInput>;

export const GitMergeInput = z.object({
  branch: z.string().trim().min(1).max(200),
});
export type GitMergeInput = z.infer<typeof GitMergeInput>;

export const GitStashCreateInput = z.object({
  message: z.string().trim().max(200).optional(),
  includeUntracked: z.boolean().optional().default(true),
});
export type GitStashCreateInput = z.infer<typeof GitStashCreateInput>;

export const GitCloneProtocol = z.enum(["https", "ssh"]);
export type GitCloneProtocol = z.infer<typeof GitCloneProtocol>;

export const GitCloneInput = z.object({
  url: z.string().trim().min(1).max(2000),
  protocol: GitCloneProtocol.default("https"),
});
export type GitCloneInput = z.infer<typeof GitCloneInput>;

export const UpdateFileInput = z.object({
  path: z.string().trim().min(1).max(1000),
  content: z.string().max(2_000_000),
});

export const CreateWorkspacePathInput = z.object({
  type: z.enum(["file", "dir"]),
  parent: z.string().trim().max(1000).optional().default(""),
  name: z.string().trim().min(1).max(255),
  content: z.string().max(2_000_000).optional(),
});
export type CreateWorkspacePathInput = z.infer<typeof CreateWorkspacePathInput>;

export const DeleteWorkspacePathInput = z.object({
  path: z.string().trim().min(1).max(1000),
});
export type DeleteWorkspacePathInput = z.infer<typeof DeleteWorkspacePathInput>;

export const TransferWorkspacePathInput = z.object({
  from: z.string().trim().min(1).max(1000),
  parent: z.string().trim().max(1000).optional().default(""),
  name: z.string().trim().min(1).max(255).optional(),
});
export type TransferWorkspacePathInput = z.infer<typeof TransferWorkspacePathInput>;

export const GenerateTicketsInput = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(200_000),
  providerId: z.string().trim().optional(),
  variant: ChatVariant.default("medium"),
});
export type GenerateTicketsInput = z.infer<typeof GenerateTicketsInput>;

export const ChatChangeInput = z.object({
  runId: z.string().trim().min(1),
  callId: z.string().trim().min(1),
  hunk: z.number().int().min(0),
  accept: z.boolean(),
});
export type ChatChangeInput = z.infer<typeof ChatChangeInput>;

export const ChatChangeAllInput = z.object({
  runId: z.string().trim().min(1),
  accept: z.boolean(),
});
export type ChatChangeAllInput = z.infer<typeof ChatChangeAllInput>;

export const ChatCancelInput = z.object({
  runId: z.string().trim().min(1).optional(),
  sessionId: z.string().trim().min(1).optional(),
});
export type ChatCancelInput = z.infer<typeof ChatCancelInput>;

export const McpTransport = z.enum(["stdio", "http"]);
export type McpTransport = z.infer<typeof McpTransport>;

const optionalHttpUrl = z.preprocess((v) => (v === "" ? undefined : v), httpUrl.optional());
const envRecord = z.record(z.string().trim().min(1).max(100), z.string().max(2000));

export const McpServerInput = z
  .object({
    id: z.string().trim().min(1).max(80).optional(),
    name: z.string().trim().min(1).max(80),
    transport: McpTransport.default("stdio"),
    command: z.string().trim().max(300).optional(),
    args: z.array(z.string().max(300)).max(30).default([]),
    url: optionalHttpUrl,
    headers: envRecord.optional(),
    env: envRecord.optional(),
    enabled: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    if (value.transport === "stdio" && !value.command) {
      ctx.addIssue({
        code: "custom",
        message: "Command wajib untuk transport stdio.",
        path: ["command"],
      });
    }
    if (value.transport === "http" && !value.url) {
      ctx.addIssue({
        code: "custom",
        message: "URL wajib untuk transport http.",
        path: ["url"],
      });
    }
  });
export type McpServerInput = z.infer<typeof McpServerInput>;

export const McpSettingsInput = z.object({
  servers: z.array(McpServerInput).max(20),
  enabled: z.boolean().default(true),
  /** When false (default), MCP tools are not injected into chat/workflow agents. */
  injectIntoChat: z.boolean().default(false),
  disabledTools: z.array(z.string().trim().min(1).max(200)).max(1000).default([]),
});

export const PromptsSettingsInput = z.object({
  systemPrompt: z.string().max(20_000),
  planPrompt: z.string().max(20_000),
});

export const SkillsSettingsInput = z.object({
  enabled: z.boolean(),
  disabled: z.array(z.string().trim().min(1).max(120)).max(200),
});
export type McpSettingsInput = z.infer<typeof McpSettingsInput>;
export type SkillsSettingsInput = z.infer<typeof SkillsSettingsInput>;

export const UiPreferencesInput = z
  .object({
    theme: z.enum(["light", "dark", "system"]).optional(),
    colorTheme: z.enum([
      "vscode",
      "shadcn",
      "claude",
      "supabase",
      "lullaby",
      "apple",
      "apple-glass",
    ]).optional(),
    appFont: z.enum(["system", "inter", "manrope", "jetbrains"]).optional(),
    editorTheme: z.enum(["auto", "vs", "vs-dark", "hc-black", "hc-light"]).optional(),
    editorFont: z.enum(["jetbrains", "fira", "menlo", "consolas", "monospace"]).optional(),
    editorFontSize: z.number().int().min(10).max(32).optional(),
    chatFont: z.enum(["system", "inter", "manrope", "jetbrains"]).optional(),
    chatFontSize: z.number().int().min(10).max(32).optional(),
    iconSize: z.enum(["sm", "md", "lg"]).optional(),
    iconWeight: z.enum(["light", "regular", "bold"]).optional(),
    iconStyle: z.enum(["outline", "rounded", "toon", "pixel", "neon"]).optional(),
    language: z.enum(["id", "en"]).optional(),
    /**
     * NEXT-13 (LOCAL-F7E518): override keybinding — `command id` → chord kanonik
     * (`Mod+Shift+P`); string kosong = pintasan sengaja dilepas (unbind).
     */
    keybindings: z
      .record(z.string().trim().min(1).max(120), z.string().trim().max(120))
      .optional(),
  })
  .strict();
export type UiPreferencesInput = z.infer<typeof UiPreferencesInput>;

export const AutomationSettingsInput = z.object({
  /** To Do → In Progress memulai Build chat otomatis. */
  autoBuildOnInProgress: z.boolean().default(false),
  /** NEXT-6: auto-build dijalankan di worktree git terisolasi (Build paralel). */
  autoBuildIsolatedWorktree: z.boolean().optional(),
  /** PROD-5: Build sukses + Review diterima → tiket pindah In Progress → Test (atau Done). */
  autoTransitionAfterBuild: z.boolean().optional(),
  /** PROD-5: setelah Review diterima, buka PR (PROD-4) dan tulis `pr_url` ke deskripsi tiket. */
  autoOpenPrAfterReview: z.boolean().optional(),
});
export type AutomationSettingsInput = z.infer<typeof AutomationSettingsInput>;

export const EditorSettingsInput = z.object({
  /** VSX-4: format dokumen sebelum konten ditulis ke disk. */
  formatOnSave: z.boolean().default(false),
});
export type EditorSettingsInput = z.infer<typeof EditorSettingsInput>;

export const WorkflowSettingsInput = z.object({
  /** Hours to keep `.workflows/cache` files for continue-from-failed (1–168). */
  cacheKeepHours: z.number().int().min(1).max(168).optional(),
});
export type WorkflowSettingsInput = z.infer<typeof WorkflowSettingsInput>;

export const NotificationChannelType = z.enum([
  "slack",
  "google_chat",
  "discord",
  "webhook",
]);
export type NotificationChannelType = z.infer<typeof NotificationChannelType>;

export const NotificationChannelInput = z
  .object({
    id: z.string().trim().min(1).max(80).optional(),
    name: z.string().trim().min(1).max(80),
    type: NotificationChannelType,
    enabled: z.boolean().default(true),
    webhookUrl: z.string().trim().url().max(2000),
  })
  .strict();
export type NotificationChannelInput = z.infer<typeof NotificationChannelInput>;

export const NotificationSettingsInput = z
  .object({
    channels: z.array(NotificationChannelInput).max(20).default([]),
  })
  .strict();
export type NotificationSettingsInput = z.infer<typeof NotificationSettingsInput>;

export const NotificationTestInput = z
  .object({
    channelId: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type NotificationTestInput = z.infer<typeof NotificationTestInput>;

export const ChatToolsSettingsInput = z.object({
  autoApproveWrites: z.boolean().default(false),
  disabledTools: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  autoApproveTools: z.array(z.string().trim().min(1).max(80)).max(200).optional(),
  /** null/omit = unlimited agent steps (OpenCode-style). */
  maxSteps: z.number().int().min(1).max(200).nullable().optional(),
  /** `end` = apply writes then review after the run (non-blocking). */
  writeReviewMode: z.enum(["end", "before"]).optional(),
  /** Hours to keep deferred-review runs in memory (1–168). Default 24. */
  reviewKeepHours: z.number().int().min(1).max(168).optional(),
  /**
   * REL-3: menutup window saat masih ada run chat berjalan hanya memarkir
   * window (minimize), bukan mematikan proses. Default true.
   */
  keepRunningOnClose: z.boolean().optional(),
});
export type ChatToolsSettingsInput = z.infer<typeof ChatToolsSettingsInput>;

export const ChatToolPermissionInput = z.object({
  runId: z.string().trim().min(1),
  permissionId: z.string().trim().min(1),
  decision: z.enum(["once", "always", "deny"]),
});
export type ChatToolPermissionInput = z.infer<typeof ChatToolPermissionInput>;

export const TerminalShell = z.enum(["zsh", "bash"]);
export type TerminalShell = z.infer<typeof TerminalShell>;

export const TerminalSettingsInput = z.object({
  shell: TerminalShell,
});
export type TerminalSettingsInput = z.infer<typeof TerminalSettingsInput>;

export const LspMode = z.enum(["local", "npx"]);
export type LspMode = z.infer<typeof LspMode>;

export const LspServerInput = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1).max(80),
  languages: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
  command: z.string().trim().min(1).max(400),
  args: z.array(z.string().max(2000)).max(40).default([]),
  env: z.record(z.string(), z.string().max(4000)).default({}),
  enabled: z.boolean().default(true),
  mode: LspMode.default("local"),
  initializationOptions: z.record(z.string(), z.unknown()).optional(),
});
export type LspServerInput = z.infer<typeof LspServerInput>;

export const LspSettingsInput = z.object({
  enabled: z.boolean().default(false),
  servers: z.array(LspServerInput).max(20).default([]),
});
export type LspSettingsInput = z.infer<typeof LspSettingsInput>;

export const LspProbeInput = z.object({
  command: z.string().trim().min(1).max(400),
});
export type LspProbeInput = z.infer<typeof LspProbeInput>;

export const AutoskillsInput = z.object({
  dryRun: z.boolean().optional().default(false),
});
export type AutoskillsInput = z.infer<typeof AutoskillsInput>;

export const LocalTicketStatus = z.enum(["Backlog", "To Do", "In Progress", "Test", "Done"]);
export type LocalTicketStatus = z.infer<typeof LocalTicketStatus>;

export const LocalTicketPriority = z.enum(["Low", "Medium", "High", "Urgent"]);
export const LocalTicketType = z.enum(["Task", "Bug", "Story"]);

export const LocalTicketInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).optional(),
  status: LocalTicketStatus.default("Backlog"),
  priority: LocalTicketPriority.nullable().optional(),
  type: LocalTicketType.default("Task"),
  assignee: z.string().trim().max(120).optional(),
  labels: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  parentId: z.string().trim().min(1).max(80).nullable().optional(),
  dependsOn: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  relatedTo: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
});
export type LocalTicketInput = z.infer<typeof LocalTicketInput>;

export const LocalTicketUpdateInput = LocalTicketInput.partial();
export type LocalTicketUpdateInput = z.infer<typeof LocalTicketUpdateInput>;

export const LocalDocumentInput = z.object({
  title: z.string().trim().min(1).max(200),
});

export const LocalDocumentUpdateInput = z.object({
  path: z.string().trim().min(1).max(500),
  title: z.string().trim().max(200).optional(),
  content: z.string().max(500_000).optional(),
});

export const LocalDocumentSyncInput = z.object({
  path: z.string().trim().min(1).max(500),
  target: DocumentSource.default("docmost"),
});
export type LocalDocumentSyncInput = z.infer<typeof LocalDocumentSyncInput>;

export const CreateDocumentInput = z.object({
  title: z.string().trim().min(1).max(200),
  parentPageId: z.string().trim().max(200).optional(),
  source: DocumentSource.default("docmost"),
});

export const UpdateDocumentInput = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(500_000),
});

export const TicketTransitionInput = z.object({
  status: z.string().trim().min(1).max(80),
  source: TicketProvider.optional(),
});
export type TicketTransitionInput = z.infer<typeof TicketTransitionInput>;

export const LocalTicketSyncInput = z.object({
  provider: TicketProvider.optional(),
});
export type LocalTicketSyncInput = z.infer<typeof LocalTicketSyncInput>;

export const DocmostConfig = z.object({
  baseUrl: httpUrl,
  apiToken: z.string().trim().optional(),
  workspace: z.string().trim().optional(),
  spaceId: z.string().trim().optional(),
});

export const JiraConfig = z.object({
  baseUrl: httpUrl,
  deployment: z.enum(["cloud", "data-center"]).default("cloud"),
  cloudId: z.string().trim().optional(),
  projectKey: z.string().trim().default(""),
  email: z.string().trim().optional(),
  apiToken: z.string().trim().optional(),
});

export const ClickUpConfig = z.object({
  apiToken: z.string().trim().optional(),
  teamId: optionalText,
  spaceId: optionalText,
  folderId: optionalText,
  listId: optionalText,
  baseUrl: optionalText,
  apiBase: optionalText,
});

/**
 * PROD-6: Linear memakai GraphQL (`https://api.linear.app/graphql`) dengan
 * header `Authorization: <apiKey>` tanpa `Bearer`. `teamId` wajib untuk
 * membuat issue & transisi state; `projectId` opsional.
 */
export const LinearConfig = z.object({
  apiKey: z.string().trim().optional(),
  teamId: optionalText,
  projectId: optionalText,
});
export type LinearConfig = z.infer<typeof LinearConfig>;

export const GithubConfig = z.object({
  baseUrl: httpUrl.default("https://api.github.com"),
  token: z.string().trim().optional(),
  org: z.string().trim().optional(),
  repo: z.string().trim().optional(),
  defaultBranch: z.string().trim().default("main"),
});

/**
 * NEXT-8: GitLab (gitlab.com atau self-hosted). `projectId` menerima id numerik
 * (`12345`) maupun path (`group/project`) — keduanya di-`encodeURIComponent`
 * menjadi `:id` pada `/api/v4/projects/:id/...`.
 */
export const GitlabConfig = z.object({
  baseUrl: httpUrl.default("https://gitlab.com"),
  token: z.string().trim().optional(),
  projectId: optionalText,
  defaultBranch: z.string().trim().default("main"),
});

/**
 * NEXT-8: Bitbucket Cloud REST 2.0. Auth memakai access token (`Bearer`) atau
 * app password (`username` + `token` → Basic).
 */
export const BitbucketConfig = z.object({
  baseUrl: z
    .string()
    .trim()
    .url()
    .refine(httpOnly, { message: "URL harus http(s)" })
    .default("https://api.bitbucket.org/2.0"),
  token: z.string().trim().optional(),
  username: optionalText,
  workspace: optionalText,
  repo: optionalText,
  defaultBranch: z.string().trim().default("main"),
});

export const NotionConfig = z.object({
  apiToken: z.string().trim().optional(),
  parentPageId: optionalText,
});

export const ConfluenceConfig = z.object({
  baseUrl: httpUrl,
  email: z.string().trim().optional(),
  apiToken: z.string().trim().optional(),
  spaceKey: optionalText,
});

export type DocmostConfig = z.infer<typeof DocmostConfig>;
export type JiraConfig = z.infer<typeof JiraConfig>;
export type ClickUpConfig = z.infer<typeof ClickUpConfig>;
export type GithubConfig = z.infer<typeof GithubConfig>;
export type GitlabConfig = z.infer<typeof GitlabConfig>;
export type BitbucketConfig = z.infer<typeof BitbucketConfig>;
export type NotionConfig = z.infer<typeof NotionConfig>;
export type ConfluenceConfig = z.infer<typeof ConfluenceConfig>;

export const ReplaceInWorkspaceInput = z.object({
  q: z.string().min(1).max(300),
  replace: z.string().max(10_000),
  case: z.boolean().optional().default(false),
  regex: z.boolean().optional().default(false),
  paths: z.array(z.string().trim().min(1).max(1000)).max(3000).optional(),
  skip: z.array(z.string().trim().min(1).max(1000)).max(3000).optional(),
});

export function parseIntegrationConfig(kind: IntegrationKind, config: Record<string, unknown>) {
  switch (kind) {
    case "docmost":
      return DocmostConfig.safeParse(config);
    case "notion":
      return NotionConfig.safeParse(config);
    case "confluence":
      return ConfluenceConfig.safeParse(config);
    case "jira":
      return JiraConfig.safeParse(config);
    case "clickup":
      return ClickUpConfig.safeParse(config);
    case "linear":
      return LinearConfig.safeParse(config);
    case "github":
      return GithubConfig.safeParse(config);
    case "gitlab":
      return GitlabConfig.safeParse(config);
    case "bitbucket":
      return BitbucketConfig.safeParse(config);
    case "llm":
      return { success: true as const, data: config };
  }
}
