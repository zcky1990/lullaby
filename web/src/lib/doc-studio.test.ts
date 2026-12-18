import { describe, expect, it } from "vitest";
import {
  appendTurn,
  canFinalize,
  compactText,
  docStudioErrorKey,
  supportsRepoContext,
  transcriptLength,
} from "@/lib/doc-studio";
import { deltaFromSse, errorFromSse, readDocStudioSse } from "@/lib/doc-studio-stream";

describe("doc-studio helper", () => {
  it("appendTurn menambah giliran tanpa duplikat berurutan", () => {
    const start = appendTurn([], { role: "assistant", content: "Siapa penggunanya?" });
    expect(start).toHaveLength(1);
    const again = appendTurn(start, { role: "assistant", content: "Siapa penggunanya?" });
    expect(again).toHaveLength(1);
    const withUser = appendTurn(again, { role: "user", content: "PM" });
    expect(withUser).toHaveLength(2);
  });

  it("canFinalize: butuh minimal satu jawaban user atau status ready", () => {
    expect(canFinalize({ status: "interviewing", transcript: [] })).toBe(false);
    expect(
      canFinalize({
        status: "interviewing",
        transcript: [{ role: "assistant", content: "Halo" }],
      }),
    ).toBe(false);
    expect(
      canFinalize({
        status: "interviewing",
        transcript: [{ role: "assistant", content: "Halo" }, { role: "user", content: "Hai" }],
      }),
    ).toBe(true);
    expect(canFinalize({ status: "ready", transcript: [] })).toBe(true);
  });

  it("canFinalize: draft tersimpan atau proses berjalan tidak boleh finalize", () => {
    const transcript = [{ role: "user" as const, content: "Hai" }];
    expect(canFinalize({ status: "saved", transcript })).toBe(false);
    expect(canFinalize({ status: "ready", transcript, busy: true })).toBe(false);
  });

  it("compactText merapikan baris kosong berlebih", () => {
    expect(compactText("  a\n\n\n\nb  ")).toBe("a\n\nb");
  });

  it("transcriptLength menghitung jawaban user", () => {
    expect(
      transcriptLength([
        { role: "assistant", content: "q1" },
        { role: "user", content: "a1" },
        { role: "user", content: "a2" },
      ]),
    ).toBe(2);
  });

  it("docStudioErrorKey memetakan kode API ke pesan yang bisa ditindaklanjuti", () => {
    expect(docStudioErrorKey("llm_not_configured")).toBe("docStudio.error.llmNotConfigured");
    expect(docStudioErrorKey("document_workspace_missing")).toBe(
      "docStudio.error.workspaceMissing",
    );
    expect(docStudioErrorKey("  draft_not_found  ")).toBe("docStudio.error.draftNotFound");
    expect(docStudioErrorKey("draft_already_saved")).toBe("docStudio.error.draftAlreadySaved");
    // Kode tak dikenal dibiarkan tampil apa adanya supaya bug baru tidak tersembunyi.
    expect(docStudioErrorKey("method_not_allowed")).toBeNull();
    expect(docStudioErrorKey("   ")).toBeNull();
  });

  it("supportsRepoContext hanya untuk tipe dokumen teknis", () => {
    expect(supportsRepoContext("rfc")).toBe(true);
    expect(supportsRepoContext("Tech-Spec")).toBe(true);
    expect(supportsRepoContext("adr")).toBe(true);
    expect(supportsRepoContext("rca")).toBe(true);
    expect(supportsRepoContext("runbook")).toBe(true);
    expect(supportsRepoContext("prd")).toBe(false);
    expect(supportsRepoContext("brd")).toBe(false);
    expect(supportsRepoContext(null)).toBe(false);
    expect(supportsRepoContext("")).toBe(false);
  });
});

describe("doc-studio stream SSE", () => {
  it("mengumpulkan event delta yang terpotong antar chunk", () => {
    const first = readDocStudioSse('event: delta\ndata: {"delta":"Ha"}\n\nevent: delta\ndata: {"del');
    expect(first.messages).toHaveLength(1);
    expect(deltaFromSse(first.messages[0])).toBe("Ha");

    const second = readDocStudioSse(`${first.rest}ta":"lo"}\n\n`);
    expect(second.messages).toHaveLength(1);
    expect(deltaFromSse(second.messages[0])).toBe("lo");
    expect(second.rest).toBe("");
  });

  it("event done & error tidak dianggap delta", () => {
    const { messages } = readDocStudioSse(
      'event: done\ndata: {"reply":"ok","ready":true}\n\nevent: error\ndata: {"error":"boom"}\n\n',
    );
    expect(messages).toHaveLength(2);
    expect(deltaFromSse(messages[0])).toBeNull();
    expect(deltaFromSse(messages[1])).toBeNull();
    expect(errorFromSse(messages[0])).toBeNull();
    expect(errorFromSse(messages[1])).toBe("boom");
  });

  it("CRLF dinormalkan dan blok tanpa data diabaikan", () => {
    const { messages } = readDocStudioSse('event: delta\r\ndata: {"delta":"x"}\r\n\r\n: ping\n\n');
    expect(messages).toHaveLength(1);
    expect(deltaFromSse(messages[0])).toBe("x");
  });
});
