import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseTrayWorkflowGroups,
  parseWorkflowDialogRequests,
  workflowDialogFromEvent,
  workflowEntryKey,
} from "@/lib/tray-workflows";

/**
 * BG-10 — daftar workflow di panel tray (`/panel/sessions`).
 *
 * Payload `GET /api/tray/workflows` divalidasi longgar: entri rusak dilewati
 * (bukan melempar), dan workflow tanpa nama memakai slug sebagai label.
 */
describe("parseTrayWorkflowGroups", () => {
  it("meratakan grup dan menandai workflow ber-params", () => {
    const entries = parseTrayWorkflowGroups({
      groups: [
        {
          projectId: "p1",
          name: "Alpha",
          workflows: [
            {
              slug: "release-checklist",
              name: "release-checklist",
              params: [{ name: "version", type: "string", default: "patch" }],
              requiresParams: true,
            },
            { slug: "new-workflow", name: "new-workflow", params: [], requiresParams: false },
          ],
        },
        { projectId: "p2", name: "Beta", workflows: [{ slug: "build" }] },
      ],
    });

    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      projectId: "p1",
      projectName: "Alpha",
      slug: "release-checklist",
      name: "release-checklist",
      requiresParams: true,
    });
    expect(entries[1].requiresParams).toBe(false);
    expect(entries[2].name).toBe("build");
    expect(entries[2].requiresParams).toBe(false);
    expect(workflowEntryKey(entries[0])).toBe("p1:release-checklist");
  });

  it("menolak payload aneh tanpa melempar", () => {
    expect(parseTrayWorkflowGroups(null)).toEqual([]);
    expect(parseTrayWorkflowGroups({})).toEqual([]);
    expect(parseTrayWorkflowGroups({ groups: "bukan-array" })).toEqual([]);
    expect(parseTrayWorkflowGroups({ groups: [{ workflows: [{ slug: "a" }] }] })).toEqual([]);
    expect(
      parseTrayWorkflowGroups({
        groups: [{ projectId: "p1", workflows: [{}, { slug: "   " }] }],
      }),
    ).toEqual([]);
  });

  it("menghormati requiresParams dari server walau params kosong", () => {
    const entries = parseTrayWorkflowGroups({
      groups: [{ projectId: "p1", workflows: [{ slug: "a", requiresParams: true }] }],
    });
    expect(entries[0].requiresParams).toBe(true);
  });
});

/** BG-11 (in-app dialog): permintaan dialog dari menu tray native. */
describe("permintaan dialog workflow", () => {
  it("membaca payload event SSE workflow.dialog", () => {
    expect(
      workflowDialogFromEvent({
        type: "workflow.dialog",
        payload: { reqId: "r1", projectId: "p1", slug: "new-workflow" },
      }),
    ).toEqual({ reqId: "r1", projectId: "p1", slug: "new-workflow" });

    expect(workflowDialogFromEvent(null)).toBeNull();
    expect(workflowDialogFromEvent({ type: "workflow.dialog" })).toBeNull();
    expect(
      workflowDialogFromEvent({ payload: { reqId: "r1", projectId: "p1", slug: "  " } }),
    ).toBeNull();
  });

  it("membaca jawaban pending dan melewati entri rusak", () => {
    expect(parseWorkflowDialogRequests(null)).toEqual([]);
    expect(parseWorkflowDialogRequests({ requests: "x" })).toEqual([]);
    expect(
      parseWorkflowDialogRequests({
        requests: [
          { reqId: "r1", projectId: "p1", slug: "a" },
          { reqId: "", projectId: "p1", slug: "b" },
          null,
          { reqId: "r2", projectId: "p2", slug: "c" },
        ],
      }),
    ).toEqual([
      { reqId: "r1", projectId: "p1", slug: "a" },
      { reqId: "r2", projectId: "p2", slug: "c" },
    ]);
  });
});

describe("panel tray", () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), "src", path), "utf8");

  it("SessionsPanel merender daftar workflow di bawah daftar sesi", () => {
    const panel = read("components/SessionsPanel.tsx");
    expect(panel).toContain('import { TrayWorkflowList } from "@/components/TrayWorkflowList"');
    expect(panel).toContain("<TrayWorkflowList />");
  });

  it("komponen daftar selalu membuka dialog konfirmasi dulu", () => {
    const list = read("components/TrayWorkflowList.tsx");
    expect(list).toContain("WorkflowParamsDialog");
    expect(list).toContain("setDialog(entry);");
    expect(list).toContain("api.runWorkflow");
  });
});

/** BG-11 (in-app dialog): dialog workflow tampil di window yang sudah terbuka. */
describe("host dialog workflow", () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), "src", path), "utf8");

  it("host berlangganan event SSE + membaca permintaan yang tertunda", () => {
    const host = read("components/WorkflowDialogHost.tsx");
    expect(host).toContain("useEventSubscription");
    expect(host).toContain("workflowDialogFromEvent");
    expect(host).toContain("loadPendingWorkflowDialogs");
    expect(host).toContain("consumeWorkflowDialog");
    expect(host).toContain("WorkflowParamsDialog");
    expect(host).toContain("api.runWorkflow");
  });

  it("host dipasang di shell (bukan di panel popover)", () => {
    const entry = read("main.tsx");
    expect(entry).toContain("WorkflowDialogHost");
    expect(entry).toContain("<WorkflowDialogHost />");
  });

  it("lib tray memakai endpoint pending/consume", () => {
    const lib = read("lib/tray-workflows.ts");
    expect(lib).toContain("/api/tray/workflow-dialog/pending");
    expect(lib).toContain("/api/tray/workflow-dialog/consume");
  });
});
