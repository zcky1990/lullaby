import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseTrayWorkflowGroups, workflowEntryKey } from "@/lib/tray-workflows";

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

describe("panel tray", () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

  it("SessionsPanel merender daftar workflow di bawah daftar sesi", () => {
    const panel = read("components/SessionsPanel.tsx");
    expect(panel).toContain('import { TrayWorkflowList } from "@/components/TrayWorkflowList"');
    expect(panel).toContain("<TrayWorkflowList />");
  });

  it("komponen daftar memakai dialog params untuk workflow ber-params", () => {
    const list = read("components/TrayWorkflowList.tsx");
    expect(list).toContain("WorkflowParamsDialog");
    expect(list).toContain("if (entry.requiresParams)");
    expect(list).toContain("api.runWorkflow");
  });
});
