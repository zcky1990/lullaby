import { deepEqual, equal, ok } from "node:assert/strict";
import {
  addUsageTotals,
  AUTO_COMPACT_REARM_FACTOR,
  computeCostUsd,
  contextFillPercent,
  emptyUsageTotals,
  formatContextIndicator,
  formatTokenCount,
  formatUsd,
  isPriceKnown,
  type LlmUsage,
  normalizeAutoCompactThreshold,
  normalizeUsage,
  shouldAutoCompact,
} from "../src/server/chat/usage.ts";
import {
  buildCompactionSummary,
  compactTurns,
  MIN_TURNS_TO_COMPACT,
  renderCompactionSummary,
  sliceAfterWatermark,
  splitTurnsForCompaction,
  SUMMARIZED_TURN_MARKER,
} from "../src/server/chat/compact.ts";
import { bareModelId, findCatalogModel } from "../src/llm/model-meta.ts";
import type { ChatTurn } from "../src/server/chat/types.ts";

/**
 * NEXT-4: guard pemakaian token, estimasi biaya, indikator context window, dan
 * auto-compaction sesi panjang.
 *
 * Test ini murni (tanpa jaringan) kecuali bagian round-trip SQLite di bawah yang
 * memakai `RND_APP_DATA_DIR` sementara.
 */

Deno.test("usage: normalizeUsage membaca OpenAI-compatible (termasuk cached tokens)", () => {
  const usage = normalizeUsage({
    prompt_tokens: 1000,
    completion_tokens: 250,
    prompt_tokens_details: { cached_tokens: 400 },
  }, "openai");
  deepEqual(usage, { inputTokens: 1000, outputTokens: 250, cachedTokens: 400 });
});

Deno.test("usage: normalizeUsage membaca Anthropic (cache read + write)", () => {
  const usage = normalizeUsage({
    input_tokens: 100,
    output_tokens: 60,
    cache_read_input_tokens: 900,
    cache_creation_input_tokens: 50,
  }, "anthropic");
  // Anthropic tidak memasukkan token cache ke `input_tokens`.
  deepEqual(usage, { inputTokens: 1050, outputTokens: 60, cachedTokens: 900 });
});

Deno.test("usage: normalizeUsage defensif terhadap payload kosong/aneh", () => {
  deeperEqual(normalizeUsage(null, "openai"), { inputTokens: 0, outputTokens: 0, cachedTokens: 0 });
  deeperEqual(normalizeUsage({ prompt_tokens: -5 }, "openai"), {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
  });
  // cached > prompt tidak mungkin: dipangkas ke prompt_tokens.
  deepEqual(
    normalizeUsage({ prompt_tokens: 10, cached_tokens: 99 }, "openai").cachedTokens,
    10,
  );
});

function deeperEqual(actual: unknown, expected: unknown) {
  deepEqual(actual, expected);
}

Deno.test("usage: computeCostUsd memakai harga per 1 juta token", () => {
  const usage: LlmUsage = { inputTokens: 1_000_000, outputTokens: 500_000, cachedTokens: 0 };
  // $3/1M input + $15/1M output
  equal(computeCostUsd(usage, { input: 3, output: 15 }), 10.5);
  // 54k input + 2k output pada model $3/$15 → 0.162 + 0.03
  equal(
    computeCostUsd({ inputTokens: 54_000, outputTokens: 2_000, cachedTokens: 0 }, {
      input: 3,
      output: 15,
    }),
    0.192,
  );
});

Deno.test("usage: model tanpa metadata harga → null (bukan 0)", () => {
  const usage: LlmUsage = { inputTokens: 1234, outputTokens: 100, cachedTokens: 0 };
  equal(computeCostUsd(usage, null), null);
  equal(computeCostUsd(usage, undefined), null);

  let totals = emptyUsageTotals();
  totals = addUsageTotals(totals, usage, computeCostUsd(usage, null));
  totals = addUsageTotals(totals, usage, computeCostUsd(usage, { input: 3, output: 15 }));
  equal(totals.unknownPriceCalls, 1);
  equal(totals.calls, 2);
  // Biaya hanya dari panggilan yang harganya diketahui.
  equal(totals.costUsd, computeCostUsd(usage, { input: 3, output: 15 })!);
  equal(isPriceKnown(totals), false);
  equal(formatUsd(null), "harga tidak diketahui");
  equal(formatUsd(0.0123), "$0.0123");
});

Deno.test("usage: indikator context window akurat terhadap limit model", () => {
  equal(contextFillPercent(54_000, 128_000), 42.2);
  equal(contextFillPercent(0, 128_000), 0);
  equal(contextFillPercent(1000, null), null);
  equal(contextFillPercent(1000, 0), null);
  equal(formatContextIndicator(54_000, 128_000), "42.2% · 54k / 128k");
  equal(formatContextIndicator(54_000, null), "54k");
  equal(formatTokenCount(999), "999");
  equal(formatTokenCount(1024), "1k");
  equal(formatTokenCount(200_000), "200k");
});

Deno.test("usage: auto-compact terpicu sekali per ambang (tidak loop)", () => {
  const limit = 128_000;

  // 70% → belum melewati ambang 80%.
  const below = shouldAutoCompact({ usedTokens: 89_000, contextLimit: limit });
  equal(below.trigger, false);
  equal(below.percent, 69.5);
  equal(below.nextTriggeredTokens, null);

  // 85% → terpicu, ambang diingat.
  const first = shouldAutoCompact({ usedTokens: 109_000, contextLimit: limit });
  equal(first.trigger, true);
  equal(first.nextTriggeredTokens, 109_000);

  // Panggilan berikutnya masih di atas ambang → TIDAK terpicu lagi (anti-loop).
  const second = shouldAutoCompact({
    usedTokens: 110_000,
    contextLimit: limit,
    lastTriggeredTokens: first.nextTriggeredTokens,
  });
  equal(second.trigger, false);
  equal(second.nextTriggeredTokens, 109_000);

  // Compaction tidak banyak mengurangi konteks → tetap tidak terpicu.
  const barelyShrunk = shouldAutoCompact({
    usedTokens: 100_000,
    contextLimit: limit,
    lastTriggeredTokens: first.nextTriggeredTokens,
  });
  equal(barelyShrunk.trigger, false);

  // Compaction benar-benar menyusutkan konteks (< 75% dari token pemicu) → re-arm.
  const rearmed = shouldAutoCompact({
    usedTokens: 40_000,
    contextLimit: limit,
    lastTriggeredTokens: first.nextTriggeredTokens,
  });
  equal(rearmed.trigger, false);
  equal(rearmed.nextTriggeredTokens, null);
  ok(40_000 < 109_000 * AUTO_COMPACT_REARM_FACTOR);

  // Naik lagi melewati ambang → boleh terpicu sekali lagi.
  const third = shouldAutoCompact({
    usedTokens: 105_000,
    contextLimit: limit,
    lastTriggeredTokens: rearmed.nextTriggeredTokens,
  });
  equal(third.trigger, true);
});

Deno.test("usage: tanpa limit model, auto-compact tidak pernah memicu", () => {
  const decision = shouldAutoCompact({ usedTokens: 10_000_000, contextLimit: null });
  equal(decision.trigger, false);
  equal(decision.percent, null);
  equal(normalizeAutoCompactThreshold(0.99), 0.95);
  equal(normalizeAutoCompactThreshold(0.1), 0.5);
  equal(normalizeAutoCompactThreshold("bukan angka"), 0.8);
});

Deno.test("compact: pisahkan turn lama tanpa membuang pesan terakhir user", () => {
  const bigLog = "log hasil tool yang panjang sekali ".repeat(60);
  const turns: ChatTurn[] = [
    { role: "system", content: "SYSTEM" },
    { role: "user", content: "kerjakan tiket A" },
    {
      role: "assistant",
      content: `siap\n${bigLog}`,
      toolCalls: [{ id: "1", name: "write_file", arguments: '{"path":"src/a.ts"}' }],
    },
    { role: "tool", toolCallId: "1", content: `ditulis: src/a.ts\n${bigLog}` },
    { role: "assistant", content: `selesai\n${bigLog}` },
    { role: "user", content: "lanjut tiket B" },
    {
      role: "assistant",
      content: "cek dulu",
      toolCalls: [{ id: "2", name: "read_file", arguments: '{"path":"src/b.ts"}' }],
    },
    { role: "tool", toolCallId: "2", content: "isi src/b.ts" },
  ];
  const { head, keep } = splitTurnsForCompaction(turns);
  // `head` = semua turn sebelum pesan user terakhir.
  equal(head.length, 4);
  ok(head.every((turn) => turn.content !== "lanjut tiket B"));
  // Pesan user terakhir + hasil tool sesudahnya masuk `keep`.
  equal(keep[0].content, "lanjut tiket B");
  ok(keep.some((turn) => turn.role === "tool" && turn.content === "isi src/b.ts"));

  const result = compactTurns(turns);
  equal(result.changed, true);
  equal(result.messagesCompacted, 4);
  ok(result.tokensAfter < result.tokensBefore);
  // System prompt tetap ada + ringkasan disisipkan sebelum `keep`.
  equal(result.turns[0].content, "SYSTEM");
  ok(
    result.turns.some((turn) =>
      turn.role === "system" && turn.content.startsWith(SUMMARIZED_TURN_MARKER)
    ),
  );
  const lastUser = result.turns.findIndex((turn) => turn.content === "lanjut tiket B");
  ok(lastUser > 0);
  // Hasil tool yang relevan (setelah user terakhir) tidak hilang.
  ok(result.turns.some((turn) => turn.role === "tool" && turn.content === "isi src/b.ts"));
  // Pesan user terakhir tidak ikut diringkas.
  ok(!result.summary.userRequests.includes("lanjut tiket B"));
  ok(result.summary.userRequests.includes("kerjakan tiket A"));
  ok(result.summary.filesTouched.includes("src/a.ts"));
});

Deno.test("compact: ringkasan terstruktur punya bagian yang bisa dibaca", () => {
  const summary = buildCompactionSummary([
    { role: "user", content: "tolong perbaiki bug login" },
    {
      role: "assistant",
      content: "saya cek dulu",
      toolCalls: [{ id: "1", name: "edit_file", arguments: '{"path":"src/login.ts"}' }],
    },
    { role: "tool", toolCallId: "1", content: "Error: file tidak ditemukan" },
  ]);
  const text = renderCompactionSummary(summary);
  ok(text.startsWith(SUMMARIZED_TURN_MARKER));
  ok(text.includes("### Permintaan pengguna"));
  ok(text.includes("### Yang dikerjakan"));
  ok(text.includes("### File tersentuh"));
  ok(text.includes("### Hasil tool penting"));
  ok(text.includes("src/login.ts"));
  ok(text.includes("Error: file tidak ditemukan"));
});

Deno.test("compact: tidak ada yang bisa diringkas → changed false", () => {
  const single: ChatTurn[] = [
    { role: "system", content: "SYSTEM" },
    { role: "user", content: "halo" },
  ];
  const result = compactTurns(single);
  equal(result.changed, false);
  equal(result.messagesCompacted, 0);
  ok(result.messagesCompacted < MIN_TURNS_TO_COMPACT);
  // Tanpa pesan user sama sekali juga tidak memicu compaction.
  equal(compactTurns([{ role: "system", content: "S" }]).changed, false);
});

Deno.test("compact: sliceAfterWatermark memangkas pesan yang sudah diringkas", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  deepEqual(sliceAfterWatermark(rows, null).map((row) => row.id), ["a", "b", "c"]);
  deepEqual(sliceAfterWatermark(rows, "b").map((row) => row.id), ["c"]);
  // Watermark tidak dikenal → jangan buang apa pun (aman).
  deepEqual(sliceAfterWatermark(rows, "zzz").map((row) => row.id), ["a", "b", "c"]);
});

Deno.test("model-meta: cari model di katalog (prefix vendor & pemisah berbeda)", () => {
  const snapshot = {
    models: {
      anthropic: [
        {
          id: "anthropic/claude-sonnet-4.5",
          name: "Sonnet",
          contextLimit: 200_000,
          outputLimit: 64_000,
          toolCall: true,
          reasoning: true,
          cost: { input: 3, output: 15 },
        },
      ],
      openai: [
        {
          id: "claude-sonnet-4-5",
          name: "Sonnet (models.dev)",
          contextLimit: 200_000,
          outputLimit: 64_000,
          toolCall: true,
          reasoning: true,
          cost: { input: 3, output: 15 },
        },
      ],
    },
  };
  equal(
    findCatalogModel(snapshot, "anthropic/claude-sonnet-4.5")?.id,
    "anthropic/claude-sonnet-4.5",
  );
  equal(findCatalogModel(snapshot, "claude-sonnet-4-5")?.contextLimit, 200_000);
  equal(bareModelId("anthropic/claude-sonnet-4.5"), "claude-sonnet-4.5");
  equal(findCatalogModel(snapshot, "model-yang-tidak-ada"), null);
  equal(findCatalogModel(snapshot, ""), null);
});

/* -------------------------------------------------------------------------- *
 * Round-trip SQLite: usage + compaction harus terlihat di DB.
 * -------------------------------------------------------------------------- */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);
const db = await import("../src/db/db.ts");
db.closeDb();

Deno.test("db: round-trip chat_usage (token, cached, biaya, harga tidak diketahui)", async () => {
  const project = await db.createProject({ id: crypto.randomUUID(), name: "Usage Project" });
  const session = await db.createChatSession(project.id, "Sesi panjang");

  await db.appendChatUsage({
    sessionId: session.id,
    projectId: project.id,
    providerId: "p1",
    model: "anthropic/claude-sonnet-4.5",
    inputTokens: 54_000,
    outputTokens: 2_000,
    cachedTokens: 12_000,
    costUsd: 0.192,
  });
  await db.appendChatUsage({
    sessionId: session.id,
    projectId: project.id,
    providerId: "p1",
    model: "model-tanpa-harga",
    inputTokens: 1_000,
    outputTokens: 500,
    cachedTokens: 0,
    costUsd: null,
  });

  const rows = await db.listChatUsage(session.id);
  equal(rows.length, 2);
  const known = rows.find((row) => row.model === "anthropic/claude-sonnet-4.5")!;
  equal(known.input_tokens, 54_000);
  equal(known.output_tokens, 2_000);
  equal(known.cached_tokens, 12_000);
  equal(known.cost_usd, 0.192);
  // Model tanpa metadata harga → NULL di SQLite, bukan 0.
  const unknown = rows.find((row) => row.model === "model-tanpa-harga")!;
  equal(unknown.cost_usd, null);

  const totals = await db.chatUsageTotals(session.id);
  equal(totals.calls, 2);
  equal(totals.inputTokens, 55_000);
  equal(totals.outputTokens, 2_500);
  equal(totals.cachedTokens, 12_000);
  equal(totals.costUsd, 0.192);
  equal(totals.unknownPriceCalls, 1);

  const summary = await db.listChatUsageSummary(10);
  const row = summary.find((item) => item.sessionId === session.id)!;
  equal(row.sessionTitle, "Sesi panjang");
  equal(row.projectName, "Usage Project");
  equal(row.calls, 2);
  equal(row.unknownPriceCalls, 1);

  // Hapus sesi ikut membersihkan usage-nya.
  await db.deleteChatSession(session.id);
  equal((await db.listChatUsage(session.id)).length, 0);
});

Deno.test("db: round-trip chat_compactions (ringkasan + watermark)", async () => {
  const project = await db.createProject({ id: crypto.randomUUID(), name: "Compact Project" });
  const session = await db.createChatSession(project.id, "Sesi compact");

  const first = await db.insertChatCompaction({
    sessionId: session.id,
    summary: `${SUMMARIZED_TURN_MARKER}\n\n- satu`,
    summaryJson: JSON.stringify({ turnsSummarized: 4 }),
    messagesCompacted: 4,
    tokensBefore: 90_000,
    tokensAfter: 12_000,
    trigger: "auto",
    compactedUntil: "msg-3",
  });
  await db.insertChatCompaction({
    sessionId: session.id,
    summary: `${SUMMARIZED_TURN_MARKER}\n\n- dua`,
    messagesCompacted: 6,
    tokensBefore: 60_000,
    tokensAfter: 9_000,
    trigger: "manual",
    compactedUntil: "msg-7",
  });

  const all = await db.listChatCompactions(session.id);
  equal(all.length, 2);
  equal(all[0].tokens_before, 90_000);
  equal(all[0].trigger, "auto");
  equal(all[0].summary, first.summary);

  const latest = await db.latestChatCompaction(session.id);
  equal(latest?.trigger, "manual");
  equal(latest?.compacted_until, "msg-7");
  equal(latest?.messages_compacted, 6);

  // Sesi tanpa compaction → null (bukan error).
  const other = await db.createChatSession(project.id, "Kosong");
  equal(await db.latestChatCompaction(other.id), null);
});
