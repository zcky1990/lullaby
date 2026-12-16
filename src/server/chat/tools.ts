import { LocalTicketInput } from "../../config/schema.ts";
import { createLocalTicket, listLocalTickets } from "../../db/db.ts";
import {
  listDirectory,
  readWorkspaceFile,
  readWorkspaceFileRaw,
  writeWorkspaceFile,
} from "../../fs/workspace.ts";
import {
  analyzeTicketGraph,
  findTicketByRef,
  parseDependsOn,
  validateDependencies,
  validateParentLink,
} from "../../tickets/graph.ts";
import { readSkillBody } from "../skills.ts";
import { API_READ_TOOLS, API_WRITE_TOOLS, executeApiTool } from "./api-tools.ts";
import {
  createDocumentTool,
  getDocumentTool,
  listDocumentsTool,
  syncDocumentTool,
  updateDocumentTool,
} from "./document-tools.ts";
import { safeParse } from "./llm.ts";
import {
  CALL_MCP_TOOL_NAME,
  callMcpToolForChat,
  executeMcpChatTool,
  isMcpChatTool,
  isMcpMetaTool,
  LIST_MCP_TOOLS_NAME,
  listMcpToolsForChat,
} from "./mcp-tools.ts";
import { listTerminalsTool, readTerminalTool, writeTerminalTool } from "./terminal-tools.ts";
import {
  deleteTicketTool,
  getTicketTool,
  listTicketsTool,
  syncTicketTool,
  transitionTicketTool,
  updateTicketTool,
} from "./ticket-tools.ts";
import type { ChatAttachment, Run, ToolCall, ToolDef } from "./types.ts";

export { isMcpChatTool };

export interface ChatToolCatalogEntry {
  name: string;
  description: string;
  requiresApproval: boolean;
}

const API_TOOL_NAMES: ReadonlySet<string> = new Set(
  [...API_READ_TOOLS, ...API_WRITE_TOOLS].map((tool) => tool.name),
);

/** Mutasi collection/request API langsung diterapkan (seperti tool doc/ticket). */
const API_TOOL_CATALOG: ChatToolCatalogEntry[] = [...API_READ_TOOLS, ...API_WRITE_TOOLS].map(
  (tool) => ({ name: tool.name, description: tool.description, requiresApproval: false }),
);

export const CHAT_TOOL_CATALOG: ChatToolCatalogEntry[] = [
  {
    name: "list_files",
    description: "List files and directories at a path relative to the workspace root.",
    requiresApproval: false,
  },
  {
    name: "read_file",
    description: "Read a text file from the workspace.",
    requiresApproval: false,
  },
  {
    name: "write_file",
    description: "Create or overwrite a text file in the workspace with the given content.",
    requiresApproval: true,
  },
  {
    name: "list_documents",
    description: "List documents from local, docmost, notion, or confluence.",
    requiresApproval: false,
  },
  {
    name: "get_document",
    description: "Read one document (local path or remote pageId).",
    requiresApproval: false,
  },
  {
    name: "create_document",
    description: "Create a local markdown doc or a Docmost/Notion/Confluence page.",
    requiresApproval: false,
  },
  {
    name: "update_document",
    description: "Update a local markdown doc or a Docmost/Notion/Confluence page.",
    requiresApproval: false,
  },
  {
    name: "sync_document",
    description:
      "Sync a local document to Docmost, Notion, or Confluence (create/update remote page).",
    requiresApproval: false,
  },
  {
    name: "list_tickets",
    description:
      "List local backlog tickets merged with Jira and/or ClickUp issues when configured.",
    requiresApproval: false,
  },
  {
    name: "get_ticket",
    description: "Get a local ticket by id or a Jira/ClickUp issue by key (optional source).",
    requiresApproval: false,
  },
  {
    name: "create_ticket",
    description:
      "Create a ticket in the project's local backlog (optional parentKey for epic→story→task, " +
      "max 3 levels, and dependsOn list for dependency edges). Not synced remotely.",
    requiresApproval: false,
  },
  {
    name: "update_ticket",
    description: "Update a local ticket by id.",
    requiresApproval: false,
  },
  {
    name: "delete_ticket",
    description: "Delete an unsynced local ticket by id.",
    requiresApproval: false,
  },
  {
    name: "sync_ticket",
    description:
      "Sync a local ticket to Jira, ClickUp, or Linear (optional provider; defaults to Jira → ClickUp → Linear).",
    requiresApproval: false,
  },
  {
    name: "transition_ticket",
    description: "Transition a Jira/ClickUp/Linear issue to a named status (optional source).",
    requiresApproval: false,
  },
  ...API_TOOL_CATALOG,
  {
    name: "list_terminals",
    description: "List live terminal sessions in this workspace (id, shell, status, last lines).",
    requiresApproval: false,
  },
  {
    name: "read_terminal",
    description:
      "Read output of a live terminal session (ANSI stripped by default). Optional wait.",
    requiresApproval: false,
  },
  {
    name: "write_terminal",
    description: "Type into a live terminal session, optionally pressing Enter (submit).",
    requiresApproval: true,
  },
  {
    name: "use_skill",
    description: "Load the full instructions of an available skill by name (read-only).",
    requiresApproval: false,
  },
  {
    name: "list_mcp_tools",
    description: "List MCP tools from configured servers (progressive; spawn only when called).",
    requiresApproval: false,
  },
  {
    name: "call_mcp_tool",
    description: "Call one MCP tool by server name and tool name with an arguments object.",
    requiresApproval: false,
  },
  {
    name: "spawn_agent",
    description:
      "Delegate a focused sub-task to a child agent (depth 1). Returns a summary JSON result.",
    requiresApproval: false,
  },
];

const TOOL_DEFS: ToolDef[] = [
  {
    name: "list_files",
    description: "List files and directories at a path relative to the workspace root.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Relative path (default root)." } },
    },
  },
  {
    name: "read_file",
    description: "Read a text file from the workspace.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Relative file path." } },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Create or overwrite a text file in the workspace with the given content.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path." },
        content: { type: "string", description: "Full new file content." },
      },
      required: ["path", "content"],
    },
  },
];

const DOC_READ_TOOLS: ToolDef[] = [
  {
    name: "list_documents",
    description:
      "List documents. source: local | docmost | notion | confluence. Optional pageId for remote tree.",
    parameters: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["local", "docmost", "notion", "confluence"],
          description: "Document source (default local).",
        },
        pageId: { type: "string", description: "Optional parent page id for remote sources." },
      },
    },
  },
  {
    name: "get_document",
    description: "Read one document. Local needs path; remote needs pageId (or path as pageId).",
    parameters: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["local", "docmost", "notion", "confluence"],
        },
        path: { type: "string", description: "Local relative .md path." },
        pageId: { type: "string", description: "Remote page id." },
      },
    },
  },
];

const DOC_WRITE_TOOLS: ToolDef[] = [
  {
    name: "create_document",
    description: "Create a local markdown document or a Docmost/Notion/Confluence page " +
      "(source local|docmost|notion|confluence).",
    parameters: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["local", "docmost", "notion", "confluence"],
        },
        title: { type: "string" },
        parentId: {
          type: "string",
          description: "Optional parent page id (Notion/Docmost/Confluence) or space:KEY.",
        },
        content: { type: "string", description: "Optional markdown content after create." },
      },
      required: ["title"],
    },
  },
  {
    name: "update_document",
    description: "Update local (path) or remote (pageId) document title/content for " +
      "local|docmost|notion|confluence.",
    parameters: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["local", "docmost", "notion", "confluence"],
        },
        path: { type: "string" },
        pageId: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
      },
    },
  },
  {
    name: "sync_document",
    description:
      "Sync a local document path to Docmost, Notion, or Confluence (create/update remote page).",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local document path." },
        target: {
          type: "string",
          enum: ["docmost", "notion", "confluence"],
          description: "Remote sync target (default docmost).",
        },
      },
      required: ["path"],
    },
  },
];

const TICKET_READ_TOOLS: ToolDef[] = [
  {
    name: "list_tickets",
    description: "List local backlog tickets merged with Jira issues when configured.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_ticket",
    description: "Get a local ticket by UUID/LOCAL- prefix or a Jira/ClickUp issue by key.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Local ticket UUID or LOCAL-xxxxxx." },
        key: { type: "string", description: "Jira issue key or ClickUp task id." },
        source: { type: "string", enum: ["jira", "clickup", "linear"] },
      },
    },
  },
];

export const TICKET_TOOL: ToolDef = {
  name: "create_ticket",
  description:
    "Create a ticket in the project's local backlog. It is stored locally and NOT synced to " +
    "Jira/ClickUp; use sync_ticket later or let the user sync manually.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "Short ticket title." },
      description: { type: "string", description: "Detailed ticket description." },
      status: {
        type: "string",
        enum: ["Backlog", "To Do", "In Progress", "Test", "Done"],
      },
      priority: { type: "string", enum: ["Low", "Medium", "High", "Urgent"] },
      type: { type: "string", enum: ["Task", "Bug", "Story"] },
      parentKey: {
        type: "string",
        description:
          "Optional parent ticket key/id (LOCAL-xxxxxx or UUID). Hierarchy max 3 levels " +
          "(epic → story → task).",
      },
      dependsOn: {
        type: "array",
        items: { type: "string" },
        description:
          "Optional ticket keys/ids that must be finished before this ticket (dependency edges).",
      },
    },
    required: ["title"],
  },
};

const TICKET_WRITE_TOOLS: ToolDef[] = [
  TICKET_TOOL,
  {
    name: "update_ticket",
    description: "Update fields on a local ticket by id.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        status: {
          type: "string",
          enum: ["Backlog", "To Do", "In Progress", "Test", "Done"],
        },
        priority: { type: "string", enum: ["Low", "Medium", "High", "Urgent"] },
        type: { type: "string", enum: ["Task", "Bug", "Story"] },
        assignee: { type: "string" },
        parentId: { type: "string", description: "Parent ticket id (or null to detach)." },
        dependsOn: {
          type: "array",
          items: { type: "string" },
          description: "Ticket ids that must finish before this one.",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "delete_ticket",
    description: "Delete an unsynced local ticket (fails if already synced remotely).",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "sync_ticket",
    description: "Push a local ticket to Jira, ClickUp, or Linear and store the remote key.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        provider: { type: "string", enum: ["jira", "clickup", "linear"] },
      },
      required: ["id"],
    },
  },
  {
    name: "transition_ticket",
    description: "Transition a Jira/ClickUp/Linear issue to a status name (e.g. In Progress).",
    parameters: {
      type: "object",
      properties: {
        key: { type: "string" },
        status: { type: "string" },
        source: { type: "string", enum: ["jira", "clickup", "linear"] },
      },
      required: ["key", "status"],
    },
  },
];

/**
 * Tool terminal tersedia di mode Build (butuh workspace). Tidak dimasukkan ke
 * mode Plan karena `agent.ts` memakai allowlist eksplisit untuk Plan.
 */
const TERMINAL_READ_TOOLS: ToolDef[] = [
  {
    name: "list_terminals",
    description:
      "List live terminal sessions for this workspace (id, shell, status, buffered size, preview).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "read_terminal",
    description:
      "Read output from a live terminal session. ANSI is stripped by default. Use wait=true to " +
      "let a running command settle, and pass the returned offset as `since` to read only new " +
      "output.",
    parameters: {
      type: "object",
      properties: {
        session: {
          type: "string",
          description: "Session id from list_terminals. Omit for the most recently used session.",
        },
        tailLines: {
          type: "number",
          description: "How many last lines to return (1–400, default 40).",
        },
        since: {
          type: "number",
          description: "Absolute offset from a previous read to fetch only newer output.",
        },
        wait: {
          type: "boolean",
          description: "Wait briefly for output to settle before reading (default false).",
        },
        ansi: { type: "boolean", description: "Keep ANSI escape sequences (default false)." },
      },
    },
  },
];

const TERMINAL_WRITE_TOOLS: ToolDef[] = [
  {
    name: "write_terminal",
    description:
      "Type text into a live terminal session (optionally pressing Enter). Use read_terminal " +
      "afterwards to see the result. Requires user approval.",
    parameters: {
      type: "object",
      properties: {
        session: {
          type: "string",
          description: "Session id from list_terminals. Omit for the most recently used session.",
        },
        input: { type: "string", description: "Text to type (single line command)." },
        submit: { type: "boolean", description: "Append Enter (default true)." },
      },
      required: ["input"],
    },
  },
];

const USE_SKILL_TOOL: ToolDef = {
  name: "use_skill",
  description:
    "Load the full instructions of an available skill by name (read-only). Call this when a " +
    "listed skill matches the task, then follow the returned instructions.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "Skill name exactly as listed." },
    },
    required: ["name"],
  },
};

export const SPAWN_AGENT_TOOL_NAME = "spawn_agent";

const SPAWN_AGENT_TOOL: ToolDef = {
  name: SPAWN_AGENT_TOOL_NAME,
  description:
    "Delegate a focused sub-task to a child agent in the same workspace. Use for isolated " +
    "investigation or a bounded edit. Do not use for the whole user request. Returns JSON with " +
    "message, filesTouched, createdTickets, and toolLog. Nested spawn_agent is not allowed.",
  parameters: {
    type: "object",
    properties: {
      prompt: {
        type: "string",
        description: "Clear instructions for the child agent.",
      },
      mode: {
        type: "string",
        enum: ["plan", "build"],
        description: "Child mode (default: same as parent).",
      },
      roleId: {
        type: "string",
        description: "Optional role id (persona + optional provider).",
      },
      skillName: {
        type: "string",
        description: "Optional skill name to inject into the child system prompt.",
      },
      maxSteps: {
        type: "number",
        description: "Child step budget (1–50, default 20).",
      },
    },
    required: ["prompt"],
  },
};

const TERMINAL_TOOL_NAMES: ReadonlySet<string> = new Set(
  ["list_terminals", "read_terminal", "write_terminal"],
);

const TICKET_STATUSES = ["Backlog", "To Do", "In Progress", "Test", "Done"] as const;
const TICKET_PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const;
const TICKET_TYPES = ["Task", "Bug", "Story"] as const;

function pickTicketValue<T extends string>(
  options: readonly T[],
  value: unknown,
  fallback: T,
): T {
  const wanted = String(value ?? "").toLowerCase();
  return options.find((option) => option.toLowerCase() === wanted) ?? fallback;
}

/**
 * Tool yang ditulis ke disk dan direview via tab Review.
 *
 * Catatan: `write_terminal` TIDAK termasuk di sini. Ia butuh approval per-call
 * (lihat `approval.ts`) dan tidak menghasilkan diff file, jadi tidak boleh masuk
 * alur `prepareWriteChange`.
 */
export const WRITE_TOOLS = new Set(["write_file"]);

const MAX_TOOL_RESULT = 60_000;

export interface ToolsForOptions {
  /** Interactive chat parent only. Headless/child must pass false. */
  allowSpawnAgent?: boolean;
}

export function toolsFor(
  workspace: string | null,
  mode: "plan" | "build",
  hasSkills: boolean,
  disabledTools: ReadonlySet<string> = new Set(),
  options: ToolsForOptions = {},
): ToolDef[] {
  const tools: ToolDef[] = [];
  if (hasSkills) tools.push(USE_SKILL_TOOL);
  tools.push(...DOC_READ_TOOLS, ...TICKET_READ_TOOLS, ...API_READ_TOOLS);
  if (options.allowSpawnAgent) tools.push(SPAWN_AGENT_TOOL);
  if (mode === "plan") {
    return tools.filter((tool) => !disabledTools.has(tool.name));
  }
  tools.push(...DOC_WRITE_TOOLS, ...TICKET_WRITE_TOOLS, ...API_WRITE_TOOLS);
  if (workspace) tools.push(...TERMINAL_READ_TOOLS, ...TERMINAL_WRITE_TOOLS, ...TOOL_DEFS);
  return tools.filter((tool) => !disabledTools.has(tool.name));
}

export async function applyWriteFile(workspace: string, call: ToolCall): Promise<string> {
  const args = safeParse(call.arguments);
  const path = typeof args.path === "string" ? args.path : "";
  const content = String(args.content ?? "");
  if (!path) return "Error: path wajib diisi.";
  await writeWorkspaceFile(workspace, path, content);
  return `Wrote ${path} (${content.length} chars).`;
}

export async function executeTool(run: Run, call: ToolCall): Promise<string> {
  const args = safeParse(call.arguments);
  if (call.name === SPAWN_AGENT_TOOL_NAME) {
    return "spawn_agent harus dijalankan lewat agent loop (bukan executeTool langsung).";
  }
  if (call.name === LIST_MCP_TOOLS_NAME) {
    return await listMcpToolsForChat(args);
  }
  if (call.name === CALL_MCP_TOOL_NAME) {
    return await callMcpToolForChat(args);
  }
  if (isMcpChatTool(call.name) && !isMcpMetaTool(call.name)) {
    const binding = run.mcpTools.get(call.name);
    if (!binding) return `Unknown MCP tool: ${call.name}`;
    return await executeMcpChatTool(binding, args);
  }
  if (call.name === "use_skill") {
    const name = String(args.name ?? "").trim().toLowerCase();
    const skill = run.skills.get(name);
    if (!skill) {
      const available = [...run.skills.keys()].join(", ") || "(tidak ada)";
      return `Skill "${name}" tidak ditemukan. Tersedia: ${available}`;
    }
    try {
      const body = await readSkillBody(skill);
      return `Skill: ${skill.name} (${skill.source})\n\n${body}`;
    } catch (error) {
      return `Gagal memuat skill "${skill.name}": ${(error as Error).message}`;
    }
  }

  if (call.name === "list_documents") return await listDocumentsTool(run.projectId, args);
  if (call.name === "get_document") return await getDocumentTool(run.projectId, args);
  if (call.name === "create_document") return await createDocumentTool(run.projectId, args);
  if (call.name === "update_document") return await updateDocumentTool(run.projectId, args);
  if (call.name === "sync_document") return await syncDocumentTool(run.projectId, args);

  if (call.name === "list_tickets") return await listTicketsTool(run.projectId);
  if (call.name === "get_ticket") return await getTicketTool(run.projectId, args);
  if (call.name === "update_ticket") return await updateTicketTool(run.projectId, args);
  if (call.name === "delete_ticket") return await deleteTicketTool(run.projectId, args);
  if (call.name === "sync_ticket") return await syncTicketTool(run.projectId, args);
  if (call.name === "transition_ticket") return await transitionTicketTool(run.projectId, args);

  if (API_TOOL_NAMES.has(call.name)) {
    return await executeApiTool(run.projectId, call.name, args);
  }

  if (TERMINAL_TOOL_NAMES.has(call.name)) {
    if (call.name === "list_terminals") return await listTerminalsTool(run.workspace);
    if (call.name === "read_terminal") return await readTerminalTool(run.workspace, args);
    return await writeTerminalTool(run.workspace, args);
  }

  if (call.name === "create_ticket") {
    const parsed = LocalTicketInput.safeParse({
      title: args.title,
      description: typeof args.description === "string" ? args.description : undefined,
      status: pickTicketValue(TICKET_STATUSES, args.status, "Backlog"),
      priority: args.priority == null || args.priority === ""
        ? undefined
        : pickTicketValue(TICKET_PRIORITIES, args.priority, "Medium"),
      type: pickTicketValue(TICKET_TYPES, args.type, "Task"),
    });
    if (!parsed.success) {
      return `Error: ticket tidak valid (${parsed.error.issues[0]?.message ?? "invalid"}).`;
    }

    // PROD-8: hierarki (parentKey) + graf dependensi (dependsOn) — key boleh
    // berupa `LOCAL-xxxxxx`, UUID, atau key remote; disimpan sebagai id lokal.
    const existing = await listLocalTickets(run.projectId);
    const nodes = existing.map((row) => ({
      id: row.id,
      key: row.jira_key ?? `LOCAL-${row.id.slice(0, 6).toUpperCase()}`,
      title: row.title,
      status: row.status,
      type: row.type,
      parentId: row.parent_id ?? null,
      dependsOn: parseDependsOn(row.depends_on),
    }));

    let parentId: string | null = null;
    const parentRef = typeof args.parentKey === "string" ? args.parentKey.trim() : "";
    if (parentRef) {
      const parent = findTicketByRef(nodes, parentRef);
      if (!parent) return `Error: tiket induk "${parentRef}" tidak ditemukan.`;
      parentId = parent.id;
    }

    const dependsOn: string[] = [];
    if (Array.isArray(args.dependsOn)) {
      for (const raw of args.dependsOn) {
        const ref = String(raw ?? "").trim();
        if (!ref) continue;
        const target = findTicketByRef(nodes, ref);
        if (!target) return `Error: tiket dependensi "${ref}" tidak ditemukan.`;
        if (!dependsOn.includes(target.id)) dependsOn.push(target.id);
      }
    }

    const newId = crypto.randomUUID();
    const parentCheck = validateParentLink(nodes, newId, parentId);
    if (!parentCheck.ok) return `Error: ${parentCheck.error}`;
    const depCheck = validateDependencies(nodes, newId, dependsOn);
    if (!depCheck.ok) return `Error: ${depCheck.error}`;

    const ticket = await createLocalTicket(run.projectId, {
      ...parsed.data,
      parentId,
      dependsOn,
    });
    const key = `LOCAL-${ticket.id.slice(0, 6).toUpperCase()}`;
    run.createdTickets.push({ id: ticket.id, key, title: ticket.title });

    const graph = analyzeTicketGraph([
      ...nodes,
      {
        id: ticket.id,
        key,
        title: ticket.title,
        status: ticket.status,
        type: ticket.type,
        parentId,
        dependsOn,
      },
    ]);
    const parentKey = parentId
      ? nodes.find((node) => node.id === parentId)?.key ?? parentId
      : null;
    const dependsOnKeys = dependsOn.map((id) => nodes.find((node) => node.id === id)?.key ?? id);
    const depth = graph.depths[ticket.id] ?? 1;
    return `Created local ticket ${key}: "${ticket.title}" (status ${ticket.status}, level ${depth})` +
      (parentKey ? `, parent ${parentKey}` : "") +
      (dependsOnKeys.length ? `, dependsOn ${dependsOnKeys.join(", ")}` : "") +
      ". It is stored locally and NOT synced to Jira/ClickUp yet.";
  }

  const workspace = run.workspace;
  if (!workspace) return "No workspace configured.";
  const path = typeof args.path === "string" ? args.path : "";
  if (call.name === "list_files") {
    const listing = await listDirectory(workspace, path);
    return JSON.stringify(listing.entries).slice(0, MAX_TOOL_RESULT);
  }
  if (call.name === "read_file") {
    const file = await readWorkspaceFile(workspace, path);
    if (file.binary) return "(binary file, not shown)";
    return file.content.slice(0, MAX_TOOL_RESULT);
  }
  return `Unknown tool: ${call.name}`;
}

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

const MAX_WORKSPACE_IMAGE_BYTES = 4_000_000;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export async function resolveAttachments(
  workspace: string | null,
  attachments: ChatAttachment[] | undefined,
): Promise<ChatAttachment[]> {
  if (!attachments?.length) return [];
  const result: ChatAttachment[] = [];
  for (const item of attachments) {
    if (item.type !== "workspace") {
      result.push(item);
      continue;
    }
    const path = item.path ?? "";
    if (!workspace) {
      result.push({
        type: "text",
        name: item.name,
        data: `(file ${path} tidak dapat dibaca: workspace belum diatur)`,
      });
      continue;
    }
    const extension = path.split(".").pop()?.toLowerCase() ?? "";
    const mime = IMAGE_MIME[extension];
    try {
      if (mime) {
        const raw = await readWorkspaceFileRaw(workspace, path);
        if (raw.size > MAX_WORKSPACE_IMAGE_BYTES) {
          result.push({
            type: "text",
            name: item.name,
            data: `(gambar ${path} terlalu besar untuk dilampirkan)`,
          });
          continue;
        }
        result.push({
          type: "image",
          name: item.name,
          mime,
          data: `data:${mime};base64,${toBase64(raw.bytes)}`,
        });
        continue;
      }
      const file = await readWorkspaceFile(workspace, path);
      if (file.binary) {
        result.push({
          type: "text",
          name: item.name,
          data: `(file biner ${path} tidak dapat ditampilkan)`,
        });
        continue;
      }
      result.push({
        type: "text",
        name: item.name,
        data: `${file.content}${file.truncated ? "\n… (dipotong)" : ""}`,
      });
    } catch (error) {
      result.push({
        type: "text",
        name: item.name,
        data: `(gagal membaca ${path}: ${(error as Error).message})`,
      });
    }
  }
  return result;
}
