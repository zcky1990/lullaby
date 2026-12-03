import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildPlanImplementPrompt,
  buildPlanMarkdown,
  isPlanDocPath,
  isPlanLike,
  PLAN_DOCS_DIR,
  planAttachmentName,
  planDocPath,
  planFileName,
  planSlug,
  planStamp,
  planTitle,
  uniquePlanPath,
} from "@/lib/chat-plan";
import { messages } from "@/lib/i18n/messages";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const chatPlan = read("../lib/chat-plan.ts");
const planActions = read("../components/chat/PlanActions.tsx");
const messageList = read("../components/chat/ChatMessageList.tsx");
const sidebar = read("../components/ChatSidebar.tsx");
const planEvents = read("../lib/plan-events.ts");

const FIXED = new Date(2025, 0, 2, 3, 4);

describe("chat-plan: deteksi plan", () => {
  it("mengenali heading plan / baris Goal untuk riwayat sesi", () => {
    expect(isPlanLike(`## Plan\n\n1. baca file\n2. ubah kode\n3. jalankan test`)).toBe(true);
    expect(isPlanLike(`Rencana implementasi cache\n\n- langkah satu\n- langkah dua`))
      .toBe(true);
    expect(isPlanLike("Godspeed the deployment, everything is ready to ship today")).toBe(false);
    expect(isPlanLike("Goal: pangkas chunk utama jadi 400 KB\n\n" + "x".repeat(80))).toBe(true);
  });

  it("tidak menandai jawaban biasa sebagai plan", () => {
    expect(isPlanLike("Sudah saya perbaiki file a.ts dan test lulus.")).toBe(false);
    expect(isPlanLike("## Langkah cepat\n\n- edit file\n- commit perubahan di git hari ini"))
      .toBe(false);
  });
});

describe("chat-plan: judul, slug, dan path arsip", () => {
  it("mengambil judul dari heading pertama", () => {
    expect(planTitle("# Rencana Cache LLM\n\n1. langkah")).toBe("Rencana Cache LLM");
    expect(planTitle("### Sub rencana\n\nisi")).toBe("Sub rencana");
  });

  it("jatuh ke baris teks pertama bila tidak ada heading", () => {
    expect(planTitle("Rencana singkat tanpa heading\n\n- satu")).toBe(
      "Rencana singkat tanpa heading",
    );
    expect(planTitle("**Rencana tebal**\n\n- satu")).toBe("Rencana tebal");
    expect(planTitle("")).toBe("Plan");
  });

  it("memotong judul panjang dengan elipsis", () => {
    const title = planTitle(`# ${"kata ".repeat(40)}`);
    expect(title.length).toBeLessThanOrEqual(81);
    expect(title.endsWith("…")).toBe(true);
  });

  it("membuat slug aman untuk nama file", () => {
    expect(planSlug("Rencana: Cache LLM!")).toBe("rencana-cache-llm");
    expect(planSlug("Perbaiki Émoji & Aksès")).toBe("perbaiki-emoji-akses");
    expect(planSlug("...")).toBe("plan");
    expect(planSlug("a".repeat(80)).length).toBeLessThanOrEqual(48);
  });

  it("memakai cap waktu lokal + slug untuk nama file", () => {
    expect(planStamp(FIXED)).toBe("20250102-0304");
    expect(planFileName("Rencana Cache", FIXED)).toBe("20250102-0304-rencana-cache.md");
  });

  it("menyimpan plan di dalam folder docs/plan (bukan akar docs)", () => {
    expect(PLAN_DOCS_DIR).toBe("docs/plan");
    const path = planDocPath("Rencana Cache", FIXED);
    expect(path).toBe("docs/plan/20250102-0304-rencana-cache.md");
    expect(path.startsWith("docs/plan/")).toBe(true);
    expect(isPlanDocPath(path)).toBe(true);
    expect(isPlanDocPath("docs/features/chat-plan.md")).toBe(false);
    expect(isPlanDocPath("docs/plan")).toBe(false);
  });

  it("menghindari nama file bentrok", () => {
    const path = "docs/plan/20250102-0304-plan.md";
    expect(uniquePlanPath(path, [])).toBe(path);
    expect(uniquePlanPath(path, ["./docs/plan/20250102-0304-plan.md"])).toBe(
      "docs/plan/20250102-0304-plan-2.md",
    );
    expect(
      uniquePlanPath(path, ["docs/plan/20250102-0304-plan.md", "docs/plan/20250102-0304-plan-2.md"]),
    ).toBe("docs/plan/20250102-0304-plan-3.md");
    // Indeks file workspace boleh kosong/gagal dibaca.
    expect(uniquePlanPath(path, [])).toContain("docs/plan/");
  });
});

describe("chat-plan: markdown arsip + prompt build", () => {
  it("menulis judul + meta lalu isi plan apa adanya", () => {
    const markdown = buildPlanMarkdown("# Rencana Cache\n\n1. ukur\n2. pangkas", {
      title: "Rencana Cache",
      date: new Date(Date.UTC(2025, 0, 2, 3, 4)),
      project: "deno-app",
    });
    expect(markdown.startsWith("# Rencana Cache\n")).toBe(true);
    // Heading tidak dobel meski isi plan juga memuat judul yang sama.
    expect(markdown.match(/# Rencana Cache/g)?.length).toBe(1);
    expect(markdown).toContain("> Plan dari chat · 2025-01-02 03:04 UTC");
    expect(markdown).toContain("> Project: deno-app");
    expect(markdown).toContain("1. ukur");
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("tanpa project tidak menulis baris project", () => {
    const markdown = buildPlanMarkdown("# Plan A\n\n- langkah", { date: FIXED });
    expect(markdown).not.toContain("> Project:");
  });

  it("prompt build menyebut judul plan dan lampiran", () => {
    const prompt = buildPlanImplementPrompt("Rencana Cache");
    expect(prompt).toContain('"Rencana Cache"');
    expect(prompt).toContain("lampiran");
    expect(prompt).toContain("mode build");
  });

  it("nama lampiran plan berbentuk plan/<file>.md", () => {
    expect(planAttachmentName("Rencana Cache", FIXED)).toBe(
      "plan/20250102-0304-rencana-cache.md",
    );
  });
});

describe("wiring UI plan → build / docs", () => {
  it("event plan-build didefinisikan terpisah dari komponen", () => {
    expect(planEvents).toContain('PLAN_BUILD_EVENT = "rnd:plan-build"');
    expect(planEvents).toContain("export function dispatchPlanBuild(");
    expect(chatPlan).not.toContain("window.dispatchEvent");
  });

  it("transkrip menandai entri plan dan menampilkan aksinya", () => {
    expect(messageList).toContain("plan?: boolean;");
    expect(messageList).toContain('from "@/components/chat/PlanActions"');
    expect(messageList).toContain("<PlanActions");
    expect(messageList).toContain("plan={entry.plan}");
    expect(messageList).toContain("projectId={projectId}");
    // Tetap memo (PERF-2): tidak ada closure per pesan untuk aksi plan.
    expect(messageList).toContain("export const ChatMessageItem = memo(");
  });

  it("PlanActions menyimpan ke docs/plan lalu membuka tab file", () => {
    expect(planActions).toContain("planDocPath(");
    expect(planActions).toContain("uniquePlanPath(");
    expect(planActions).toContain("api.writeFile(");
    expect(planActions).toContain("dispatchChangesApplied([path])");
    expect(planActions).toContain("dispatchPlanBuild({");
    expect(planActions).toContain("PLAN_DOCS_DIR");
  });

  it("ChatSidebar menjalankan run build dari plan", () => {
    expect(sidebar).toContain('from "@/lib/plan-events"');
    expect(sidebar).toContain("addEventListener(PLAN_BUILD_EVENT");
    expect(sidebar).toContain('lastModeRef.current = "build"');
    expect(sidebar).toContain("buildPlanImplementPrompt(detail.title)");
    expect(sidebar).toContain("buildPlanMarkdown(detail.content");
  });

  it("jawaban plan mode ditandai pada entri assistant", () => {
    expect(sidebar).toContain('plan: lastModeRef.current === "plan"');
    expect(sidebar).toContain("plan: message.role === \"assistant\" && isPlanLike(message.content)");
  });

  it("teks aksi plan tersedia di kedua bahasa", () => {
    for (
      const key of [
        "chat.plan.view",
        "chat.plan.viewHint",
        "chat.plan.dialogHint",
        "chat.plan.build",
        "chat.plan.buildHint",
        "chat.plan.save",
        "chat.plan.saving",
        "chat.plan.saved",
        "chat.plan.saveFailed",
        "chat.plan.savedTo",
      ]
    ) {
      expect(messages.en[key], `en: ${key}`).toBeTruthy();
      expect(messages.id[key], `id: ${key}`).toBeTruthy();
    }
  });
});
