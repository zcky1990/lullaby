/**
 * NEXT-4: route pemakaian token/biaya + compaction manual sebuah sesi chat.
 *
 * - `GET  /api/projects/:projectId/chat/sessions/:sessionId/usage`
 *   → total token + estimasi biaya sesi, keterisian context window model
 *   terpilih (`{ tokens, limit, percent }`), dan riwayat compaction.
 * - `POST /api/projects/:projectId/chat/sessions/:sessionId/compact`
 *   → tombol **Compact session**: turn lama diringkas menjadi ringkasan
 *   terstruktur. Pesan terakhir user + hasil tool sesudahnya tidak dibuang;
 *   baris asli di `chat_messages` juga tidak dihapus (tetap bisa di-expand).
 *
 * Modul mandiri (pola `routes/chat-sessions.ts`): mengembalikan `null` bila path
 * bukan milik modul ini, lalu dirangkai di `main.ts` sebelum router inti.
 */
import {
  type ChatCompactionRow,
  chatUsageTotals,
  getChatSession,
  insertChatCompaction,
  latestChatCompaction,
  listChatCompactions,
  listChatMessages,
  listChatUsage,
} from "../../db/db.ts";
import { lookupModelMeta } from "../../llm/model-meta.ts";
import {
  buildCompactionSummary,
  MIN_TURNS_TO_COMPACT,
  renderCompactionSummary,
  sliceAfterWatermark,
  splitTurnsForCompaction,
} from "../chat/compact.ts";
import { contextFillPercent, estimateTurnsTokens, isPriceKnown } from "../chat/usage.ts";
import { isAuthorized, json } from "../http.ts";

const ROUTE_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/sessions\/([^/]+)\/(usage|compact)$/;

export interface ChatUsageRoute {
  projectId: string;
  sessionId: string;
  action: "usage" | "compact";
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function matchChatUsageRoute(pathname: string): ChatUsageRoute | null {
  const match = ROUTE_PATTERN.exec(pathname);
  if (!match) return null;
  const action = match[3] === "compact" ? "compact" : "usage";
  return {
    projectId: safeDecode(match[1]),
    sessionId: safeDecode(match[2]),
    action,
  };
}

function serializeCompaction(row: ChatCompactionRow) {
  return {
    id: row.id,
    createdAt: row.created_at,
    trigger: row.trigger === "auto" ? "auto" : "manual",
    messagesCompacted: row.messages_compacted,
    tokensBefore: row.tokens_before,
    tokensAfter: row.tokens_after,
    summary: row.summary,
  };
}

/** Ringkasan pemakaian + keterisian context window sebuah sesi. */
export async function sessionUsagePayload(sessionId: string) {
  const [totals, lastRows, compactions] = await Promise.all([
    chatUsageTotals(sessionId),
    listChatUsage(sessionId, 1),
    listChatCompactions(sessionId),
  ]);
  const last = lastRows[0] ?? null;
  const model = last?.model ?? null;
  const meta = model ? await lookupModelMeta(model) : { contextLimit: null, cost: null };
  // Token konteks = prompt + completion panggilan terakhir (prompt sudah memuat
  // seluruh riwayat yang dikirim ke model).
  const tokens = last ? last.input_tokens + last.output_tokens : 0;
  return {
    sessionId,
    usage: {
      ...totals,
      priceKnown: isPriceKnown(totals),
    },
    context: {
      tokens,
      limit: meta.contextLimit,
      percent: contextFillPercent(tokens, meta.contextLimit),
      model,
    },
    compactions: compactions.map(serializeCompaction),
  };
}

async function usageResponse(sessionId: string): Promise<Response> {
  return json(await sessionUsagePayload(sessionId));
}

async function compactResponse(sessionId: string): Promise<Response> {
  const stored = await listChatMessages(sessionId);
  const previous = await latestChatCompaction(sessionId);
  const visible = sliceAfterWatermark(stored, previous?.compacted_until ?? null)
    .filter((message) => message.role === "user" || message.role === "assistant");

  const turns = visible.map((message) => ({
    role: message.role as "user" | "assistant",
    content: message.content,
  }));
  const { head } = splitTurnsForCompaction(turns);
  const headCount = head.filter((turn) => turn.role !== "system").length;
  if (headCount < MIN_TURNS_TO_COMPACT) {
    return json({
      ok: true,
      compacted: false,
      reason: "nothing_to_compact",
      message: "Belum ada turn lama yang bisa diringkas.",
      ...(await sessionUsagePayload(sessionId)),
    });
  }

  const summary = buildCompactionSummary(head);
  const text = renderCompactionSummary(summary);
  // Watermark = id pesan terakhir yang diringkas. Pesan user terakhir (dan
  // jawaban setelahnya) berada setelah titik ini sehingga tidak pernah hilang.
  const watermark = visible[headCount - 1]?.id ?? null;
  const tokensBefore = estimateTurnsTokens(turns);
  const tokensAfter = estimateTurnsTokens(
    turns.slice(headCount),
  );

  const row = await insertChatCompaction({
    sessionId,
    summary: text,
    summaryJson: JSON.stringify(summary),
    messagesCompacted: headCount,
    tokensBefore,
    tokensAfter,
    trigger: "manual",
    compactedUntil: watermark,
  });
  const payload = await sessionUsagePayload(sessionId);
  return json({ ok: true, compacted: true, compaction: serializeCompaction(row), ...payload });
}

export async function handleChatUsageRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const route = matchChatUsageRoute(url.pathname);
  if (!route) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const method = req.method.toUpperCase();
  try {
    const session = await getChatSession(route.sessionId);
    if (!session || session.project_id !== route.projectId) {
      return json({ error: "session_not_found" }, 404);
    }
    if (route.action === "usage") {
      if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
      return await usageResponse(session.id);
    }
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return await compactResponse(session.id);
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
