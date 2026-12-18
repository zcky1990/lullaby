import { describe, expect, it } from "vitest";
import type {
  GithubChecksSummary,
  GithubCheckRunDetail,
  GithubPullRequestRow,
  GithubReviewComment,
} from "./github-pr-api";
import {
  applyMergeDetail,
  buildFailedChecksPrompt,
  buildReviewCommentsPrompt,
  canMergePullRequest,
  ciBadgeKey,
  ciBadgeState,
  mergeableBadge,
  mergeableBadgeKey,
} from "./pr-inbox";

const checks = (state: GithubChecksSummary["state"]): GithubChecksSummary => ({
  state,
  total: state === "none" ? 0 : 2,
  passed: state === "success" ? 2 : 1,
  failed: state === "failure" ? 1 : 0,
  pending: state === "pending" ? 1 : 0,
});

function pr(overrides: Partial<GithubPullRequestRow> = {}): GithubPullRequestRow {
  return {
    number: 12,
    url: "https://github.com/acme/app/pull/12",
    title: "Tambah PR inbox",
    state: "open",
    draft: false,
    merged: false,
    head: "feature/pr-inbox",
    base: "main",
    mergeable: true,
    mergeableState: "clean",
    checks: checks("success"),
    ...overrides,
  };
}

const comment: GithubReviewComment = {
  id: 1,
  kind: "review",
  author: "alice",
  body: "Tolong pakai early return di sini.",
  path: "src/app.ts",
  line: 42,
  diffHunk: "@@ -40,3 +40,4 @@\n+  if (!ok) return;",
  createdAt: "2026-01-01T00:00:00Z",
  url: "https://github.com/acme/app/pull/12#discussion_r1",
  inReplyTo: null,
};

const failedRun: GithubCheckRunDetail = {
  id: 9,
  name: "ci / test",
  status: "completed",
  conclusion: "failure",
  url: "https://github.com/acme/app/runs/9",
  detailsUrl: "https://github.com/acme/app/actions/runs/9",
  title: "Test gagal",
  summary: "2 test gagal",
  text: "FAIL src/app.test.ts > menolak input kosong",
  annotations: [{ path: "src/app.ts", message: "Expected 400", title: "", level: "failure", line: 7 }],
};

describe("ciBadgeState", () => {
  it("maps GitHub check states to UI badges", () => {
    expect(ciBadgeState(checks("success"))).toBe("passed");
    expect(ciBadgeState(checks("failure"))).toBe("failed");
    expect(ciBadgeState(checks("pending"))).toBe("pending");
    expect(ciBadgeState(checks("none"))).toBe("none");
    expect(ciBadgeState(undefined)).toBe("none");
  });

  it("exposes i18n keys per badge", () => {
    expect(ciBadgeKey(checks("success"))).toBe("git.pr.inbox.ci.passed");
    expect(ciBadgeKey(checks("failure"))).toBe("git.pr.inbox.ci.failed");
    expect(ciBadgeKey(undefined)).toBe("git.pr.inbox.ci.none");
  });
});

describe("mergeableBadge", () => {
  it("reports clean / conflict / blocked / unknown", () => {
    expect(mergeableBadge(pr())).toBe("clean");
    expect(mergeableBadge(pr({ mergeable: false, mergeableState: "dirty" }))).toBe("conflict");
    expect(mergeableBadge(pr({ mergeable: null, mergeableState: "blocked" }))).toBe("blocked");
    expect(mergeableBadge(pr({ mergeable: null, mergeableState: "unknown" }))).toBe("unknown");
    expect(mergeableBadgeKey(pr())).toBe("git.pr.inbox.mergeable.clean");
  });
});

describe("canMergePullRequest", () => {
  it("allows merge only when open, mergeable, and CI is not red", () => {
    expect(canMergePullRequest(pr())).toBe(true);
    expect(canMergePullRequest(pr({ checks: checks("pending") }))).toBe(true);
    expect(canMergePullRequest(pr({ checks: checks("failure") }))).toBe(false);
    expect(canMergePullRequest(pr({ mergeable: false }))).toBe(false);
    expect(canMergePullRequest(pr({ merged: true }))).toBe(false);
    expect(canMergePullRequest(pr({ state: "closed" }))).toBe(false);
  });
});

describe("applyMergeDetail", () => {
  it("unlocks merge when the list gave mergeable: null but the detail is clean", () => {
    const row = pr({ mergeable: null, mergeableState: "unknown" });
    expect(canMergePullRequest(row)).toBe(false);

    const merged = applyMergeDetail(row, { mergeable: true, mergeableState: "clean" });
    expect(merged.mergeable).toBe(true);
    expect(merged.mergeableState).toBe("clean");
    expect(mergeableBadge(merged)).toBe("clean");
    expect(canMergePullRequest(merged)).toBe(true);
  });

  it("keeps list values when detail is missing and applies fresh checks", () => {
    expect(applyMergeDetail(pr(), undefined).mergeable).toBe(true);

    const blocked = applyMergeDetail(
      pr(),
      { mergeable: false, mergeableState: "dirty" },
    );
    expect(mergeableBadge(blocked)).toBe("conflict");
    expect(canMergePullRequest(blocked)).toBe(false);

    const red = applyMergeDetail(
      pr(),
      { mergeable: true, mergeableState: "clean" },
      checks("failure"),
    );
    expect(red.checks.state).toBe("failure");
    expect(canMergePullRequest(red)).toBe(false);
  });
});

describe("buildReviewCommentsPrompt", () => {
  it("includes PR identity, comment location, body and inline diff", () => {
    const prompt = buildReviewCommentsPrompt({
      number: 12,
      title: "Tambah PR inbox",
      head: "feature/pr-inbox",
      comments: [comment],
    });
    expect(prompt).toContain("PR #12: Tambah PR inbox");
    expect(prompt).toContain("Branch PR: feature/pr-inbox");
    expect(prompt).toContain("Komentar review (1):");
    expect(prompt).toContain("src/app.ts:42 — @alice");
    expect(prompt).toContain("Tolong pakai early return di sini.");
    expect(prompt).toContain("if (!ok) return;");
  });

  it("never starts like a ticket prompt so server automation ignores it", () => {
    const prompt = buildReviewCommentsPrompt({
      number: 1,
      title: "Judul",
      comments: [comment],
    });
    expect(/^\s*Kerjakan tiket\s+[A-Za-z][A-Za-z0-9_]*-\d+\s*:/.test(prompt)).toBe(false);
  });

  it("labels conversation comments and truncates long bodies", () => {
    const prompt = buildReviewCommentsPrompt({
      number: 3,
      title: "Panjang",
      comments: [
        { ...comment, kind: "issue", path: "", line: null, body: "x".repeat(5_000) },
      ],
    });
    expect(prompt).toContain("(percakapan)");
    expect(prompt).toContain("(dipotong)");
  });
});

describe("buildFailedChecksPrompt", () => {
  it("includes check name, log text, annotations and detail url", () => {
    const prompt = buildFailedChecksPrompt({
      number: 12,
      title: "Tambah PR inbox",
      head: "feature/pr-inbox",
      failed: [failedRun],
    });
    expect(prompt).toContain("PR #12: Tambah PR inbox");
    expect(prompt).toContain("Check yang gagal (1):");
    expect(prompt).toContain("ci / test (failure)");
    expect(prompt).toContain("Test gagal");
    expect(prompt).toContain("FAIL src/app.test.ts > menolak input kosong");
    expect(prompt).toContain("src/app.ts:7: Expected 400");
    expect(prompt).toContain("https://github.com/acme/app/actions/runs/9");
  });

  it("stays short enough for a chat prompt", () => {
    const prompt = buildFailedChecksPrompt({
      number: 1,
      title: "Besar",
      failed: [{ ...failedRun, text: "y".repeat(50_000) }],
    });
    expect(prompt.length).toBeLessThanOrEqual(12_000);
  });
});
