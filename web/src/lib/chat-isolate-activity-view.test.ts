import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ChatIsolateActivityView,
  type ChatIsolateActivityViewProps,
} from "@/components/chat/ChatIsolateActivity";
import {
  emptyIsolateActivity,
  normalizeIsolateActivity,
  type ChatIsolateActivity,
} from "@/lib/chat-isolate-activity";
import { createTranslator, messages } from "@/lib/i18n";

/**
 * LOCAL-67BE3F: test komponen panel aktivitas isolate terminal sesi chat.
 *
 * View-nya presentasional (tanpa hook) supaya bisa dirender di server test
 * dengan fixture state — persis state yang dihasilkan `chat-isolate-activity.ts`
 * dari snapshot REST + event SSE. Yang dijaga:
 * - setiap perintah AI tampil (perintah, pelaku AI, exit code, output),
 * - state kosong punya pesan sendiri (tanpa sesi / tanpa isolate / tanpa perintah),
 * - panel benar-benar read-only: tidak ada input/textarea/contenteditable.
 */
const t = createTranslator(messages, "id");

function render(activity: ChatIsolateActivity, extra: Partial<ChatIsolateActivityViewProps> = {}) {
  return renderToStaticMarkup(
    createElement(ChatIsolateActivityView, {
      activity,
      t,
      onClose: () => {},
      ...extra,
    }),
  );
}

const sessionId = "session-1";

const isolate = {
  id: "isolate-abc",
  sessionId,
  projectId: "project-1",
  workspace: "/repo/app",
  shell: "/bin/zsh",
  status: "ready" as const,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_001_000,
  activeCommands: 0,
  buffered: 128,
};

const doneActivity = normalizeIsolateActivity(sessionId, {
  isolate,
  commands: [
    {
      id: "cmd-1",
      sessionId,
      command: "npm run build",
      cwd: "/repo/app",
      isolateId: "isolate-abc",
      actor: "ai",
      status: "done",
      exitCode: 0,
      durationMs: 1_500,
      stdout: "membangun selesai",
      stderr: "",
      output: "membangun selesai",
      error: null,
      truncated: false,
      startedAt: "2026-12-18 10:40:00",
      finishedAt: "2026-12-18 10:40:02",
    },
  ],
});

describe("panel aktivitas isolate terminal", () => {
  it("menampilkan perintah AI lengkap dengan exit code dan output", () => {
    const html = render(doneActivity);
    expect(html).toContain("Isolate terminal AI");
    expect(html).toContain("Hanya-baca");
    expect(html).toContain("npm run build");
    expect(html).toContain("AI");
    expect(html).toContain("exit 0");
    expect(html).toContain("1.5 s");
    expect(html).toContain("membangun selesai");
    expect(html).toContain("isolate-abc");
    expect(html).toContain("Selesai");
  });

  it("menandai panel sebagai read-only tanpa elemen input", () => {
    const html = render(doneActivity);
    expect(html).toContain('data-readonly="true"');
    expect(html).toContain('aria-readonly="true"');
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("contenteditable");
    // Isolate jelas milik sesi chat, bukan terminal pengguna.
    expect(html).toContain("terpisah dari terminal Anda sendiri");
  });

  it("menampilkan output live perintah yang masih berjalan", () => {
    const running: ChatIsolateActivity = {
      sessionId,
      isolate,
      commands: [
        normalizeIsolateActivity(sessionId, {
          commands: [{
            id: "cmd-live",
            sessionId,
            command: "npm run dev",
            cwd: "/repo/app",
            isolateId: "isolate-abc",
            actor: "ai",
            status: "running",
            exitCode: null,
            durationMs: 0,
            stdout: "",
            stderr: "",
            output: "siap di port 5173",
            error: null,
            truncated: false,
            startedAt: "2026-12-18 10:41:00",
            finishedAt: null,
          }],
        }).commands[0],
      ],
    };
    const html = render(running);
    expect(html).toContain('data-command-status="running"');
    expect(html).toContain("Berjalan");
    expect(html).toContain("siap di port 5173");
    expect(html).toContain('role="status"');
  });

  it("state kosong: belum ada sesi, belum ada isolate, belum ada perintah", () => {
    const noSession = render(emptyIsolateActivity(""));
    expect(noSession).toContain('data-isolate-empty="no-session"');
    expect(noSession).toContain("Belum ada sesi chat");

    const noIsolate = render(emptyIsolateActivity(sessionId));
    expect(noIsolate).toContain('data-isolate-empty="no-isolate"');
    expect(noIsolate).toContain("Belum ada isolate");

    const noCommands: ChatIsolateActivity = { sessionId, isolate, commands: [] };
    const html = render(noCommands);
    expect(html).toContain('data-isolate-empty="no-commands"');
    expect(html).toContain("Belum ada perintah");
    expect(html).toContain("isolate-abc");
  });

  it("isolate yang dihentikan + error muat tetap terbaca jelas", () => {
    const terminated: ChatIsolateActivity = {
      sessionId,
      isolate: {
        ...isolate,
        status: "terminated",
        terminatedAt: 1_700_000_002_000,
        terminateReason: "Dihentikan pengguna",
      },
      commands: doneActivity.commands,
    };
    const html = render(terminated, { error: "HTTP 500" });
    expect(html).toContain("Dihentikan");
    expect(html).toContain("Dihentikan pengguna");
    expect(html).toContain("Gagal memuat aktivitas isolate: HTTP 500");
  });

  it("loading menampilkan indikator memuat", () => {
    const html = render(emptyIsolateActivity(sessionId), { loading: true });
    expect(html).toContain("Memuat aktivitas isolate");
  });
});
