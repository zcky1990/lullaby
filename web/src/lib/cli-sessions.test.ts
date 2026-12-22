import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type CliSessionSummary, filterCliSessions, groupCliSessions } from "@/lib/cli-sessions";
import { messages } from "@/lib/i18n/messages";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const rows: CliSessionSummary[] = [
  {
    id: "s1",
    agent: "cursor",
    store: "cursor-cli",
    title: "Perbaiki login",
    preview: "form login gagal",
    workspacePath: "/repo/a",
    updatedAt: "2026-12-22T01:00:00.000Z",
    createdAt: null,
    resumeId: "s1",
    canResume: true,
  },
  {
    id: "s2",
    agent: "antigravity",
    store: "antigravity-cli",
    title: "Tulis README",
    preview: "docs",
    workspacePath: "/repo/b",
    updatedAt: "2026-12-21T01:00:00.000Z",
    createdAt: null,
    resumeId: "s2",
    canResume: true,
  },
];

describe("daftar sesi CLI", () => {
  it("menyaring judul, cuplikan, dan path", () => {
    expect(filterCliSessions(rows, "login").map((row) => row.id)).toEqual(["s1"]);
    expect(filterCliSessions(rows, "/repo/b").map((row) => row.id)).toEqual(["s2"]);
  });

  it("mengelompokkan berdasarkan workspace", () => {
    const groups = groupCliSessions(rows, "unknown");
    expect(groups.map((group) => group.workspacePath)).toEqual(["/repo/a", "/repo/b"]);
  });
});

describe("wiring menu sesi CLI", () => {
  it("rail, tab, dan API terpasang", () => {
    expect(read("../components/ActivityBar.tsx")).toContain('id: "sessions"');
    expect(read("../App.tsx")).toContain('openSingleton("sessions", "Sessions")');
    expect(read("../App.tsx")).toContain("<SessionsPanel");
    expect(read("../components/sessions/SessionsPanel.tsx")).toContain("cli-session-scope");
    expect(read("./api.ts")).toContain("/api/cli-sessions");
    expect(messages.id["nav.sessions"]).toBeTruthy();
    expect(messages.en["nav.sessions"]).toBeTruthy();
    expect(messages.id["cliSessions.scope.all"]).toBeTruthy();
    expect(messages.en["cliSessions.scope.all"]).toBeTruthy();
  });
});
