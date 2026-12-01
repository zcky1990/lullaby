import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard UX: proses berpikir di chat harus collapsible.
 *
 * Sebelumnya langkah `kind: "thinking"` tampil rata di kotak yang sama dengan
 * langkah tool/approval, sehingga teks delta model (yang terus bertambah)
 * mendorong langkah tool keluar dari layar. Sekarang:
 * - langkah dipisah (`splitSteps`) dan thinking dirender oleh
 *   `ChatThinkingPanel` (collapsible),
 * - panel terbuka selama berpikir dan menutup sendiri saat selesai
 *   (`defaultThinkingOpen`), dengan toggle manual terikat per run
 *   (`thinkingRunSignature`).
 */
const messageList = readFileSync(
  new URL("../components/chat/ChatMessageList.tsx", import.meta.url),
  "utf8",
);
const thinkingPanel = readFileSync(
  new URL("../components/chat/ChatThinkingPanel.tsx", import.meta.url),
  "utf8",
);

describe("proses berpikir chat collapsible", () => {
  it("ChatMessageList memisahkan thinking dari langkah aksi", () => {
    expect(messageList).toContain('from "@/components/chat/ChatThinkingPanel"');
    expect(messageList).toContain('from "@/lib/chat-thinking"');
    expect(messageList).toContain("splitSteps(steps)");
    expect(messageList).toContain("<ChatThinkingPanel steps={thinking}");
    expect(messageList).toContain("actions.map((step)");
  });

  it("panel thinking memakai pola disclosure yang aksesibel", () => {
    expect(thinkingPanel).toContain("export const ChatThinkingPanel = memo(");
    expect(thinkingPanel).toContain("aria-expanded={open}");
    expect(thinkingPanel).toContain("aria-controls={panelId}");
    expect(thinkingPanel).toContain("<button");
  });

  it("default buka/tutup mengikuti status run", () => {
    expect(thinkingPanel).toContain("defaultThinkingOpen(summary)");
    expect(thinkingPanel).toContain("thinkingRunSignature(steps)");
    expect(thinkingPanel).toContain("summarizeThinking(steps)");
    // Ringkasan saat tertutup + durasi.
    expect(thinkingPanel).toContain("formatDuration(summary.durationMs)");
    expect(thinkingPanel).toContain("chat.thinking.expand");
    expect(thinkingPanel).toContain("chat.thinking.collapse");
  });

  it("isi panel dibatasi tinggi dan bisa di-scroll sendiri", () => {
    expect(thinkingPanel).toContain("max-h-64");
    expect(thinkingPanel).toContain("overflow-y-auto");
    expect(thinkingPanel).toContain("[scrollbar-width:thin]");
    expect(thinkingPanel).toContain("data-state=");
  });

  it("panel tetap memo supaya stream token tidak me-render ulang seluruh panel", () => {
    expect(thinkingPanel).toContain("memo(function ChatThinkingPanel");
    expect(messageList).toContain("export const ChatStepsPanel = memo(");
  });
});
