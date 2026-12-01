import { describe, expect, it } from "vitest";
import {
  defaultThinkingOpen,
  formatDuration,
  isThinkingStep,
  splitSteps,
  summarizeThinking,
  thinkingRunSignature,
} from "@/lib/chat-thinking";
import type { ChatStep } from "@/lib/api";

function step(partial: Partial<ChatStep> & { id: string }): ChatStep {
  return {
    id: partial.id,
    kind: partial.kind ?? "thinking",
    status: partial.status ?? "done",
    title: partial.title ?? "…",
    detail: partial.detail,
    toolName: partial.toolName,
    ts: partial.ts ?? 0,
  };
}

describe("chat-thinking: pemisahan langkah", () => {
  it("isThinkingStep hanya true untuk kind thinking", () => {
    expect(isThinkingStep(step({ id: "a" }))).toBe(true);
    expect(isThinkingStep(step({ id: "b", kind: "tool" }))).toBe(false);
    expect(isThinkingStep(step({ id: "c", kind: "permission" }))).toBe(false);
    expect(isThinkingStep(step({ id: "d", kind: "assistant" }))).toBe(false);
  });

  it("splitSteps mempertahankan urutan di dalam masing-masing grup", () => {
    const steps = [
      step({ id: "t1", ts: 1 }),
      step({ id: "tool1", kind: "tool", title: "Membaca file" }),
      step({ id: "t2", ts: 2 }),
      step({ id: "approval1", kind: "approval", title: "Diterapkan" }),
      step({ id: "t3", ts: 3 }),
    ];
    const groups = splitSteps(steps);
    expect(groups.thinking.map((item) => item.id)).toEqual(["t1", "t2", "t3"]);
    expect(groups.actions.map((item) => item.id)).toEqual(["tool1", "approval1"]);
  });

  it("splitSteps aman untuk daftar kosong", () => {
    expect(splitSteps([])).toEqual({ thinking: [], actions: [] });
  });
});

describe("chat-thinking: ringkasan", () => {
  it("menghitung langkah, durasi, dan judul terakhir", () => {
    const summary = summarizeThinking([
      step({ id: "a", ts: 1_000, title: "Menganalisis permintaan…" }),
      step({ id: "b", ts: 4_500, title: "Analisis selesai" }),
    ]);
    expect(summary.count).toBe(2);
    expect(summary.running).toBe(false);
    expect(summary.error).toBe(false);
    expect(summary.durationMs).toBe(3_500);
    expect(summary.lastTitle).toBe("Analisis selesai");
  });

  it("running true selama ada langkah berjalan", () => {
    const summary = summarizeThinking([
      step({ id: "a", status: "running", ts: 10 }),
      step({ id: "b", status: "done", ts: 20 }),
    ]);
    expect(summary.running).toBe(true);
    expect(summary.error).toBe(false);
  });

  it("error hanya dilaporkan saat tidak ada langkah berjalan", () => {
    expect(
      summarizeThinking([
        step({ id: "a", status: "error" }),
        step({ id: "b", status: "running" }),
      ]).error,
    ).toBe(false);
    expect(summarizeThinking([step({ id: "a", status: "error" })]).error).toBe(true);
  });

  it("daftar kosong menghasilkan ringkasan netral", () => {
    expect(summarizeThinking([])).toEqual({
      count: 0,
      running: false,
      error: false,
      durationMs: 0,
      lastTitle: undefined,
    });
  });

  it("abaikan ts yang tidak valid (durasi 0)", () => {
    const summary = summarizeThinking([
      step({ id: "a", ts: Number.NaN }),
      step({ id: "b", ts: Number.NaN }),
    ]);
    expect(summary.durationMs).toBe(0);
  });
});

describe("chat-thinking: default buka/tutup", () => {
  it("terbuka saat berpikir, tertutup setelah selesai", () => {
    expect(defaultThinkingOpen(summarizeThinking([step({ id: "a", status: "running" })]))).toBe(true);
    expect(defaultThinkingOpen(summarizeThinking([step({ id: "a", status: "done" })]))).toBe(false);
  });

  it("signature run stabil selama satu run dan berubah di run berikutnya", () => {
    const runA = [step({ id: "a", ts: 1_700 })];
    const runAGrown = [step({ id: "a", ts: 1_700 }), step({ id: "b", ts: 1_900 })];
    const runB = [step({ id: "c", ts: 9_000 })];
    expect(thinkingRunSignature(runA)).toBe(thinkingRunSignature(runAGrown));
    expect(thinkingRunSignature(runB)).not.toBe(thinkingRunSignature(runA));
    expect(thinkingRunSignature([])).toBe("0");
  });
});

describe("chat-thinking: formatDuration", () => {
  it("memformat skala detik dan menit", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(-5)).toBe("0s");
    expect(formatDuration(400)).toBe("<1s");
    expect(formatDuration(4_600)).toBe("5s");
    expect(formatDuration(59_400)).toBe("59s");
    expect(formatDuration(65_000)).toBe("1m 05s");
    expect(formatDuration(3_600_000)).toBe("60m 00s");
  });
});
