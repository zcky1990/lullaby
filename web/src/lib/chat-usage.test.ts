import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  contextPercent,
  formatContextIndicator,
  formatSessionCost,
  formatTokens,
  formatUsd,
  type UsageTotals,
} from "./chat-usage";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("NEXT-4: indikator context window", () => {
  it("formatTokens meringkas ribuan", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1024)).toBe("1k");
    expect(formatTokens(54_000)).toBe("54k");
    expect(formatTokens(128_000)).toBe("128k");
    expect(formatTokens(-5)).toBe("0");
  });

  it("contextPercent dihitung terhadap limit model terpilih", () => {
    expect(contextPercent(54_000, 128_000)).toBe(42.2);
    expect(contextPercent(0, 128_000)).toBe(0);
    // Tanpa limit model → tidak ada persentase (bukan 0% yang menyesatkan).
    expect(contextPercent(54_000, null)).toBeNull();
    expect(contextPercent(54_000, 0)).toBeNull();
  });

  it("formatContextIndicator menampilkan `42% · 54k / 128k`", () => {
    expect(formatContextIndicator(54_000, 128_000)).toBe("42.2% · 54k / 128k");
    expect(formatContextIndicator(54_000, null)).toBe("54k");
  });
});

describe("NEXT-4: estimasi biaya", () => {
  it("formatUsd tidak pernah mengklaim $0 untuk harga tidak diketahui", () => {
    expect(formatUsd(null)).toBe("harga tidak diketahui");
    expect(formatUsd(undefined)).toBe("harga tidak diketahui");
    expect(formatUsd(0.0123)).toBe("$0.0123");
    expect(formatUsd(0.00005)).toBe("$0.000050");
  });

  it("formatSessionCost menandai sesi dengan model tanpa harga", () => {
    const known: UsageTotals = {
      calls: 3,
      inputTokens: 1000,
      outputTokens: 200,
      cachedTokens: 0,
      costUsd: 0.5,
      unknownPriceCalls: 0,
    };
    expect(formatSessionCost(known)).toBe("$0.5000");
    expect(formatSessionCost({ ...known, unknownPriceCalls: 1, costUsd: 0 }))
      .toBe("harga tidak diketahui");
    expect(formatSessionCost({ ...known, unknownPriceCalls: 1 }))
      .toBe("$0.5000 + harga tidak diketahui");
    expect(formatSessionCost({ ...known, calls: 0 })).toBe("harga tidak diketahui");
  });
});

describe("NEXT-4: wiring UI", () => {
  it("ChatSidebar menampilkan indikator + tombol Compact session", () => {
    const sidebar = read("../components/ChatSidebar.tsx");
    expect(sidebar).toContain("ContextUsageBar");
    expect(sidebar).toContain("sessionId={sessionId}");
    const bar = read("../components/chat/ContextUsageBar.tsx");
    expect(bar).toContain('t("chat.context.compact")');
    expect(bar).toContain("formatContextIndicator");
  });

  it("ReportsDialog punya tab pemakaian token + biaya", () => {
    const dialog = read("../components/ReportsDialog.tsx");
    expect(dialog).toContain('labelKey: "reports.tab.usage"');
    expect(dialog).toContain("fetchUsageReport");
    expect(dialog).toContain("formatSessionCost");
  });
});
