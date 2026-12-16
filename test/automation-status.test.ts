import { equal } from "node:assert/strict";
import {
  type AutoTransitionInput,
  buildAutoBuildPrompt,
  decideAutoTransition,
  hasTestStep,
  reviewOutcomeOf,
  ticketKeyForRun,
  ticketKeyFromPrompt,
  ticketKeyOf,
} from "../src/tickets/status.ts";

/** Basis "happy path": setting on, Build, review diterima, tiket In Progress. */
const BASE: AutoTransitionInput = {
  enabled: true,
  mode: "build",
  outcome: "accepted",
  currentStatus: "In Progress",
  pendingChanges: 0,
  hasTestStep: true,
};

function decide(overrides: Partial<AutoTransitionInput> = {}) {
  return decideAutoTransition({ ...BASE, ...overrides });
}

Deno.test("automation status: Build + Review diterima → In Progress pindah ke Test", () => {
  const decision = decide();
  equal(decision.action, "transition");
  if (decision.action === "transition") {
    equal(decision.from, "In Progress");
    equal(decision.to, "Test");
    equal(decision.reason, "build_and_review_accepted");
  }
});

Deno.test("automation status: tiket tanpa langkah test → langsung Done", () => {
  const decision = decide({ hasTestStep: false });
  equal(decision.action, "transition");
  if (decision.action === "transition") equal(decision.to, "Done");
});

Deno.test("automation status: setting mati → tidak ada aksi", () => {
  const decision = decide({ enabled: false });
  equal(decision.action, "none");
  if (decision.action === "none") equal(decision.reason, "setting_off");
});

Deno.test("automation status: mode Plan tidak pernah transisi", () => {
  const decision = decide({ mode: "plan" });
  equal(decision.action, "none");
  if (decision.action === "none") equal(decision.reason, "not_build");
});

Deno.test("automation status: run dibatalkan → tidak ada aksi", () => {
  const decision = decide({ outcome: "cancelled" });
  equal(decision.action, "none");
  if (decision.action === "none") equal(decision.reason, "run_cancelled");
});

Deno.test("automation status: review belum selesai (pendingChanges) → ditunda", () => {
  const decision = decide({ outcome: "pending", pendingChanges: 2 });
  equal(decision.action, "none");
  if (decision.action === "none") equal(decision.reason, "review_pending");
});

Deno.test("automation status: pendingChanges > 0 menang walau outcome accepted", () => {
  const decision = decide({ pendingChanges: 1 });
  equal(decision.action, "none");
  if (decision.action === "none") equal(decision.reason, "review_pending");
});

Deno.test("automation status: review ditolak → tidak ada aksi", () => {
  const decision = decide({ outcome: "rejected" });
  equal(decision.action, "none");
  if (decision.action === "none") equal(decision.reason, "review_rejected");
});

Deno.test("automation status: idempotent — status selain In Progress dilewati", () => {
  for (const status of ["Backlog", "To Do", "Test", "Done", "Closed", "In Review"]) {
    const decision = decide({ currentStatus: status });
    equal(decision.action, "none", `status ${status} tidak boleh ditransisi`);
    if (decision.action === "none") equal(decision.reason, "status_not_in_progress");
  }
});

Deno.test("automation status: kolom kanonik dipetakan (Doing → Test)", () => {
  const decision = decide({ currentStatus: "Doing" });
  equal(decision.action, "transition");
  if (decision.action === "transition") {
    equal(decision.from, "In Progress");
    equal(decision.to, "Test");
  }
});

Deno.test("automation status: tiket tidak ditemukan (status kosong) → dilewati", () => {
  const decision = decide({ currentStatus: null });
  equal(decision.action, "none");
});

Deno.test("automation status: matriks lengkap mode × outcome × status → aksi", () => {
  const outcomes = ["accepted", "rejected", "pending", "cancelled"] as const;
  const statuses = ["To Do", "In Progress", "Test", "Done"];
  const expected = (mode: "plan" | "build", outcome: string, status: string) => {
    if (mode !== "build") return "none";
    if (outcome !== "accepted") return "none";
    return status === "In Progress" ? "transition" : "none";
  };

  for (const mode of ["plan", "build"] as const) {
    for (const outcome of outcomes) {
      for (const currentStatus of statuses) {
        const decision = decideAutoTransition({
          ...BASE,
          mode,
          outcome,
          currentStatus,
          pendingChanges: outcome === "pending" ? 1 : 0,
        });
        equal(
          decision.action,
          expected(mode, outcome, currentStatus),
          `${mode}/${outcome}/${currentStatus}`,
        );
      }
    }
  }
});

Deno.test("review outcome: state run → hasil review", () => {
  equal(reviewOutcomeOf({ cancelled: true, pendingChanges: 3 }), "cancelled");
  equal(reviewOutcomeOf({ pendingChanges: 1 }), "pending");
  equal(reviewOutcomeOf({ pendingChanges: 0, rejected: true }), "rejected");
  equal(reviewOutcomeOf({ pendingChanges: 0, rejected: false }), "accepted");
  equal(reviewOutcomeOf({}), "accepted");
});

Deno.test("hasTestStep: label & deskripsi menentukan langkah test", () => {
  equal(hasTestStep({ labels: [], description: "Implementasikan tombol" }), true);
  equal(hasTestStep({}), true);
  equal(hasTestStep({ labels: ["no-test"], description: "apa saja" }), false);
  equal(hasTestStep({ labels: ["Skip-Test"] }), false);
  equal(hasTestStep({ description: "Refactor kecil, tanpa test." }), false);
  equal(hasTestStep({ description: "Docs only — no test needed." }), false);
  // Tetap ada langkah test: tiket yang menyebut QA/test biasa.
  equal(hasTestStep({ description: "Tambah unit test untuk status.ts" }), true);
});

Deno.test("ticket key: diekstrak dari prompt auto-build", () => {
  const prompt = buildAutoBuildPrompt({
    key: "LOCAL-721787",
    summary: "PROD-5 · Automation penuh",
    description: "Lingkup: …",
  });
  equal(ticketKeyFromPrompt(prompt), "LOCAL-721787");
  equal(ticketKeyFromPrompt("Kerjakan tiket PROJ-12: judul lain"), "PROJ-12");
  equal(ticketKeyFromPrompt("PROJ-12: judul lain"), undefined);
  equal(ticketKeyFromPrompt("Tolong jelaskan repo ini"), undefined);
  equal(ticketKeyFromPrompt(undefined), undefined);
});

Deno.test("ticket key: field eksplisit menang atas prompt", () => {
  equal(
    ticketKeyForRun({
      ticketKey: "ABC-1",
      prompt: "Kerjakan tiket LOCAL-999999: lain",
    }),
    "ABC-1",
  );
  equal(ticketKeyForRun({ prompt: "Kerjakan tiket LOCAL-999999: lain" }), "LOCAL-999999");
  equal(ticketKeyForRun({ prompt: "chat biasa" }), undefined);
});

Deno.test("ticket key: LOCAL-xxxxxx dari id lokal, jira_key bila sudah synced", () => {
  equal(ticketKeyOf({ id: "72178723-b64f-4f6c", jira_key: null }), "LOCAL-721787");
  equal(ticketKeyOf({ id: "72178723-b64f-4f6c", jira_key: "PROJ-9" }), "PROJ-9");
});
