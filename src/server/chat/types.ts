import type { McpServerInput } from "../../config/schema.ts";
import type { ChatChange, LlmProviderRow } from "../../db/db.ts";
import type { DiffHunk } from "../diff.ts";
import type { SkillInfo } from "../skills.ts";
import type { RunJournal } from "./journal.ts";
import type { RunStream } from "./run-stream.ts";
import type { ModelPrice, UsageTotals } from "./usage.ts";

export interface McpToolBinding {
  server: McpServerInput;
  toolName: string;
  disableKey: string;
}

export interface ChatAttachment {
  type: "image" | "text" | "workspace";
  name: string;
  mime?: string;
  path?: string;
  data?: string;
}

export interface ChatTurn {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  attachments?: ChatAttachment[];
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface VisibleMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachment[];
}

export interface CreatedTicket {
  id: string;
  key: string;
  title: string;
}

export interface PendingHunk extends DiffHunk {
  decision: "pending" | "accepted" | "rejected";
}

/** `delete` = file dihapus (aksi `delete_file`), bukan sekadar dikosongkan. */
export type ChangeAction = "create" | "update" | "delete";

export interface PendingFileChange {
  callId: string;
  path: string;
  action: ChangeAction;
  added: number;
  removed: number;
  hunks: PendingHunk[];
  /** true = change already written to disk; review can only revert it. */
  applied?: boolean;
}

export type ChatResponse =
  | {
    status: "done";
    message: string;
    sessionId: string;
    changes: ChatChange[];
    createdTickets: CreatedTicket[];
    /** Present when the finished run still offers an end-of-run review. */
    runId?: string;
    pendingChanges?: PendingFileChange[];
    reviewDeferred?: boolean;
    /** BG-6: tool yang tidak diulang otomatis setelah resume (butuh review manual). */
    needsReview?: Array<{ toolCallId: string; toolName: string; reason: string }>;
  }
  | {
    status: "approval_required";
    runId: string;
    pending: PendingApproval[];
    pendingChanges: PendingFileChange[];
    sessionId: string;
    changes: ChatChange[];
    createdTickets: CreatedTicket[];
  }
  | { status: "error"; error: string; sessionId?: string }
  | { status: "cancelled"; message: string; sessionId: string };

export interface PendingApproval {
  id: string;
  tool: string;
  summary: string;
}

export type ChatStepKind = "thinking" | "tool" | "approval" | "permission" | "assistant";

export type ToolPermissionDecision = "once" | "always" | "deny";

export interface ChatStep {
  id: string;
  kind: ChatStepKind;
  status: "running" | "done" | "error";
  title: string;
  detail?: string;
  toolName?: string;
  ts: number;
}

export interface ChatStepEvent extends ChatStep {
  /** Nomor urut monoton per run (dasar reattach `fromSeq`). */
  seq: number;
  runId: string;
  projectId: string;
  sessionId: string;
}

export interface Run {
  id: string;
  provider: LlmProviderRow;
  workspace: string | null;
  sessionId: string;
  temperature?: number;
  turns: ChatTurn[];
  pendingBatch: ToolCall[];
  pendingChanges: Map<string, PendingChange>;
  batchResults: Map<string, string>;
  changes: ChatChange[];
  projectId: string;
  mode: "plan" | "build";
  skills: Map<string, SkillInfo>;
  mcpTools: Map<string, McpToolBinding>;
  createdTickets: CreatedTicket[];
  createdAt: number;
  /** Set when the run completed but keeps pending changes for end-of-run review. */
  finishedAt?: number;
  /** true = run dihidrasi ulang dari `chat_runs` setelah app berhenti di tengah run. */
  interrupted?: boolean;
  emit?: (step: ChatStep) => void;
  abort?: AbortController;
  cancelled?: boolean;
  allowedTools?: Set<string>;
  /**
   * Ring buffer langkah milik run (bukan milik koneksi). Dipakai
   * `GET .../chat/runs/:runId/stream` supaya UI bisa menempel ulang setelah
   * window ditutup atau webview direload.
   */
  stream?: RunStream;
  /**
   * BG-6: journal run yang dimuat saat resume (`resumeChatRun`). Tidak di-set
   * untuk run baru, jadi semua tool dieksekusi seperti biasa.
   */
  journal?: RunJournal;
  /** BG-6: hash isi file per tool call (idempotency `write_file` saat resume). */
  toolHashes?: Map<string, { preHash?: string; postHash?: string }>;
  /** BG-6: konfigurasi yang dipersist di `chat_runs` (bahan resume). */
  skillName?: string;
  maxSteps?: number | null;
  /** true = run dihidrasi dari `chat_runs` berstatus `resumable`. */
  resumable?: boolean;
  /** BG-6: tool yang tidak diulang otomatis setelah resume. */
  needsReview?: Array<{ toolCallId: string; toolName: string; reason: string }>;
  /** Present on ephemeral child runs created by spawn_agent. */
  parentRunId?: string;
  /** Child run ids spawned from this parent (in-flight + finished this turn). */
  childRunIds?: string[];
  /** Concurrent in-flight spawn_agent count on this parent. */
  activeSubagentCount?: number;
  pendingPermission?: {
    id: string;
    toolName: string;
    resolve: (decision: ToolPermissionDecision) => void;
  };
  /**
   * LOCAL-9E4116: kanal prompt izin akses terminal sesi chat. Diisi `agent.ts`
   * untuk run interaktif; `null`/undefined berarti tidak ada UI yang bisa
   * ditanya (mis. run headless) sehingga perintah ditolak.
   */
  requestTerminalAccess?: ((label: string) => Promise<"allow" | "deny">) | null;
  /**
   * PROD-5: tiket milik run ini. Opsional — bila kosong, automation membaca
   * key tiket dari prompt auto-build (`Kerjakan tiket LOCAL-xxxxxx: …`).
   */
  ticketKey?: string;
  /** true = pengguna menolak minimal satu hunk di tab Review. */
  reviewRejected?: boolean;
  /** NEXT-4: akumulasi token + estimasi biaya sesi selama run ini. */
  usage?: UsageTotals;
  /** NEXT-4: token konteks pada panggilan model terakhir (prompt + completion). */
  contextTokens?: number;
  /** NEXT-4: limit context window model terpilih (`null` = tidak diketahui). */
  contextLimit?: number | null;
  /** NEXT-4: harga model terpilih (`null` = harga tidak diketahui). */
  modelPrice?: ModelPrice | null;
  /**
   * NEXT-4: jumlah token saat auto-compaction terakhir terpicu. Dipakai
   * `shouldAutoCompact` sebagai histeresis supaya ambang tidak memicu loop.
   */
  compactTriggeredTokens?: number | null;
  /**
   * NEXT-4: watermark compaction yang berlaku untuk sesi ini — `id` pesan
   * terakhir yang boleh diringkas (semua pesan sebelum pesan user terakhir).
   * Disimpan ke `chat_compactions.compacted_until` saat auto-compaction jalan.
   */
  compactionWatermark?: string | null;
  /** Automation pasca-review sudah dijalankan (idempotent per run). */
  automationDone?: boolean;
  /**
   * NEXT-6: root worktree terisolasi milik run ini. Saat di-set, `workspace`
   * menunjuk path worktree (bukan `workspace_path` project).
   */
  worktreePath?: string;
  /** NEXT-6: branch worktree (`agent/<label>`); dipakai panel worktree + PR. */
  worktreeBranch?: string;
}

export interface PendingChange {
  call: ToolCall;
  path: string;
  action: ChangeAction;
  before: string;
  after: string;
  hunks: DiffHunk[];
  added: number;
  removed: number;
  decisions: Map<number, boolean>;
  /** Written to disk already (end-of-run review); reject reverts the hunk. */
  applied?: boolean;
  /** User acted on a hunk; untouched deferred changes stay in review. */
  touched?: boolean;
}
