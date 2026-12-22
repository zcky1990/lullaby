import type { LlmProviderRow } from "../../db/db.ts";
import {
  DEFAULT_PLAN_PROMPT,
  DEFAULT_SYSTEM_PROMPT,
  type PromptSettings,
  readPromptSettings,
} from "../prompts.ts";
import { loadEnabledSkills, projectSlug, readSkillBody, type SkillInfo } from "../skills.ts";
import { systemPrompt } from "./agent.ts";
import { isCliLlmProvider } from "./cli-provider.ts";
import { runCliHeadless } from "./cli-chat.ts";
import { complete, safeParse } from "./llm.ts";
import {
  isFinalMaxStep,
  normalizeMaxSteps,
  shouldContinueSteps,
  toolsForStep,
  turnsForStep,
} from "./max-steps.ts";
import { loadMcpChatTools } from "./mcp-tools.ts";
import { buildProjectContextPrompt } from "./project-context.ts";
import { applyWriteFile, executeTool, isMcpChatTool, toolsFor, WRITE_TOOLS } from "./tools.ts";
import type { ChatTurn, CreatedTicket, Run, ToolCall } from "./types.ts";
const VARIANT_TEMPERATURE: Record<string, number> = {
  short: 0.2,
  medium: 0.5,
  long: 0.9,
};

const DEFAULT_PROMPTS: PromptSettings = {
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  planPrompt: DEFAULT_PLAN_PROMPT,
};

export interface HeadlessAgentInput {
  provider: LlmProviderRow;
  projectId: string;
  projectName: string;
  workspace: string | null;
  mode?: "plan" | "build";
  skillName?: string;
  variant?: "short" | "medium" | "long";
  temperature?: number;
  maxTokens?: number;
  maxSteps?: number;
  /** Extra system text from workflow `with.system` / `llm.system`. */
  system?: string;
  /** Role persona prepended via `systemPrompt`. */
  persona?: string;
  /** Conversation turns (user/assistant/history). System turns are ignored. */
  turns: ChatTurn[];
  isCanceled?: () => boolean;
}

export interface HeadlessToolLog {
  name: string;
  summary: string;
}

export interface HeadlessAgentResult {
  message: string;
  toolLog: HeadlessToolLog[];
  createdTickets: CreatedTicket[];
  filesTouched: string[];
  canceled: boolean;
}

function toolSummary(call: ToolCall, result: string): string {
  const args = safeParse(call.arguments);
  if (call.name === "write_file" || call.name === "edit_file" || call.name === "delete_file") {
    const path = typeof args.path === "string" ? args.path : "?";
    return `${call.name}(${path})`;
  }
  if (call.name === "read_file" || call.name === "list_files") {
    const path = typeof args.path === "string" ? args.path : ".";
    return `${call.name}(${path})`;
  }
  if (call.name === "use_skill") {
    return `use_skill(${String(args.name ?? "")})`;
  }
  if (call.name === "create_ticket") {
    return `create_ticket(${String(args.title ?? "").slice(0, 60)})`;
  }
  return `${call.name}: ${result.slice(0, 120)}`;
}

function makeRun(
  provider: LlmProviderRow,
  projectId: string,
  workspace: string | null,
  mode: "plan" | "build",
  skills: Map<string, SkillInfo>,
  temperature: number | undefined,
  turns: ChatTurn[],
): Run {
  return {
    id: crypto.randomUUID(),
    provider,
    workspace,
    sessionId: "",
    temperature,
    turns,
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId,
    mode,
    skills,
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
  };
}

export async function runHeadlessAgent(input: HeadlessAgentInput): Promise<HeadlessAgentResult> {
  const mode = input.mode ?? "build";
  const maxSteps = normalizeMaxSteps(input.maxSteps);
  const slug = projectSlug(input.projectName, input.projectId);
  const skills = await loadEnabledSkills(input.workspace, slug);
  const skillMap = new Map(skills.map((skill) => [skill.name, skill]));
  const prompts = await readPromptSettings().catch(() => DEFAULT_PROMPTS);

  let activeSkill: { name: string; body: string } | null = null;
  const wantedSkill = input.skillName?.trim().toLowerCase() || "";
  if (wantedSkill) {
    const skill = skillMap.get(wantedSkill);
    if (!skill) {
      throw new Error(`Skill "${wantedSkill}" tidak ditemukan.`);
    }
    activeSkill = { name: skill.name, body: await readSkillBody(skill) };
  }

  const temperature = input.temperature ??
    (input.variant ? VARIANT_TEMPERATURE[input.variant] : undefined);

  const mcp = await loadMcpChatTools();
  let system = systemPrompt(
    input.workspace,
    mode,
    skills,
    input.persona,
    activeSkill,
    prompts,
    mcp.serverSummaries,
    mcp.mode,
  );
  if (input.system?.trim()) {
    system = `${input.system.trim()}\n\n${system}`;
  }
  // NEXT-2: aturan repo + memori project juga ikut ke agent workflow.
  const contextQuery = [...input.turns].reverse().find((turn) => turn.role === "user")?.content ??
    "";
  system += await buildProjectContextPrompt(input.projectId, input.workspace, contextQuery);

  const turns: ChatTurn[] = [{ role: "system", content: system }];
  for (const turn of input.turns) {
    if (turn.role === "system") continue;
    turns.push(turn);
  }

  if (isCliLlmProvider(input.provider)) {
    return await runCliHeadless({ ...input, turns, mode });
  }

  const run = makeRun(
    input.provider,
    input.projectId,
    input.workspace,
    mode,
    skillMap,
    temperature,
    turns,
  );
  const toolLog: HeadlessToolLog[] = [];
  const filesTouched: string[] = [];
  run.mcpTools = mcp.byName;
  const tools = [...toolsFor(run.workspace, run.mode, run.skills.size > 0), ...mcp.defs];

  for (let step = 0; shouldContinueSteps(step, maxSteps); step++) {
    if (input.isCanceled?.()) {
      return {
        message: "(dibatalkan)",
        toolLog,
        createdTickets: run.createdTickets,
        filesTouched,
        canceled: true,
      };
    }

    const finalStep = isFinalMaxStep(step, maxSteps);
    const response = await complete(
      run.provider,
      turnsForStep(run.turns, finalStep),
      toolsForStep(tools, finalStep),
      run.temperature,
      input.maxTokens,
      {
        workspace: run.workspace,
      },
    );

    if (finalStep || response.toolCalls.length === 0) {
      const message = response.text ||
        (run.mode === "plan"
          ? "(Mode plan: tidak ada tool yang dijalankan. Aktifkan mode Build untuk implementasi.)"
          : "(selesai)");
      run.turns.push({ role: "assistant", content: message });
      return {
        message,
        toolLog,
        createdTickets: run.createdTickets,
        filesTouched,
        canceled: false,
      };
    }

    if (run.mode === "plan") {
      run.turns.push({
        role: "assistant",
        content: response.text,
        toolCalls: response.toolCalls,
      });
      const planAllowed = new Set([
        "use_skill",
        "list_documents",
        "get_document",
        "list_tickets",
        "get_ticket",
        "list_api_collections",
        "get_api_collection",
        "git_status",
        "git_diff",
        "git_log",
      ]);
      for (const call of response.toolCalls) {
        let result: string;
        if (!planAllowed.has(call.name) && !isMcpChatTool(call.name)) {
          result = "Tool tidak tersedia di mode Plan.";
        } else {
          try {
            result = await executeTool(run, call);
          } catch (error) {
            result = `Error: ${(error as Error).message}`;
          }
        }
        toolLog.push({ name: call.name, summary: toolSummary(call, result) });
        run.turns.push({ role: "tool", toolCallId: call.id, content: result });
      }
      continue;
    }

    run.turns.push({
      role: "assistant",
      content: response.text,
      toolCalls: response.toolCalls,
    });

    for (const call of response.toolCalls) {
      if (input.isCanceled?.()) {
        return {
          message: "(dibatalkan)",
          toolLog,
          createdTickets: run.createdTickets,
          filesTouched,
          canceled: true,
        };
      }
      let result: string;
      try {
        if (WRITE_TOOLS.has(call.name)) {
          if (!run.workspace) {
            result = "No workspace configured.";
          } else {
            result = await applyWriteFile(run.workspace, call);
            const args = safeParse(call.arguments);
            if (typeof args.path === "string" && args.path) {
              filesTouched.push(args.path);
            }
          }
        } else if (
          !run.workspace &&
          call.name !== "create_ticket" &&
          call.name !== "use_skill" &&
          call.name !== "list_api_collections" &&
          call.name !== "get_api_collection" &&
          call.name !== "create_api_request" &&
          call.name !== "update_api_request" &&
          !isMcpChatTool(call.name)
        ) {
          result = "No workspace configured.";
        } else {
          result = await executeTool(run, call);
        }
      } catch (error) {
        result = `Error: ${(error as Error).message}`;
      }
      toolLog.push({ name: call.name, summary: toolSummary(call, result) });
      run.turns.push({ role: "tool", toolCallId: call.id, content: result });
    }
  }

  return {
    message: "(selesai)",
    toolLog,
    createdTickets: run.createdTickets,
    filesTouched,
    canceled: false,
  };
}
