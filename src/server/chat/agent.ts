import type { LlmProviderRow } from "../../db/db.ts";
import {
  appendChatMessage,
  appendChatUsage,
  createChatSession,
  getChatRun,
  getChatSession,
  getLlmProvider,
  getProject,
  insertChatCompaction,
  latestChatCompaction,
  listChatMessages,
} from "../../db/db.ts";
import { lookupModelMeta } from "../../llm/model-meta.ts";
import { collectCodeReviewContext, defaultCodeReviewUserMessage } from "../code-review.ts";
import { loadEnabledSkills, projectSlug, readSkillBody, type SkillInfo } from "../skills.ts";
import {
  DEFAULT_PLAN_PROMPT,
  DEFAULT_SYSTEM_PROMPT,
  type PromptSettings,
  readPromptSettings,
} from "../prompts.ts";
import { needsToolPermission as toolPermissionNeeded } from "./approval.ts";
import { notifyAutomationAfterRun } from "../automation.ts";
import { complete, type CompleteResult, safeParse, VARIANT_TEMPERATURE } from "./llm.ts";
import { isCliLlmProvider } from "./cli-provider.ts";
import { runCliChatTurn } from "./cli-chat.ts";
import { applyStoredCompaction, compactTurns, sliceAfterWatermark } from "./compact.ts";
import {
  addUsageTotals,
  computeCostUsd,
  emptyUsageTotals,
  type LlmUsage,
  shouldAutoCompact,
} from "./usage.ts";
import {
  approvalResponse,
  deferredReviewResponse,
  prepareWriteChange,
  recordAppliedWrite,
  setAdvance,
} from "./review.ts";
import { isFinalMaxStep, shouldContinueSteps, toolsForStep, turnsForStep } from "./max-steps.ts";
import { addAutoApprovedTool, type ChatToolsSettings, readChatToolsSettings } from "./settings.ts";
import { scheduleSkillLearn } from "./skill-learn.ts";
import { describeToolCall, emitChatStep, summarizeToolResult } from "./steps.ts";
import { deleteRun, getRun, isRunActive, pruneRuns, setRun } from "./state.ts";
import { requestToolPermission } from "./permission.ts";
import {
  dropIncompleteAssistantTurn,
  hashText,
  journalNeedsReview,
  journalToolHashes,
  journalToolResult,
  journalToolStart,
  journalTurn,
  loadRunJournal,
  pendingBatchOf,
  resumeDecisionFor,
} from "./journal.ts";
import { finishRunStream, restoreRunStream } from "./run-stream.ts";
import { notifyRunFinished } from "./finish-notify.ts";
import { forceDeferReview } from "./background.ts";
import {
  loadMcpChatTools,
  type McpChatMode,
  mcpPrompt,
  type McpServerSummary,
} from "./mcp-tools.ts";
import { parsePendingChanges, parseSqliteTime, persistChatRun } from "./persist.ts";
import { createAgentWorktree, resolveRunWorkspace } from "./worktree.ts";
import { buildProjectContextPrompt } from "./project-context.ts";
import { mergeSessionTranscript } from "./session-transcript.ts";
import { runSpawnAgent } from "./subagent.ts";
import {
  applyWriteFile,
  executeTool,
  isMcpChatTool,
  resolveAttachments,
  SPAWN_AGENT_TOOL_NAME,
  toolsFor,
  WRITE_TOOLS,
} from "./tools.ts";
import type { ChatResponse, ChatStep, ChatTurn, Run, ToolCall, VisibleMessage } from "./types.ts";

const CODE_REVIEW_SKILL = "code-review";

function skillPrompt(skills: SkillInfo[]): string {
  if (!skills.length) return "";
  return "\n\nAvailable skills (call use_skill with the exact name when the task matches, " +
    "then follow its instructions):\n" +
    skills.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n");
}

export function activeSkillPrompt(name: string, body: string): string {
  return `\n\n## Active skill: ${name}\nThe user invoked /${name}. Follow these instructions for this request:\n\n${body}\n`;
}

const DEFAULT_PROMPTS: PromptSettings = {
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  planPrompt: DEFAULT_PLAN_PROMPT,
};

export function systemPrompt(
  workspace: string | null,
  mode: "plan" | "build",
  skills: SkillInfo[],
  persona?: string,
  activeSkill?: { name: string; body: string } | null,
  prompts: PromptSettings = DEFAULT_PROMPTS,
  mcpServers: McpServerSummary[] = [],
  mcpMode: McpChatMode = "off",
): string {
  const skillList = skillPrompt(skills);
  const mcpList = mcpPrompt(mcpServers, mcpMode);
  let prompt: string;
  if (mode === "plan") {
    prompt = workspace
      ? `${prompts.planPrompt}\nThe workspace root is: ${workspace}. Paths in your plan are relative to it.`
      : prompts.planPrompt;
  } else if (!workspace) {
    prompt =
      `${prompts.systemPrompt} No workspace is configured for this project, so file tools are ` +
      `unavailable; you can still use create_ticket to record tickets locally.`;
  } else {
    prompt =
      `${prompts.systemPrompt}\nThe workspace root is: ${workspace}. All tool paths are relative ` +
      `to this root (for example "src/index.ts"). Do not use absolute paths or "..".`;
  }
  const withPersona = persona?.trim() ? `${persona.trim()}\n\n${prompt}` : prompt;
  const withActive = activeSkill
    ? `${withPersona}${skillList}${mcpList}${activeSkillPrompt(activeSkill.name, activeSkill.body)}`
    : `${withPersona}${skillList}${mcpList}`;
  return withActive;
}

const SPAWN_AGENT_HINT =
  `\n\nYou can delegate a focused sub-task with the spawn_agent tool (prompt required; optional ` +
  `mode, roleId, skillName, maxSteps). Use it for isolated investigation or a bounded edit — ` +
  `not for the entire user request. Nested spawn_agent is not available. Writes from the child ` +
  `are applied and queued on your Review.`;

const RUN_TERMINAL_COMMAND_TOOL_NAME = "run_terminal_command";

/** Thin wrapper: the policy itself lives in `approval.ts` (unit tested). */
function needsToolPermission(
  run: Run,
  toolName: string,
  settings: { disabledTools: string[]; autoApproveTools: string[] },
): boolean {
  return toolPermissionNeeded({
    toolName,
    disabledTools: settings.disabledTools,
    autoApproveTools: settings.autoApproveTools,
    allowedTools: run.allowedTools,
  });
}

async function ensureToolPermission(
  run: Run,
  call: { name: string },
  label: string,
  settings: { disabledTools: string[]; autoApproveTools: string[] },
): Promise<{ outcome: "allowed" | "denied" | "cancelled"; id?: string }> {
  if (!needsToolPermission(run, call.name, settings)) return { outcome: "allowed" };
  const { id, decision } = await requestToolPermission(run, call.name, label);
  if (isCancelled(run)) return { outcome: "cancelled", id };
  if (decision === "deny") {
    emitChatStep(run, {
      id,
      kind: "permission",
      status: "error",
      title: `Ditolak: ${label}`,
      detail: "Tool tidak dijalankan.",
      toolName: call.name,
    });
    return { outcome: "denied", id };
  }
  if (decision === "always") {
    try {
      await addAutoApprovedTool(call.name);
    } catch {
      // keep the run going even if persisting the preference fails
    }
  }
  run.allowedTools?.add(call.name);
  emitChatStep(run, {
    id,
    kind: "permission",
    status: "done",
    title: decision === "always" ? `Selalu diizinkan: ${label}` : `Diizinkan: ${label}`,
    toolName: call.name,
  });
  return { outcome: "allowed", id };
}

/**
 * LOCAL-9E4116: kanal prompt izin akses terminal untuk sesi chat. Dipakai
 * `run_terminal_command` saat belum ada keputusan allow/not-allow tersimpan:
 * run berhenti sejenak menunggu jawaban Allow once / Always allow / No.
 */
function terminalAccessRequester(run: Run): (label: string) => Promise<"allow" | "deny"> {
  return async (label) => {
    const { id, decision } = await requestToolPermission(
      run,
      RUN_TERMINAL_COMMAND_TOOL_NAME,
      label,
    );
    if (isCancelled(run) || decision === "deny") {
      emitChatStep(run, {
        id,
        kind: "permission",
        status: "error",
        title: `Ditolak: ${label}`,
        detail: "Perintah terminal tidak dijalankan.",
        toolName: RUN_TERMINAL_COMMAND_TOOL_NAME,
      });
      return "deny";
    }
    emitChatStep(run, {
      id,
      kind: "permission",
      status: "done",
      title: decision === "always" ? `Selalu diizinkan: ${label}` : `Diizinkan: ${label}`,
      toolName: RUN_TERMINAL_COMMAND_TOOL_NAME,
    });
    return "allow";
  };
}

function isCancelled(run: Run): boolean {
  return run.cancelled === true || run.abort?.signal.aborted === true;
}

async function cancelledResponse(run: Run): Promise<ChatResponse> {
  run.cancelled = true;
  emitChatStep(run, {
    id: "run-cancelled",
    kind: "thinking",
    status: "done",
    title: "Chat dihentikan",
  });
  finishRunStream(run, {
    status: "cancelled",
    message: "Chat dihentikan.",
    sessionId: run.sessionId,
  });
  deleteRun(run.id);
  await persistChatRun(run, "interrupted");
  return { status: "cancelled", message: "Chat dihentikan.", sessionId: run.sessionId };
}

/**
 * Ends a run. When writes were applied with end-of-run review enabled, the run
 * stays in memory (with its pending changes) so the Review tab can still revert
 * them after the answer is complete.
 */
async function finishRun(run: Run, response: ChatResponse): Promise<ChatResponse> {
  // BG-6: tool yang sengaja tidak diulang saat resume dilaporkan ke UI.
  if (response.status === "done" && run.needsReview?.length) {
    response = { ...response, needsReview: run.needsReview };
  }
  finishRunStream(run, response);
  notifyRunFinished(run, response);
  if (response.status === "done" && run.pendingChanges.size > 0) {
    emitChatStep(run, {
      id: "review-deferred",
      kind: "approval",
      status: "done",
      title: `${run.pendingChanges.size} perubahan diterapkan`,
      detail: "Semua perubahan sudah ditulis. Review/revert kapan saja di tab Review.",
    });
    run.finishedAt = Date.now();
    run.emit = undefined;
    setRun(run);
    await persistChatRun(run, "review");
    return deferredReviewResponse(run, response.message);
  }
  // PROD-5: Build sukses tanpa review tertunda → automation pindah status tiket.
  if (response.status === "done") void notifyAutomationAfterRun(run);
  deleteRun(run.id);
  await persistChatRun(run, "review");
  return response;
}

interface ToolBatchContext {
  settings: ChatToolsSettings;
  disabledTools: Set<string>;
  applyWrites: boolean;
  deferReview: boolean;
}

type ToolBatchOutcome = { kind: "done" } | { kind: "review" } | { kind: "cancelled" };

/**
 * Jalankan satu batch tool call (mode Build) sekaligus menulis journal-nya
 * (BG-6). Dipisah dari `advance()` karena dipakai dua jalur: batch normal dari
 * response model, dan batch yang terputus karena crash — yang terakhir
 * dilanjutkan `resumeChatRun` **sebelum** model dipanggil lagi, supaya
 * `tool_call_id` lama dipakai ulang dan idempotency tetap berlaku.
 */
async function executeToolBatch(
  run: Run,
  batch: ToolCall[],
  ctx: ToolBatchContext,
): Promise<ToolBatchOutcome> {
  const { settings, disabledTools, applyWrites, deferReview } = ctx;
  run.pendingBatch = batch;
  run.batchResults = new Map();
  let hasReviews = false;

  for (const call of batch) {
    if (isCancelled(run)) return { kind: "cancelled" };
    const stepId = `tool-${call.id}`;
    const label = describeToolCall(call);

    // BG-6: saat resume, tool yang sudah punya `tool_result` di journal tidak
    // boleh dieksekusi ulang; tool non-idempoten yang terputus → needs_review.
    const decision = await resumeDecisionFor(run, call);
    if (decision.kind === "skip") {
      emitChatStep(run, {
        id: stepId,
        kind: "tool",
        status: "done",
        title: label,
        toolName: call.name,
        detail: `Sudah dijalankan sebelum crash: ${summarizeToolResult(decision.result)}`,
      });
      run.batchResults.set(call.id, decision.result);
      continue;
    }
    if (decision.kind === "needs_review") {
      await journalNeedsReview(run, call, decision.reason);
      run.needsReview = [
        ...(run.needsReview ?? []),
        { toolCallId: call.id, toolName: call.name, reason: decision.reason },
      ];
      emitChatStep(run, {
        id: stepId,
        kind: "tool",
        status: "error",
        title: `Butuh review: ${label}`,
        toolName: call.name,
        detail: decision.reason,
      });
      run.batchResults.set(
        call.id,
        `Perlu review manual: ${decision.reason} Periksa hasilnya lalu jalankan ulang bila perlu.`,
      );
      continue;
    }

    const permission = call.name === SPAWN_AGENT_TOOL_NAME
      ? { outcome: "allowed" as const }
      : await ensureToolPermission(run, call, label, settings);
    if (permission.outcome === "cancelled") return { kind: "cancelled" };
    if (permission.outcome === "denied") {
      run.batchResults.set(call.id, `Tool "${call.name}" dibatalkan oleh pengguna.`);
      continue;
    }
    emitChatStep(run, {
      id: stepId,
      kind: "tool",
      status: "running",
      title: label,
      toolName: call.name,
    });
    // BG-6: catat niat SEBELUM eksekusi supaya crash di tengah tool ketahuan
    // saat resume (`tool_call` tanpa `tool_result`).
    await journalToolStart(run, call);
    let result: string;
    try {
      if (disabledTools.has(call.name)) {
        result = `Tool "${call.name}" dinonaktifkan di Global Settings → Tools.`;
      } else if (call.name === SPAWN_AGENT_TOOL_NAME) {
        result = await runSpawnAgent(run, safeParse(call.arguments), {
          deferReview,
          disabledTools,
        });
      } else if (WRITE_TOOLS.has(call.name)) {
        const prepared = await prepareWriteChange(run, call);
        if (prepared.change) {
          // Hash isi file (sebelum/sesudah) → resume tahu apakah penulisan
          // sudah ter-apply ke disk atau belum.
          await journalToolHashes(run, call, {
            preHash: await hashText(prepared.change.before),
            postHash: await hashText(prepared.change.after),
          });
          if (applyWrites) {
            if (!run.workspace) {
              result = "No workspace configured.";
            } else {
              result = await applyWriteFile(run.workspace, call, prepared.change);
              await recordAppliedWrite(run, prepared.change, deferReview);
              if (deferReview) {
                emitChatStep(run, {
                  id: `applied-${call.id}`,
                  kind: "approval",
                  status: "done",
                  title: `Diterapkan: ${prepared.change.path}`,
                  toolName: call.name,
                  detail: "Perubahan bisa di-review atau di-revert di tab Review.",
                });
              }
            }
          } else {
            run.pendingChanges.set(call.id, prepared.change);
            hasReviews = true;
            emitChatStep(run, {
              id: stepId,
              kind: "approval",
              status: "done",
              title: `Menunggu persetujuan: ${prepared.change.path}`,
              toolName: call.name,
              detail: "Buka Review untuk menerima atau menolak perubahan.",
            });
            continue;
          }
        } else {
          result = prepared.result;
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
    await journalToolResult(run, call, result);
    emitChatStep(run, {
      id: stepId,
      kind: "tool",
      status: result.startsWith("Error:") ? "error" : "done",
      title: label,
      toolName: call.name,
      detail: summarizeToolResult(result),
    });
    run.batchResults.set(call.id, result);
  }

  if (hasReviews) return { kind: "review" };

  for (const call of batch) {
    const toolTurn: ChatTurn = {
      role: "tool",
      toolCallId: call.id,
      content: run.batchResults.get(call.id) ?? "Tidak dijalankan.",
    };
    run.turns.push(toolTurn);
    await journalTurn(run, toolTurn);
  }
  run.pendingBatch = [];
  run.batchResults.clear();
  return { kind: "done" };
}

/* -------------------------------------------------------------------------- *
 * NEXT-4: pemakaian token, estimasi biaya, dan auto-compaction.
 * -------------------------------------------------------------------------- */

/**
 * Watermark untuk auto-compaction: `id` pesan tepat sebelum pesan user terakhir
 * (jadi pesan user terakhir + jawabannya tidak pernah ikut diringkas).
 */
async function compactionWatermarkFor(
  sessionId: string,
  currentWatermark: string | null,
): Promise<string | null> {
  try {
    const all = await listChatMessages(sessionId);
    const visible = sliceAfterWatermark(all, currentWatermark);
    let lastUserIndex = -1;
    for (let index = visible.length - 1; index >= 0; index--) {
      if (visible[index].role === "user") {
        lastUserIndex = index;
        break;
      }
    }
    if (lastUserIndex > 0) return visible[lastUserIndex - 1].id;
    return currentWatermark;
  } catch {
    return currentWatermark;
  }
}

/**
 * Catat `usage` satu panggilan model: akumulasi di `run` (untuk indikator
 * context window + keputusan auto-compact) dan simpan satu baris `chat_usage`
 * (per pesan/panggilan) supaya bisa dilaporkan di `ReportsDialog`.
 *
 * `costUsd === null` berarti model tanpa metadata harga → kolom `cost_usd` NULL
 * ("harga tidak diketahui"), bukan 0.
 */
async function recordModelUsage(run: Run, usage: LlmUsage | undefined): Promise<void> {
  if (!usage) return;
  const costUsd = computeCostUsd(usage, run.modelPrice ?? null);
  run.usage = addUsageTotals(run.usage ?? emptyUsageTotals(), usage, costUsd);
  run.contextTokens = usage.inputTokens + usage.outputTokens;
  try {
    await appendChatUsage({
      sessionId: run.sessionId,
      projectId: run.projectId,
      providerId: run.provider.id,
      model: run.provider.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
      costUsd,
    });
  } catch {
    // Pencatatan usage tidak boleh menggagalkan chat.
  }
}

/**
 * Auto-compaction: dipicu **sekali per ambang** (lihat `shouldAutoCompact`).
 * Turn lama diringkas menjadi ringkasan terstruktur; pesan terakhir user dan
 * hasil tool sesudahnya tidak pernah dibuang. Ringkasan disimpan di
 * `chat_compactions` (riwayat asli di `chat_messages` tidak dihapus).
 */
async function maybeAutoCompact(
  run: Run,
  settings: { autoCompact: boolean; autoCompactThreshold: number },
): Promise<void> {
  if (!settings.autoCompact) return;
  const decision = shouldAutoCompact({
    usedTokens: run.contextTokens ?? 0,
    contextLimit: run.contextLimit ?? null,
    thresholdRatio: settings.autoCompactThreshold,
    lastTriggeredTokens: run.compactTriggeredTokens ?? null,
  });
  run.compactTriggeredTokens = decision.nextTriggeredTokens;
  if (!decision.trigger) return;

  const result = compactTurns(run.turns);
  if (!result.changed) return;

  run.turns = result.turns;
  // Konteks yang dikirim ke model ikut menyusut; angka ini hanya estimasi lokal
  // (nilai sebenarnya datang dari `usage` panggilan model berikutnya).
  run.contextTokens = Math.max(
    0,
    (run.contextTokens ?? 0) - Math.max(0, result.tokensBefore - result.tokensAfter),
  );
  emitChatStep(run, {
    id: `auto-compact-${crypto.randomUUID()}`,
    kind: "thinking",
    status: "done",
    title: "Konteks diringkas otomatis (auto-compact)",
    detail: `${result.messagesCompacted} turn lama → ringkasan · ${
      decision.percent ?? 0
    }% context window`,
  });
  try {
    await insertChatCompaction({
      sessionId: run.sessionId,
      summary: result.text,
      summaryJson: JSON.stringify(result.summary),
      messagesCompacted: result.messagesCompacted,
      tokensBefore: result.tokensBefore,
      tokensAfter: result.tokensAfter,
      trigger: "auto",
      compactedUntil: run.compactionWatermark ?? null,
    });
  } catch {
    // Gagal menyimpan catatan compaction tidak boleh menggagalkan run.
  }
}

export async function advance(run: Run): Promise<ChatResponse> {
  try {
    if (isCancelled(run)) return cancelledResponse(run);
    const settings = await readChatToolsSettings();
    const disabledTools = new Set(settings.disabledTools);
    // NEXT-4: metadata model (limit context window + harga) dari katalog aktif.
    // Tidak pernah melempar: tanpa metadata → limit `null`, biaya "tidak diketahui".
    const modelMeta = await lookupModelMeta(run.provider.model);
    run.contextLimit = modelMeta.contextLimit;
    run.modelPrice = modelMeta.cost;
    const mcp = await loadMcpChatTools();
    run.mcpTools = mcp.byName;
    // Kegagalan server MCP dulu hanya masuk log, jadi chat tampak "tidak punya
    // tool MCP" tanpa penjelasan. Sekarang terlihat langsung di stream.
    if (mcp.warnings.length) {
      emitChatStep(run, {
        id: "mcp-warning",
        kind: "thinking",
        status: "error",
        title: `MCP: ${mcp.warnings.length} server tidak bisa dimuat`,
        detail: mcp.warnings
          .map((warning) => `${warning.server}: ${warning.error}`)
          .join(" · ")
          .slice(0, 400),
      });
    }
    const allowSpawnAgent = !run.parentRunId;
    const tools = [
      ...toolsFor(run.workspace, run.mode, run.skills.size > 0, disabledTools, {
        allowSpawnAgent,
      }),
      ...mcp.defs,
    ];
    // BG-4: di mode `background` tidak ada penonton yang bisa menyetujui Review
    // mode `before`, jadi write selalu diterapkan lalu di-review di akhir.
    const deferReview = settings.writeReviewMode === "end" || forceDeferReview();
    const applyWrites = settings.autoApproveWrites || deferReview;
    const maxSteps = settings.maxSteps;
    // BG-6: konfigurasi run (provider/model/mode/maxSteps) ikut dipersist supaya
    // run yang terputus bisa dilanjutkan tanpa menebak setelannya.
    run.maxSteps = maxSteps;
    // Child run (`spawn_agent`) sementara: tidak punya baris `chat_runs` sendiri.
    if (!run.parentRunId) await persistChatRun(run, "running");
    const batchContext: ToolBatchContext = { settings, disabledTools, applyWrites, deferReview };
    // BG-6: lanjutkan batch tool yang terputus — sebelum model dipanggil lagi,
    // jadi `tool_call_id` lama dipakai ulang dan tool yang sudah punya hasil
    // tidak dieksekusi dua kali.
    if (isCliLlmProvider(run.provider)) {
      return await runCliChatTurn(run, {
        finish: async (cliRun, message) => {
          if (cliRun.mode === "build") scheduleSkillLearn(cliRun);
          return await finishRun(cliRun, {
            status: "done",
            message,
            sessionId: cliRun.sessionId,
            changes: cliRun.mode === "plan" ? [] : cliRun.changes,
            createdTickets: cliRun.mode === "plan" ? [] : cliRun.createdTickets,
          });
        },
        cancelled: cancelledResponse,
        recordUsage: recordModelUsage,
      });
    }
    const resumeBatch = run.mode === "build" ? pendingBatchOf(run.turns) : [];
    if (resumeBatch.length) {
      const outcome = await executeToolBatch(run, resumeBatch, batchContext);
      if (outcome.kind === "cancelled") return cancelledResponse(run);
      if (outcome.kind === "review") {
        run.emit = undefined;
        return approvalResponse(run);
      }
    }
    for (let step = 0; shouldContinueSteps(step, maxSteps); step++) {
      if (isCancelled(run)) return cancelledResponse(run);
      const finalStep = isFinalMaxStep(step, maxSteps);
      const thinkingId = crypto.randomUUID();
      emitChatStep(run, {
        id: thinkingId,
        kind: "thinking",
        status: "running",
        title: step === 0 ? "Menganalisis permintaan…" : "Melanjutkan ke langkah berikutnya…",
      });
      let response: CompleteResult;
      try {
        response = await complete(
          run.provider,
          turnsForStep(run.turns, finalStep),
          toolsForStep(tools, finalStep),
          run.temperature,
          undefined,
          {
            workspace: run.workspace,
            signal: run.abort?.signal,
          },
        );
      } catch (error) {
        if (isCancelled(run)) return cancelledResponse(run);
        emitChatStep(run, {
          id: thinkingId,
          kind: "thinking",
          status: "error",
          title: "Gagal menghubungi model",
          detail: (error as Error).message,
        });
        throw error;
      }
      // NEXT-4: catat token/biaya panggilan ini (sebelum cek cancel supaya token
      // yang sudah terpakai tetap tercatat).
      await recordModelUsage(run, response.usage);
      if (isCancelled(run)) return cancelledResponse(run);
      emitChatStep(run, {
        id: thinkingId,
        kind: "thinking",
        status: "done",
        title: "Analisis selesai",
      });
      await maybeAutoCompact(run, settings);

      if (finalStep || response.toolCalls.length === 0) {
        const message = response.text ||
          (run.mode === "plan"
            ? "(Mode plan: tidak ada tool yang dijalankan. Aktifkan mode Build untuk implementasi.)"
            : "(selesai)");
        const assistantTurn: ChatTurn = { role: "assistant", content: message };
        run.turns.push(assistantTurn);
        await journalTurn(run, assistantTurn);
        await appendChatMessage(run.sessionId, "assistant", message, run.changes);
        emitChatStep(run, {
          id: "assistant-final",
          kind: "assistant",
          status: "done",
          title: "Selesai",
        });
        if (run.mode === "build") scheduleSkillLearn(run);
        return finishRun(run, {
          status: "done",
          message,
          sessionId: run.sessionId,
          changes: run.mode === "plan" ? [] : run.changes,
          createdTickets: run.mode === "plan" ? [] : run.createdTickets,
        });
      }

      if (run.mode === "plan") {
        const planAssistantTurn: ChatTurn = {
          role: "assistant",
          content: response.text,
          toolCalls: response.toolCalls,
        };
        run.turns.push(planAssistantTurn);
        await journalTurn(run, planAssistantTurn);
        const planAllowed = new Set([
          "use_skill",
          "list_documents",
          "get_document",
          "list_tickets",
          "get_ticket",
          "list_api_collections",
          "get_api_collection",
          SPAWN_AGENT_TOOL_NAME,
          "git_status",
          "git_diff",
          "git_log",
        ]);
        for (const call of response.toolCalls) {
          if (isCancelled(run)) return cancelledResponse(run);
          const stepId = `tool-${call.id}`;
          const label = describeToolCall(call);
          const allowedByPlan = planAllowed.has(call.name) || isMcpChatTool(call.name);
          const permission = allowedByPlan && !disabledTools.has(call.name) &&
              call.name !== SPAWN_AGENT_TOOL_NAME
            ? await ensureToolPermission(run, call, label, settings)
            : { outcome: "allowed" as const };
          if (permission.outcome === "cancelled") return cancelledResponse(run);
          if (permission.outcome === "denied") {
            const deniedTurn: ChatTurn = {
              role: "tool",
              toolCallId: call.id,
              content: `Tool "${call.name}" dibatalkan oleh pengguna.`,
            };
            run.turns.push(deniedTurn);
            await journalTurn(run, deniedTurn);
            continue;
          }
          emitChatStep(run, {
            id: stepId,
            kind: "tool",
            status: "running",
            title: label,
            toolName: call.name,
          });
          let result: string;
          if (disabledTools.has(call.name)) {
            result = `Tool "${call.name}" dinonaktifkan di Global Settings → Tools.`;
          } else if (!planAllowed.has(call.name) && !isMcpChatTool(call.name)) {
            result = "Tool tidak tersedia di mode Plan.";
          } else if (call.name === SPAWN_AGENT_TOOL_NAME) {
            try {
              result = await runSpawnAgent(run, safeParse(call.arguments), {
                deferReview,
                disabledTools,
              });
            } catch (error) {
              result = `Error: ${(error as Error).message}`;
            }
          } else {
            try {
              result = await executeTool(run, call);
            } catch (error) {
              result = `Error: ${(error as Error).message}`;
            }
          }
          emitChatStep(run, {
            id: stepId,
            kind: "tool",
            status: result.startsWith("Error:") ? "error" : "done",
            title: label,
            toolName: call.name,
            detail: summarizeToolResult(result),
          });
          const planToolTurn: ChatTurn = { role: "tool", toolCallId: call.id, content: result };
          run.turns.push(planToolTurn);
          await journalTurn(run, planToolTurn);
        }
        continue;
      }

      const assistantToolTurn: ChatTurn = {
        role: "assistant",
        content: response.text,
        toolCalls: response.toolCalls,
      };
      run.turns.push(assistantToolTurn);
      await journalTurn(run, assistantToolTurn);

      const outcome = await executeToolBatch(run, response.toolCalls, batchContext);
      if (outcome.kind === "cancelled") return cancelledResponse(run);
      if (outcome.kind === "review") {
        run.emit = undefined;
        return approvalResponse(run);
      }
    }
    if (isCancelled(run)) return cancelledResponse(run);
    const message = "(selesai)";
    await appendChatMessage(run.sessionId, "assistant", message, run.changes);
    emitChatStep(run, {
      id: "assistant-final",
      kind: "assistant",
      status: "done",
      title: "Selesai",
    });
    scheduleSkillLearn(run);
    return finishRun(run, {
      status: "done",
      message,
      sessionId: run.sessionId,
      changes: run.changes,
      createdTickets: run.createdTickets,
    });
  } catch (error) {
    if (isCancelled(run)) return cancelledResponse(run);
    emitChatStep(run, {
      id: "run-error",
      kind: "thinking",
      status: "error",
      title: "Terjadi kesalahan",
      detail: (error as Error).message,
    });
    finishRunStream(run, {
      status: "error",
      error: (error as Error).message,
      sessionId: run.sessionId,
    });
    notifyRunFinished(run, {
      status: "error",
      error: (error as Error).message,
      sessionId: run.sessionId,
    });
    await persistChatRun(run, "interrupted");
    deleteRun(run.id);
    return { status: "error", error: (error as Error).message, sessionId: run.sessionId };
  }
}

export interface StartChatOptions {
  /**
   * NEXT-6: jalankan Build di git worktree terisolasi
   * (`{appDataDir}/agent-worktrees/...`) sehingga working tree utama tidak
   * tersentuh dan beberapa tiket bisa dikerjakan paralel.
   */
  isolatedWorktree?: boolean;
  /** Label worktree/branch (mis. key tiket atau potongan prompt user). */
  worktreeLabel?: string;
}

export async function startChat(
  projectId: string,
  provider: LlmProviderRow,
  workspace: string | null,
  messages: VisibleMessage[],
  sessionId?: string,
  variant: string = "medium",
  mode: "plan" | "build" = "build",
  rolePersona?: string,
  skillName?: string,
  emit?: (step: ChatStep) => void,
  options: StartChatOptions = {},
): Promise<ChatResponse> {
  pruneRuns();

  let session = sessionId ? await getChatSession(sessionId) : null;
  if (!session || session.project_id !== projectId) session = null;
  if (!session) {
    const firstUser = messages.find((message) => message.role === "user")?.content ?? "Chat";
    session = await createChatSession(projectId, firstUser.slice(0, 60) || "Chat");
  }

  const stored = await listChatMessages(session.id);
  // NEXT-4: compaction manual/otomatis sebelumnya memangkas konteks — pesan
  // sebelum watermark (id pesan terakhir yang diringkas) tidak dikirim ulang,
  // diganti ringkasan terstruktur. Baris aslinya tetap ada di `chat_messages`
  // sehingga riwayat lengkap tetap bisa di-expand di UI.
  const compaction = await latestChatCompaction(session.id);
  const visibleStored = sliceAfterWatermark(stored, compaction?.compacted_until ?? null);
  const merged = mergeSessionTranscript(visibleStored, messages);
  for (const message of merged.append) {
    await appendChatMessage(session.id, message.role, message.content);
  }
  // Watermark untuk auto-compaction: semua pesan sebelum pesan user terakhir.
  const watermarkForRun = await compactionWatermarkFor(
    session.id,
    compaction?.compacted_until ?? null,
  );

  const project = await getProject(projectId);
  /**
   * NEXT-6: "Run in isolated worktree". Hanya untuk Build — mode Plan tetap
   * read-only di working tree utama (`resolveRunWorkspace` mengembalikan
   * workspace project apa adanya bila opsi tidak dipakai).
   */
  let runWorkspace = workspace;
  let worktreePath: string | undefined;
  let worktreeBranch: string | undefined;
  if (options.isolatedWorktree && mode !== "plan") {
    if (!workspace) {
      return {
        status: "error",
        error: "Workspace project belum diatur — worktree terisolasi tidak bisa dibuat.",
        sessionId: session.id,
      };
    }
    const label = options.worktreeLabel?.trim() ||
      messages.find((message) => message.role === "user")?.content.trim().slice(0, 40) ||
      "build";
    try {
      const handle = await createAgentWorktree({ workspace, projectId, label });
      runWorkspace = handle.path;
      worktreePath = handle.path;
      worktreeBranch = handle.branch;
    } catch (error) {
      return {
        status: "error",
        error: `Gagal membuat worktree terisolasi: ${(error as Error).message}`,
        sessionId: session.id,
      };
    }
  }
  let isolatedNote = "";
  if (worktreeBranch) {
    isolatedNote = `\n\nThis Build run works in an isolated git worktree on branch ` +
      `"${worktreeBranch}". The main working tree is untouched; the user merges ` +
      "the branch from the Worktrees panel.";
  }

  const slug = projectSlug(project?.name ?? "", projectId);
  const skills = await loadEnabledSkills(runWorkspace, slug);
  const skillMap = new Map(skills.map((skill) => [skill.name, skill]));
  const prompts = await readPromptSettings();
  const mcpCatalog = await loadMcpChatTools();

  let activeSkill: { name: string; body: string } | null = null;
  const wantedSkill = skillName?.trim().toLowerCase() || "";
  if (wantedSkill) {
    const skill = skillMap.get(wantedSkill);
    if (!skill) {
      return { status: "error", error: "unknown_skill", sessionId: session.id };
    }
    activeSkill = { name: skill.name, body: await readSkillBody(skill) };
  }

  let resolvedMessages = merged.transcript;
  let effectiveMode = mode;
  if (wantedSkill === CODE_REVIEW_SKILL) {
    effectiveMode = "plan";
    const last = resolvedMessages[resolvedMessages.length - 1];
    if (last?.role === "user") {
      const gitContext = runWorkspace
        ? await collectCodeReviewContext(runWorkspace)
        : "No workspace configured; review from the user request only.";
      const enriched = defaultCodeReviewUserMessage(last.content, gitContext);
      resolvedMessages = [...resolvedMessages.slice(0, -1), { ...last, content: enriched }];
    }
  }

  const resolved = await Promise.all(
    resolvedMessages.map(async (message) => ({
      ...message,
      attachments: await resolveAttachments(runWorkspace, message.attachments),
    })),
  );

  // NEXT-2: aturan repo (AGENTS.md/CLAUDE.md/.lullaby/rules.md) + memori
  // project disuntikkan otomatis di setiap sesi baru; sakelarnya per project.
  const contextQuery = [...resolved]
    .reverse()
    .find((message) => message.role === "user")?.content ?? "";
  const projectContext = await buildProjectContextPrompt(projectId, runWorkspace, contextQuery);

  const baseTurns: ChatTurn[] = [
    {
      role: "system",
      content: systemPrompt(
        runWorkspace,
        effectiveMode,
        skills,
        rolePersona,
        activeSkill,
        prompts,
        mcpCatalog.serverSummaries,
        mcpCatalog.mode,
      ) + SPAWN_AGENT_HINT + isolatedNote + projectContext,
    },
    ...resolved.map((message) => ({
      role: message.role,
      content: message.content,
      attachments: message.attachments,
    })),
  ];
  const run: Run = {
    id: crypto.randomUUID(),
    provider,
    workspace: runWorkspace,
    ...(worktreePath ? { worktreePath } : {}),
    ...(worktreeBranch ? { worktreeBranch } : {}),
    sessionId: session.id,
    temperature: VARIANT_TEMPERATURE[variant],
    turns: compaction?.summary ? applyStoredCompaction(baseTurns, compaction.summary) : baseTurns,
    usage: emptyUsageTotals(),
    compactTriggeredTokens: null,
    compactionWatermark: watermarkForRun,
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId,
    mode: effectiveMode,
    ...(activeSkill ? { skillName: activeSkill.name } : {}),
    skills: skillMap,
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
    emit,
    abort: new AbortController(),
    allowedTools: new Set(),
  };
  // BG-6: journal percakapan awal (system + pesan user) supaya resume bisa
  // membangun ulang `turns` tanpa bergantung pada UI.
  run.toolHashes = new Map();
  // LOCAL-9E4116: kanal prompt izin terminal untuk sesi chat ini.
  run.requestTerminalAccess = terminalAccessRequester(run);
  for (const turn of run.turns) await journalTurn(run, turn);
  setRun(run);
  await persistChatRun(run, "running");
  return await advance(run);
}

const RESUMABLE_STATUSES = new Set(["resumable", "interrupted", "running"]);

/**
 * BG-6: lanjutkan run yang terputus (proses mati / crash) dari journal.
 *
 * Urutannya:
 * 1. status `resumable` + konfigurasi (`provider_id`, `model`, `mode`,
 *    `skill_id`, `max_steps`, `temperature`) dibaca dari `chat_runs`,
 * 2. journal (`chat_run_steps`) dimuat: `turns` membangun ulang percakapan,
 *    `steps` mengisi ulang ring buffer (UI reattach tetap melihat langkah lama),
 *    `tools` jadi dasar idempotency per `tool_call_id`,
 * 3. `advance()` melanjutkan batch tool yang terputus lalu loop model seperti
 *    biasa.
 */
export async function resumeChatRun(runId: string): Promise<ChatResponse> {
  pruneRuns();
  const row = await getChatRun(runId);
  if (!row) return { status: "error", error: "run_not_found" };
  if (!RESUMABLE_STATUSES.has(row.status)) {
    return { status: "error", error: "run_not_resumable", sessionId: row.session_id };
  }
  const live = getRun(runId);
  if (live && isRunActive(live)) {
    return { status: "error", error: "run_already_running", sessionId: row.session_id };
  }

  const provider = row.provider_id ? await getLlmProvider(row.provider_id) : null;
  if (!provider) {
    return { status: "error", error: "provider_missing", sessionId: row.session_id };
  }

  const journal = await loadRunJournal(runId);
  const project = await getProject(row.project_id);
  // NEXT-6: run ber-worktree dilanjutkan di root worktree-nya, bukan workspace utama.
  const worktreePath = row.worktree_path?.trim() ?? "";
  const workspace = resolveRunWorkspace(project?.workspace_path ?? null, worktreePath);
  const slug = projectSlug(project?.name ?? "", row.project_id);
  const skills = await loadEnabledSkills(workspace, slug);
  const mode = row.mode === "plan" ? "plan" : "build";
  // Mode Plan: assistant turn yang belum selesai dibuang supaya model cukup
  // mengulang rencananya (tool Plan read-only, tidak ada efek samping ganda).
  const turns = mode === "plan" ? dropIncompleteAssistantTurn(journal.turns) : [...journal.turns];
  const pending = live?.pendingChanges.size
    ? live.pendingChanges
    : parsePendingChanges(row.pending_changes);

  const run: Run = {
    id: row.id,
    provider: { ...provider, model: row.model ?? provider.model },
    workspace,
    sessionId: row.session_id,
    temperature: row.temperature ?? undefined,
    turns,
    pendingBatch: [],
    pendingChanges: pending,
    batchResults: new Map(),
    changes: live?.changes ?? [],
    projectId: row.project_id,
    mode,
    skills: new Map(skills.map((skill) => [skill.name, skill])),
    mcpTools: new Map(),
    createdTickets: live?.createdTickets ?? [],
    createdAt: parseSqliteTime(row.created_at) ?? Date.now(),
    allowedTools: new Set(),
    abort: new AbortController(),
    journal,
    toolHashes: new Map(),
    ...(row.skill_id ? { skillName: row.skill_id } : {}),
    ...(row.max_steps ? { maxSteps: row.max_steps } : {}),
    ...(worktreePath ? { worktreePath } : {}),
    ...(row.worktree_branch ? { worktreeBranch: row.worktree_branch } : {}),
    resumable: true,
  };
  restoreRunStream(run, journal.steps);
  // LOCAL-9E4116: run yang dilanjutkan tetap bisa meminta izin terminal.
  run.requestTerminalAccess = terminalAccessRequester(run);
  setRun(run);
  await persistChatRun(run, "running");
  return await advance(run);
}

setAdvance(advance);
