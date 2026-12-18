/**
 * NEXT-4: pemakaian token, estimasi biaya, dan keterisian context window.
 *
 * Modul ini **murni** (tanpa DB/jaringan) supaya mudah dites:
 * - `normalizeUsage()` menormalkan objek `usage` dari provider OpenAI-compatible
 *   maupun Anthropic (`src/server/chat/llm.ts` yang memanggilnya).
 * - `computeCostUsd()` mengubah token → USD memakai harga katalog
 *   (`src/llm/model-meta.ts`). `null` berarti **harga tidak diketahui** — bukan 0.
 * - `shouldAutoCompact()` memutuskan auto-compaction dengan histeresis supaya
 *   terpicu **sekali per ambang** dan tidak loop.
 */

export type UsageDialect = "openai" | "anthropic";

export interface LlmUsage {
  /** Total token prompt (termasuk token cache, lihat catatan di `normalizeUsage`). */
  inputTokens: number;
  outputTokens: number;
  /** Token prompt yang dilayani dari cache (bila provider melaporkannya). */
  cachedTokens: number;
}

/** Harga model dalam USD per 1 juta token (bentuk `CatalogModelCost`). */
export interface ModelPrice {
  input: number;
  output: number;
}

/** Akumulasi pemakaian satu sesi (juga dipakai `ReportsDialog`). */
export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  /** Jumlah panggilan yang modelnya tidak punya metadata harga. */
  unknownPriceCalls: number;
}

export function emptyUsage(): LlmUsage {
  return { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
}

export function emptyUsageTotals(): UsageTotals {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    costUsd: 0,
    unknownPriceCalls: 0,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

/**
 * Normalkan objek `usage` mentah dari respons provider.
 *
 * OpenAI-compatible: `{ prompt_tokens, completion_tokens, prompt_tokens_details:
 * { cached_tokens } }` (sebagian gateway menaruh `cached_tokens` di akar).
 *
 * Anthropic: `{ input_tokens, output_tokens, cache_read_input_tokens,
 * cache_creation_input_tokens }`. Di Anthropic `input_tokens` **tidak**
 * mencakup token cache, jadi `inputTokens` di sini = jumlah ketiganya supaya
 * konteks & biaya tetap utuh; `cachedTokens` = `cache_read_input_tokens`.
 */
export function normalizeUsage(raw: unknown, dialect: UsageDialect): LlmUsage {
  const usage = asRecord(raw);
  if (dialect === "anthropic") {
    const base = asCount(usage.input_tokens) ?? 0;
    const cacheRead = asCount(usage.cache_read_input_tokens) ?? 0;
    const cacheWrite = asCount(usage.cache_creation_input_tokens) ?? 0;
    return {
      inputTokens: base + cacheRead + cacheWrite,
      outputTokens: asCount(usage.output_tokens) ?? 0,
      cachedTokens: cacheRead,
    };
  }
  const details = asRecord(usage.prompt_tokens_details);
  const cached = asCount(details.cached_tokens) ?? asCount(usage.cached_tokens) ?? 0;
  const input = asCount(usage.prompt_tokens) ?? asCount(usage.input_tokens) ?? 0;
  const output = asCount(usage.completion_tokens) ?? asCount(usage.output_tokens) ?? 0;
  return {
    inputTokens: input,
    outputTokens: output,
    cachedTokens: Math.min(cached, input),
  };
}

/**
 * Estimasi biaya satu panggilan (USD). `null` = harga model tidak diketahui —
 * pemanggil **wajib** membedakannya dari `0` (model gratis/berbayar).
 *
 * Katalog (OpenRouter/models.dev) hanya memuat harga input/output per 1M token,
 * jadi token cache dihitung dengan harga input (estimasi konservatif).
 */
export function computeCostUsd(
  usage: LlmUsage,
  price: ModelPrice | null | undefined,
): number | null {
  if (!price) return null;
  const input = Number.isFinite(price.input) ? price.input : 0;
  const output = Number.isFinite(price.output) ? price.output : 0;
  const usd = (usage.inputTokens / 1_000_000) * input + (usage.outputTokens / 1_000_000) * output;
  // 8 desimal cukup untuk biaya per panggilan (fraksi sen) dan stabil di SQLite REAL.
  return Math.round(usd * 1e8) / 1e8;
}

export function addUsageTotals(
  totals: UsageTotals,
  usage: LlmUsage,
  costUsd: number | null,
): UsageTotals {
  return {
    calls: totals.calls + 1,
    inputTokens: totals.inputTokens + usage.inputTokens,
    outputTokens: totals.outputTokens + usage.outputTokens,
    cachedTokens: totals.cachedTokens + usage.cachedTokens,
    costUsd: Math.round((totals.costUsd + (costUsd ?? 0)) * 1e8) / 1e8,
    unknownPriceCalls: totals.unknownPriceCalls + (costUsd === null ? 1 : 0),
  };
}

/** true = semua panggilan punya metadata harga (biaya tidak "tidak diketahui"). */
export function isPriceKnown(totals: UsageTotals): boolean {
  return totals.calls > 0 && totals.unknownPriceCalls === 0;
}

/** Persentase keterisian context window; `null` bila limit model tidak diketahui. */
export function contextFillPercent(
  usedTokens: number,
  contextLimit: number | null | undefined,
): number | null {
  if (!contextLimit || contextLimit <= 0) return null;
  if (!Number.isFinite(usedTokens) || usedTokens <= 0) return 0;
  return Math.min(999, Math.round((usedTokens / contextLimit) * 1000) / 10);
}

/** `54000` → `54k`, `128000` → `128k`, `1024` → `1.0k`, `999` → `999`. */
export function formatTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens < 1000) return String(Math.round(tokens));
  const k = tokens / 1000;
  return k >= 100 ? `${Math.round(k)}k` : `${Math.round(k * 10) / 10}k`;
}

/** `42% · 54k / 128k` (atau `54k` bila limit model tidak diketahui). */
export function formatContextIndicator(
  usedTokens: number,
  contextLimit: number | null | undefined,
): string {
  const percent = contextFillPercent(usedTokens, contextLimit);
  const used = formatTokenCount(usedTokens);
  if (percent === null || !contextLimit) return used;
  return `${percent}% · ${used} / ${formatTokenCount(contextLimit)}`;
}

/** `$0.0123`; `null` → teks "harga tidak diketahui" (bukan `$0`). */
export function formatUsd(costUsd: number | null | undefined): string {
  if (costUsd === null || costUsd === undefined || !Number.isFinite(costUsd)) {
    return "harga tidak diketahui";
  }
  if (costUsd > 0 && costUsd < 0.0001) return `$${costUsd.toFixed(6)}`;
  return `$${costUsd.toFixed(4)}`;
}

/** Estimasi kasar token dari teks (±4 karakter/token). */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

interface TokenLikeMessage {
  role: string;
  content: string;
  toolCalls?: Array<{ arguments?: string }>;
  attachments?: Array<{ data?: string }>;
}

/** Estimasi token satu batch turn (dipakai saat provider tidak melaporkan usage). */
export function estimateTurnsTokens(turns: TokenLikeMessage[]): number {
  let chars = 0;
  for (const turn of turns) {
    chars += 4; // overhead per pesan
    chars += turn.content?.length ?? 0;
    for (const call of turn.toolCalls ?? []) chars += call.arguments?.length ?? 0;
    for (const attachment of turn.attachments ?? []) chars += attachment.data?.length ?? 0;
  }
  return Math.ceil(chars / 4);
}

export const DEFAULT_AUTO_COMPACT_THRESHOLD = 0.8;
/**
 * Setelah compaction terpicu, ambang baru "diisi ulang" hanya bila pemakaian
 * turun di bawah `triggeredTokens × faktor` ini. Tanpa ini, compaction yang
 * tidak banyak mengurangi token akan memicu loop di setiap langkah.
 */
export const AUTO_COMPACT_REARM_FACTOR = 0.75;

export interface AutoCompactInput {
  usedTokens: number;
  contextLimit: number | null | undefined;
  /** Ambang (fraksi 0–1). Default 0.8 (80%). */
  thresholdRatio?: number;
  /** Token saat compaction terakhir dipicu (null = belum pernah). */
  lastTriggeredTokens?: number | null;
}

export interface AutoCompactDecision {
  trigger: boolean;
  percent: number | null;
  /** Nilai state berikutnya (disimpan di `Run.compactTriggeredTokens`). */
  nextTriggeredTokens: number | null;
}

/**
 * Keputusan auto-compaction dengan histeresis (terpicu **sekali per ambang**).
 *
 * - Tidak ada limit model → tidak pernah memicu (`percent: null`).
 * - `usedTokens >= ambang` dan belum pernah terpicu → `trigger: true`.
 * - Sudah terpicu dan pemakaian belum turun di bawah `×0.75` → tidak memicu
 *   lagi (mencegah loop saat compaction tidak mengurangi konteks).
 */
export function shouldAutoCompact(input: AutoCompactInput): AutoCompactDecision {
  const limit = input.contextLimit;
  const percent = contextFillPercent(input.usedTokens, limit);
  if (percent === null || !limit) {
    return {
      trigger: false,
      percent: null,
      nextTriggeredTokens: input.lastTriggeredTokens ?? null,
    };
  }
  const threshold = input.thresholdRatio ?? DEFAULT_AUTO_COMPACT_THRESHOLD;
  const thresholdPercent = threshold * 100;

  const last = input.lastTriggeredTokens ?? null;
  const rearmed = last !== null && input.usedTokens < last * AUTO_COMPACT_REARM_FACTOR;
  const triggeredTokens = rearmed ? null : last;

  if (triggeredTokens === null && percent >= thresholdPercent) {
    return { trigger: true, percent, nextTriggeredTokens: input.usedTokens };
  }
  return { trigger: false, percent, nextTriggeredTokens: triggeredTokens };
}

export function normalizeAutoCompactThreshold(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_AUTO_COMPACT_THRESHOLD;
  // 0.5–0.95: di bawah 50% compaction terlalu agresif, di atas 95% terlambat.
  return Math.min(0.95, Math.max(0.5, Math.round(n * 100) / 100));
}
