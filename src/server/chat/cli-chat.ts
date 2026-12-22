/**
 * Jalur chat / headless untuk provider CLI (Cursor / Antigravity).
 * Loop tool HTTP di `agent.ts` tidak dipakai di sini.
 */
import { appendChatMessage, getChatSession, updateChatSessionCliRef } from "../../db/db.ts";
import { readChatToolsSettings } from "./settings.ts";
import {
  CliResumeError,
  type CliRunResult,
  effortFromTemperature,
  flattenTurnsToPrompt,
  isCliLlmProvider,
  lastUserPrompt,
  runCliAgent,
} from "./cli-provider.ts";
import { applyCliWorkspaceChanges, snapshotCliWorkspace } from "./cli-workspace.ts";
import { journalTurn } from "./journal.ts";
import { emitChatStep } from "./steps.ts";
import type { ChatTurn, Run } from "./types.ts";
import type { HeadlessAgentInput, HeadlessAgentResult } from "./headless.ts";

function isCancelled(run: Run): boolean {
  return run.cancelled === true || run.abort?.signal.aborted === true;
}

async function persistCliSession(run: Run, cliSessionId: string | undefined): Promise<void> {
  if (!run.sessionId || !cliSessionId) return;
  try {
    await updateChatSessionCliRef(run.sessionId, run.provider.id, cliSessionId);
  } catch {
    // Resume bersifat best-effort.
  }
}

async function resumeIdFor(run: Run): Promise<string | null> {
  if (!run.sessionId) return null;
  const session = await getChatSession(run.sessionId);
  if (!session) return null;
  if (session.cli_provider_id !== run.provider.id) return null;
  return session.cli_session_id?.trim() || null;
}

export async function runCliChatTurn(
  run: Run,
  hooks: {
    finish: (run: Run, message: string) => Promise<import("./types.ts").ChatResponse>;
    cancelled: (run: Run) => Promise<import("./types.ts").ChatResponse>;
    recordUsage: (run: Run, usage: CliRunResult["usage"]) => Promise<void>;
  },
): Promise<import("./types.ts").ChatResponse> {
  if (!isCliLlmProvider(run.provider)) {
    throw new Error("runCliChatTurn hanya untuk provider CLI.");
  }
  const settings = await readChatToolsSettings();
  const deferReview = settings.writeReviewMode === "end" || !settings.autoApproveWrites;
  const applyReview = !settings.autoApproveWrites;
  const resumeId = await resumeIdFor(run);
  const prompt = resumeId ? lastUserPrompt(run.turns) : flattenTurnsToPrompt(run.turns);

  const thinkingId = crypto.randomUUID();
  emitChatStep(run, {
    id: thinkingId,
    kind: "thinking",
    status: "running",
    title: run.mode === "plan" ? "CLI merencanakan…" : "CLI menjalankan Build…",
  });

  const snapshot = run.mode === "build" ? await snapshotCliWorkspace(run.workspace) : null;

  const execute = async (resume: string | null, nextPrompt: string) => {
    return await runCliAgent({
      provider: run.provider,
      prompt: nextPrompt,
      workspace: run.workspace,
      mode: run.mode,
      resumeId: resume,
      effort: effortFromTemperature(run.temperature),
      signal: run.abort?.signal,
      onDelta: (delta) => {
        emitChatStep(run, {
          id: `cli-delta-${thinkingId}`,
          kind: "assistant",
          status: "running",
          title: "CLI",
          detail: delta.slice(-400),
        });
      },
      onToolStep: (step) => {
        emitChatStep(run, {
          id: `cli-tool-${crypto.randomUUID()}`,
          kind: "tool",
          status: "done",
          title: step.summary || step.name,
          toolName: step.name,
        });
      },
    });
  };

  let result: CliRunResult;
  try {
    result = await execute(resumeId, prompt);
  } catch (error) {
    if (resumeId && error instanceof CliResumeError) {
      await updateChatSessionCliRef(run.sessionId, null, null);
      result = await execute(null, flattenTurnsToPrompt(run.turns));
    } else {
      throw error;
    }
  }

  if (result.canceled || isCancelled(run)) return await hooks.cancelled(run);

  await hooks.recordUsage(run, result.usage);
  await persistCliSession(run, result.sessionId);

  if (run.mode === "build" && snapshot) {
    await applyCliWorkspaceChanges(run, snapshot, applyReview && deferReview);
  }

  const message = result.text ||
    (run.mode === "plan" ? "(Mode plan: CLI selesai tanpa teks.)" : "(selesai)");
  const assistantTurn: ChatTurn = { role: "assistant", content: message };
  run.turns.push(assistantTurn);
  await journalTurn(run, assistantTurn);
  await appendChatMessage(run.sessionId, "assistant", message, run.changes);
  emitChatStep(run, {
    id: thinkingId,
    kind: "thinking",
    status: "done",
    title: "CLI selesai",
  });
  emitChatStep(run, {
    id: "assistant-final",
    kind: "assistant",
    status: "done",
    title: "Selesai",
  });
  return await hooks.finish(run, message);
}

export async function runCliHeadless(input: HeadlessAgentInput): Promise<HeadlessAgentResult> {
  const mode = input.mode ?? "build";
  const snapshot = mode === "build" ? await snapshotCliWorkspace(input.workspace) : null;
  const prompt = flattenTurnsToPrompt(input.turns);
  const abort = new AbortController();
  const timer = setInterval(() => {
    if (input.isCanceled?.()) abort.abort();
  }, 250);
  try {
    const result = await runCliAgent({
      provider: input.provider,
      prompt,
      workspace: input.workspace,
      mode,
      effort: effortFromTemperature(input.temperature),
      signal: abort.signal,
    });
    if (result.canceled || input.isCanceled?.()) {
      return {
        message: "(dibatalkan)",
        toolLog: result.toolLog,
        createdTickets: [],
        filesTouched: [],
        canceled: true,
      };
    }
    let filesTouched: string[] = [];
    if (mode === "build" && snapshot && input.workspace) {
      const dummy: Run = {
        id: crypto.randomUUID(),
        provider: input.provider,
        workspace: input.workspace,
        sessionId: "",
        turns: [],
        pendingBatch: [],
        pendingChanges: new Map(),
        batchResults: new Map(),
        changes: [],
        projectId: input.projectId,
        mode,
        skills: new Map(),
        mcpTools: new Map(),
        createdTickets: [],
        createdAt: Date.now(),
      };
      filesTouched = await applyCliWorkspaceChanges(dummy, snapshot, false);
    }
    return {
      message: result.text || "(selesai)",
      toolLog: result.toolLog,
      createdTickets: [],
      filesTouched,
      canceled: false,
    };
  } finally {
    clearInterval(timer);
  }
}
