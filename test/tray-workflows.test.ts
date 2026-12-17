import { equal, ok } from "node:assert/strict";
import { trayWorkflowNeedsParams } from "../src/desktop/tray-workflows.ts";
import { handleTrayWorkflowsRequest } from "../src/server/routes/tray-workflows.ts";
import {
  buildTrayWorkflowGroups,
  type TrayWorkflowSource,
} from "../src/server/tray-workflows.ts";

/**
 * BG-10 — daftar workflow di permukaan tray (popover panel `/panel/sessions`).
 *
 * Yang dikunci:
 * 1. builder murni: workflow dengan YAML rusak dilewati, `requiresParams`
 *    mengikuti jumlah param, project tanpa workflow tidak masuk daftar,
 * 2. route `GET /api/tray/workflows`: hanya GET + wajib auth (panel memakai
 *    cookie sesi yang sama dengan UI),
 * 3. `main.ts` mendaftarkan handler-nya (dipanggil sebelum router inti) dan
 *    panel tray merender daftar workflow + dialog params.
 */

function sampleWorkflows(): Map<string, TrayWorkflowSource[]> {
  const map = new Map<string, TrayWorkflowSource[]>();
  map.set("p1", [
    { slug: "release-checklist", name: "release-checklist", params: [{ name: "version" }] },
    { slug: "new-workflow", name: "new-workflow", params: [] },
    { slug: "rusak", name: "rusak", params: [], error: "YAML tidak valid" },
  ]);
  map.set("p2", [{ slug: "build", name: "build", params: [{ name: "target" }] }]);
  return map;
}

Deno.test("tray workflows: builder menyusun grup + requiresParams", () => {
  const projects = [
    { id: "p1", name: "Alpha" },
    { id: "p2", name: "Beta" },
    { id: "p3", name: "Kosong" },
  ];
  const groups = buildTrayWorkflowGroups(projects, sampleWorkflows());

  equal(groups.length, 2, "project tanpa workflow tidak masuk daftar");
  equal(groups[0].projectId, "p1");
  equal(groups[0].workflows.length, 2, "workflow dengan YAML rusak dilewati");
  equal(groups[0].workflows[0].slug, "release-checklist");
  equal(groups[0].workflows[0].requiresParams, true, "punya param → wajib dialog params");
  equal(groups[0].workflows[1].requiresParams, false, "tanpa param → langsung jalan");
  equal(groups[1].workflows[0].projectId, "p2");
  equal(groups[1].workflows[0].requiresParams, true);
});

Deno.test("tray workflows: requiresParams diturunkan dari jumlah param", () => {
  equal(trayWorkflowNeedsParams({ params: [] }), false);
  equal(trayWorkflowNeedsParams({ params: [{ name: "version" }] }), true);
  equal(trayWorkflowNeedsParams({}), false);
  equal(trayWorkflowNeedsParams(null), false);
});

Deno.test("tray workflows: route hanya GET + wajib auth", async () => {
  equal(
    await handleTrayWorkflowsRequest(new Request("http://127.0.0.1/api/health")),
    null,
    "path lain tidak ditangani handler ini",
  );

  const post = new Request("http://127.0.0.1/api/tray/workflows", { method: "POST" });
  const wrongMethod = await handleTrayWorkflowsRequest(post);
  equal(wrongMethod?.status, 405, "POST ditolak");

  const plain = new Request("http://127.0.0.1/api/tray/workflows");
  const unauthorized = await handleTrayWorkflowsRequest(plain);
  equal(unauthorized?.status, 401, "tanpa cookie/x-app-token → 401");
  const body = await unauthorized!.json() as { error?: string };
  equal(body.error, "unauthorized");
});

Deno.test("tray workflows: main.ts mendaftarkan route + panel memakai daftar ini", () => {
  const read = (path: string) => Deno.readTextFileSync(new URL(`../${path}`, import.meta.url));

  const main = read("main.ts");
  ok(
    main.includes('from "./src/server/routes/tray-workflows.ts"'),
    "handler tray-workflows di-import main.ts",
  );
  ok(
    main.includes("(await handleTrayWorkflowsRequest(req)) ??"),
    "route dipanggil di rantai handler (sebelum router inti)",
  );

  const panel = read("web/src/components/SessionsPanel.tsx");
  ok(panel.includes("TrayWorkflowList"), "panel tray merender daftar workflow");

  const list = read("web/src/components/TrayWorkflowList.tsx");
  ok(list.includes("loadTrayWorkflows"), "daftar diambil dari /api/tray/workflows");
  ok(list.includes("entry.requiresParams"), "workflow ber-params buka dialog dulu");
  ok(list.includes("WorkflowParamsDialog"), "dialog params dari tab Workflows dipakai ulang");
  ok(list.includes("api.runWorkflow"), "run lewat endpoint yang sama dengan tab Workflows");
});
