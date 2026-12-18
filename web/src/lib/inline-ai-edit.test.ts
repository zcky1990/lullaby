import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import {
  buildProblemFixInstruction,
  buildProblemsFixPrompt,
  consumeInlineQuickFix,
  decideInlineEditApply,
  inlineEditDiffLines,
  inlineEditSummary,
  requestInlineQuickFix,
  subscribeInlineQuickFix,
} from "@/lib/inline-ai-edit";
import type { Problem } from "@/lib/problems";

/**
 * Guard NEXT-5 (LOCAL-C20B45) — Inline AI edit (`Cmd/Ctrl+K`) + Quick Fix panel
 * Problems.
 *
 * Yang dijaga:
 * 1. **Helper murni** — diff sementara dari hunk Review, keputusan menerapkan
 *    hasil ke buffer, dan prompt Quick Fix yang membawa path/baris/pesan.
 * 2. **Alur Review tidak dilewati** — Accept/Reject memakai `api.chatChangeAll`
 *    (API Review), dan `MonacoViewer` tidak pernah memanggil `api.writeFile`.
 * 3. **Shortcut + widget** — `Cmd/Ctrl+K` mendaftarkan aksi editor, widget punya
 *    mode input/diff dengan tombol Accept / Reject / Follow-up.
 * 4. **Quick Fix** — panel Problems meminta widget inline per item dan Build
 *    chat per file.
 */
const monacoViewer = readFileSync(
  new URL("../components/MonacoViewer.tsx", import.meta.url),
  "utf8",
);
const widget = readFileSync(
  new URL("../components/InlineAiEditWidget.tsx", import.meta.url),
  "utf8",
);
const problemsTab = readFileSync(
  new URL("../components/problems/ProblemsTab.tsx", import.meta.url),
  "utf8",
);
const apiClient = readFileSync(new URL("./inline-edit-api.ts", import.meta.url), "utf8");
const mainTs = readFileSync(new URL("../../../main.ts", import.meta.url), "utf8");

const PROBLEM: Problem = {
  path: "src/app.ts",
  severity: "error",
  line: 12,
  column: 5,
  message: "'foo' is declared but never used",
  source: "ts",
};

describe("NEXT-5: diff sementara dari hunk Review", () => {
  it("meratakan hunk jadi baris diff dan memisahkan hunk dengan penanda", () => {
    const lines = inlineEditDiffLines([
      {
        oldStart: 1,
        oldLines: 2,
        newStart: 1,
        newLines: 2,
        decision: "pending",
        lines: [
          { type: " ", text: "a", oldLine: 1, newLine: 1 },
          { type: "-", text: "b", oldLine: 2, newLine: null },
          { type: "+", text: "B", oldLine: null, newLine: 2 },
        ],
      },
      {
        oldStart: 9,
        oldLines: 1,
        newStart: 9,
        newLines: 1,
        decision: "pending",
        lines: [{ type: "+", text: "z", oldLine: null, newLine: 9 }],
      },
    ]);
    expect(lines.map((line) => line.type)).toEqual([" ", "-", "+", "…", "+"]);
    expect(lines[2].text).toBe("B");
    expect(lines[3].oldLine).toBeNull();
    expect(inlineEditDiffLines(null)).toEqual([]);
  });

  it("ringkasan +n −n", () => {
    expect(inlineEditSummary(3, 1)).toBe("+3 −1");
    expect(inlineEditSummary(0, 0)).toBe("+0 −0");
  });
});

describe("NEXT-5: kapan hasil AI diterapkan ke buffer Monaco", () => {
  it("buffer masih sama dengan before → terapkan", () => {
    expect(decideInlineEditApply({ current: "a\nb\n", before: "a\nb\n", after: "a\nB\n" }))
      .toBe("apply");
  });

  it("buffer sudah sama dengan after (auto-reload VSX-3) → jangan diterapkan lagi", () => {
    expect(decideInlineEditApply({ current: "a\nB\n", before: "a\nb\n", after: "a\nB\n" }))
      .toBe("already");
  });

  it("buffer berubah lain karena user mengetik → jangan ditimpa", () => {
    expect(decideInlineEditApply({ current: "a\nc\n", before: "a\nb\n", after: "a\nB\n" }))
      .toBe("diverged");
  });
});

describe("NEXT-5: prompt Quick Fix membawa path, baris, dan pesan diagnostic", () => {
  it("instruksi inline satu baris memuat lokasi + pesan", () => {
    const instruction = buildProblemFixInstruction(PROBLEM);
    expect(instruction).toContain("src/app.ts:12:5");
    expect(instruction).toContain("'foo' is declared but never used");
  });

  it("prompt Build chat memuat semua diagnostic file", () => {
    const prompt = buildProblemsFixPrompt({
      path: "src/app.ts",
      problems: [
        PROBLEM,
        {
          path: "src/app.ts",
          severity: "warning",
          line: 20,
          column: 1,
          message: "unused import",
        },
      ],
    });
    expect(prompt).toContain("`src/app.ts`");
    expect(prompt).toContain("- src/app.ts:12:5 [error] (ts) 'foo' is declared but never used");
    expect(prompt).toContain("- src/app.ts:20:1 [warning] unused import");
    expect(prompt).toContain("edit_file");
  });
});

describe("NEXT-5: permintaan Quick Fix dititipkan ke widget inline", () => {
  it("listener dipanggil dan permintaan diambil sekali saja", () => {
    const seen: string[] = [];
    const unsubscribe = subscribeInlineQuickFix((request) => seen.push(request.path));
    requestInlineQuickFix({
      path: "src/only-once.ts",
      line: 3,
      instruction: "perbaiki",
    });
    expect(seen).toEqual(["src/only-once.ts"]);
    expect(consumeInlineQuickFix("src/only-once.ts")?.line).toBe(3);
    expect(consumeInlineQuickFix("src/only-once.ts")).toBeNull();
    unsubscribe();
  });
});

describe("NEXT-5: Accept/Reject lewat jalur Review yang sudah ada", () => {
  it("MonacoViewer memakai chatChangeAll, bukan tulis file langsung", () => {
    expect(monacoViewer).toContain("api.chatChangeAll(");
    expect(monacoViewer).toContain("requestInlineEdit(");
    expect(monacoViewer).toContain("decideInlineEditApply(");
    expect(monacoViewer).not.toContain("api.writeFile(");
    expect(monacoViewer).not.toContain("writeFile(");
  });

  it("klien inline edit memakai endpoint khusus, bukan endpoint tulis file", () => {
    expect(apiClient).toContain("/inline-edit");
    expect(apiClient).not.toContain("/files/content");
    expect(mainTs).toContain("handleInlineEditRequest");
  });
});

describe("NEXT-5: widget inline + shortcut Cmd/Ctrl+K", () => {
  it("MonacoViewer mendaftarkan aksi Cmd/Ctrl+K dan merender widget", () => {
    expect(monacoViewer).toContain("KeyMod.CtrlCmd | monacoApi.KeyCode.KeyK");
    expect(monacoViewer).toContain("lullaby.inlineAiEdit");
    expect(monacoViewer).toContain("<InlineAiEditWidget");
    expect(monacoViewer).toContain("subscribeInlineQuickFix(");
    expect(monacoViewer).toContain("consumeInlineQuickFix(");
  });

  it("widget punya input instruksi, diff sementara, dan tombol Accept/Reject/Follow-up", () => {
    expect(widget).toContain("data-inline-ai-edit");
    expect(widget).toContain("data-inline-ai-edit-input");
    expect(widget).toContain("data-inline-ai-edit-diff");
    expect(widget).toContain("onAccept");
    expect(widget).toContain("onReject");
    expect(widget).toContain("onFollowUp");
    expect(widget).toContain('t("common.accept")');
    expect(widget).toContain('t("common.reject")');
    expect(widget).toContain('t("common.followUp")');
    // Esc menutup widget tanpa mengubah file.
    expect(widget).toContain('event.key === "Escape"');
  });
});

describe("NEXT-5: Quick Fix di panel Problems", () => {
  it("per item meminta widget inline, per file memulai Build chat", () => {
    expect(problemsTab).toContain("requestInlineQuickFix(");
    expect(problemsTab).toContain("buildProblemFixInstruction(");
    expect(problemsTab).toContain("dispatchAutoBuild(");
    expect(problemsTab).toContain("requestChatOpen()");
    expect(problemsTab).toContain("buildProblemsFixPrompt(");
    expect(problemsTab).toContain("data-problems-fix-item");
    expect(problemsTab).toContain("data-problems-fix-file");
    // Klik item tetap membuka file di baris terkait (perilaku VSX-2).
    expect(problemsTab).toContain("onOpenFile(problem.path, problem.line)");
  });
});

describe("NEXT-5: label tersedia di en dan id", () => {
  it("kunci inline edit + quick fix ada di kedua kamus", () => {
    for (
      const key of [
        "review.inline.action.open",
        "review.inline.title",
        "review.inline.placeholder",
        "review.inline.followUpPlaceholder",
        "review.inline.loading",
        "review.inline.submit",
        "review.inline.accept",
        "review.inline.reject",
        "review.inline.followUp",
        "review.inline.error.noProject",
        "common.accept",
        "common.reject",
        "common.followUp",
        "problems.fixAi",
        "problems.fixAiAt",
        "problems.fixAiFile",
        "problems.fixAiFileAt",
      ]
    ) {
      expect(messages.en[key], `en:${key}`).toBeTruthy();
      expect(messages.id[key], `id:${key}`).toBeTruthy();
    }
  });
});
