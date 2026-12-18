/**
 * NEXT-4: compaction sesi panjang.
 *
 * Compaction **tidak** menghapus riwayat: baris asli tetap di `chat_messages`
 * (bisa di-expand di UI), yang berubah hanya *konteks* yang dikirim ke model —
 * turn lama diganti satu ringkasan terstruktur (`SUMMARIZED_TURN_MARKER`).
 *
 * Aturan penting (acceptance criteria):
 * - pesan **terakhir user** tidak pernah ikut diringkas,
 * - hasil tool setelah pesan terakhir itu tetap utuh (karena ikut di `keep`),
 * - compaction tidak loop: `usage.ts` (`shouldAutoCompact`) yang menjaga ambang.
 *
 * Semua fungsi di modul ini murni (tanpa DB/jaringan) supaya mudah dites.
 */
import type { ChatTurn } from "./types.ts";
import { estimateTurnsTokens } from "./usage.ts";

export const SUMMARIZED_TURN_MARKER = "## Ringkasan percakapan sebelumnya (compacted)";

/** Minimal jumlah turn non-system sebelum compaction dianggap berguna. */
export const MIN_TURNS_TO_COMPACT = 2;

const MAX_ITEMS = 12;
const MAX_LINE_CHARS = 220;

export interface StructuredSummary {
  turnsSummarized: number;
  userRequests: string[];
  actions: string[];
  filesTouched: string[];
  toolResults: string[];
  previousSummary: string | null;
}

export interface CompactionSplit {
  /** Turn lama yang akan diringkas (tanpa system prompt). */
  head: ChatTurn[];
  /** Turn yang dipertahankan apa adanya (mulai pesan terakhir user). */
  keep: ChatTurn[];
}

function clip(text: string, max = MAX_LINE_CHARS): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function pushUnique(list: string[], value: string): void {
  const item = clip(value);
  if (!item || list.includes(item)) return;
  list.push(item);
}

/**
 * Pisahkan turn menjadi bagian yang diringkas (`head`) dan yang dipertahankan
 * (`keep`). `keep` selalu dimulai dari turn `user` **terakhir** sehingga pesan
 * terakhir user + seluruh hasil tool sesudahnya tidak hilang.
 */
export function splitTurnsForCompaction(turns: ChatTurn[]): CompactionSplit {
  let lastUser = -1;
  for (let index = turns.length - 1; index >= 0; index--) {
    if (turns[index].role === "user") {
      lastUser = index;
      break;
    }
  }
  if (lastUser <= 0) return { head: [], keep: [...turns] };

  const head: ChatTurn[] = [];
  for (let index = 0; index < lastUser; index++) {
    const turn = turns[index];
    if (turn.role === "system") continue;
    head.push(turn);
  }
  return { head, keep: turns.slice(lastUser) };
}

const WRITE_TOOL_NAMES = new Set(["write_file", "edit_file", "delete_file"]);

function pathFromArguments(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { path?: unknown; file?: unknown };
    const value = parsed.path ?? parsed.file;
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

/** Ringkasan terstruktur dari turn lama (deterministik, tanpa memanggil model). */
export function buildCompactionSummary(head: ChatTurn[]): StructuredSummary {
  const summary: StructuredSummary = {
    turnsSummarized: 0,
    userRequests: [],
    actions: [],
    filesTouched: [],
    toolResults: [],
    previousSummary: null,
  };

  for (const turn of head) {
    summary.turnsSummarized += 1;
    if (turn.role === "system") {
      // Ringkasan compaction sebelumnya dibawa terus supaya konteks lama tidak hilang.
      if (turn.content.startsWith(SUMMARIZED_TURN_MARKER)) {
        summary.previousSummary = turn.content.slice(0, 4000);
      }
      continue;
    }
    if (turn.role === "user") {
      if (turn.content.trim() && summary.userRequests.length < MAX_ITEMS) {
        pushUnique(summary.userRequests, turn.content);
      }
      continue;
    }
    if (turn.role === "assistant") {
      if (turn.content.trim() && summary.actions.length < MAX_ITEMS) {
        pushUnique(summary.actions, turn.content);
      }
      for (const call of turn.toolCalls ?? []) {
        const path = pathFromArguments(call.arguments);
        if (WRITE_TOOL_NAMES.has(call.name) && path && summary.filesTouched.length < MAX_ITEMS) {
          pushUnique(summary.filesTouched, path);
        }
        if (summary.actions.length < MAX_ITEMS) {
          pushUnique(summary.actions, `${call.name}${path ? ` → ${path}` : ""}`);
        }
      }
      continue;
    }
    if (turn.role === "tool" && summary.toolResults.length < MAX_ITEMS) {
      pushUnique(summary.toolResults, turn.content);
    }
  }

  return summary;
}

/** Render ringkasan terstruktur menjadi satu blok markdown. */
export function renderCompactionSummary(summary: StructuredSummary): string {
  const lines: string[] = [
    SUMMARIZED_TURN_MARKER,
    "",
    `_${summary.turnsSummarized} turn lama diringkas otomatis. Riwayat lengkap tetap tersimpan._`,
  ];
  if (summary.userRequests.length) {
    lines.push("", "### Permintaan pengguna", ...summary.userRequests.map((item) => `- ${item}`));
  }
  if (summary.actions.length) {
    lines.push("", "### Yang dikerjakan", ...summary.actions.map((item) => `- ${item}`));
  }
  if (summary.filesTouched.length) {
    lines.push("", "### File tersentuh", ...summary.filesTouched.map((item) => `- \`${item}\``));
  }
  if (summary.toolResults.length) {
    lines.push(
      "",
      "### Hasil tool penting",
      ...summary.toolResults.map((item) => `- ${item}`),
    );
  }
  if (summary.previousSummary) {
    lines.push("", "### Ringkasan sebelumnya", summary.previousSummary);
  }
  return lines.join("\n");
}

export interface CompactionResult {
  changed: boolean;
  turns: ChatTurn[];
  summary: StructuredSummary;
  text: string;
  tokensBefore: number;
  tokensAfter: number;
  messagesCompacted: number;
}

/**
 * Ringkas turn lama dan kembalikan `turns` baru:
 * `[system prompt…, ringkasan, ...keep]`.
 *
 * `changed: false` bila belum ada yang bisa diringkas (mis. hanya 1 turn lama
 * atau belum ada pesan user) — pemanggil tidak boleh menyimpan compaction kosong.
 */
export function compactTurns(turns: ChatTurn[]): CompactionResult {
  const tokensBefore = estimateTurnsTokens(turns);
  const { head, keep } = splitTurnsForCompaction(turns);
  const summarizedTurns = head.filter((turn) => turn.role !== "system").length;
  if (summarizedTurns < MIN_TURNS_TO_COMPACT) {
    return {
      changed: false,
      turns,
      summary: buildCompactionSummary([]),
      text: "",
      tokensBefore,
      tokensAfter: tokensBefore,
      messagesCompacted: 0,
    };
  }

  const summary = buildCompactionSummary(head);
  const text = renderCompactionSummary(summary);
  const systems = turns.filter((turn) => turn.role === "system");
  const next: ChatTurn[] = [
    ...systems,
    { role: "system", content: text },
    ...keep,
  ];
  const tokensAfter = estimateTurnsTokens(next);
  // Pengaman: bila ringkasan justru lebih besar dari turn yang diringkas (head
  // sangat pendek), compaction dibatalkan supaya konteks tidak membengkak.
  if (tokensAfter >= tokensBefore) {
    return {
      changed: false,
      turns,
      summary,
      text,
      tokensBefore,
      tokensAfter: tokensBefore,
      messagesCompacted: 0,
    };
  }
  return {
    changed: true,
    turns: next,
    summary,
    text,
    tokensBefore,
    tokensAfter,
    messagesCompacted: summarizedTurns,
  };
}

/**
 * Buang pesan sampai watermark (inklusif). Watermark = `id` pesan terakhir yang
 * sudah diringkas (deterministik, tidak bergantung presisi `created_at`).
 */
export function sliceAfterWatermark<T extends { id: string }>(
  stored: T[],
  watermark: string | null,
): T[] {
  if (!watermark) return stored;
  const index = stored.findIndex((message) => message.id === watermark);
  return index >= 0 ? stored.slice(index + 1) : stored;
}

/**
 * Terapkan ringkasan yang **sudah tersimpan** (mis. dari compaction manual di
 * `chat_compactions`) ke transcript sesi: buang pesan sebelum watermark lalu
 * sisipkan ringkasan sebagai turn system.
 */
export function applyStoredCompaction(
  turns: ChatTurn[],
  summaryText: string,
): ChatTurn[] {
  const systems = turns.filter((turn) => turn.role === "system");
  const rest = turns.filter((turn) => turn.role !== "system");
  if (!summaryText.trim()) return turns;
  return [...systems, { role: "system", content: summaryText }, ...rest];
}
