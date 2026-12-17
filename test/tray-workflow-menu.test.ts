import { equal, ok } from "node:assert/strict";
import { handleTrayWorkflowAction } from "../src/desktop/tray-workflow-actions.ts";
import {
  findTrayWorkflowItem,
  isTrayWorkflowMenuId,
  parseTrayWorkflowMenuId,
  trayWorkflowMenuId,
  trayWorkflowMenuItems,
  trayWorkflowParamsPath,
  trayWorkflowParamsUrl,
  trayWorkflowRunPath,
  trayWorkflowRunUrl,
  trayWorkflowSubmenu,
  trayWorkflowUrl,
} from "../src/desktop/tray-workflow-menu.ts";
import { parseTrayWorkflowGroups } from "../src/desktop/tray-workflow-source.ts";
import type { TrayWorkflowGroup } from "../src/desktop/tray-workflows.ts";
import {
  normalizeThinClientOpenPath,
  THIN_CLIENT_OPEN_PATH_ENV,
  thinClientOpenPathEnv,
} from "../src/core/thin-clients.ts";

/**
 * BG-11 — submenu "Workflows" di menu tray native + dialog params di luar panel.
 *
 * Yang dikunci:
 * 1. id item menu `workflow::<projectId>::<slug>` (encode + parse + tolak id lain),
 * 2. bentuk submenu (label, item, fallback non-aktif, label multi-project),
 * 3. path/URL run + dialog params,
 * 4. aksi menu: **selalu** dialog konfirmasi (`/panel/workflow-params`) — tanpa
 *    params pun tidak ada `POST …/run` dari proses desktop; dialog in-app dulu
 *    (`POST /api/tray/workflow-dialog`, BG-11 fix), window frameless
 *    (`openWindow`) atau thin client (`openPath`) hanya saat tidak ada window
 *    hidup (`delivered === 0`),
 * 5. normalisasi `LULLABY_THIN_CLIENT_OPEN_PATH` (hanya path internal),
 * 6. guard wiring `main.ts` + halaman panel web.
 */

function sampleGroups(): TrayWorkflowGroup[] {
  return [
    {
      projectId: "p1",
      name: "Alpha",
      workflows: [
        {
          projectId: "p1",
          slug: "release-checklist",
          name: "Release checklist",
          params: [{ name: "version", default: "1.0.0" }],
          requiresParams: true,
        },
        {
          projectId: "p1",
          slug: "new-workflow",
          name: "New workflow",
          params: [],
          requiresParams: false,
        },
      ],
    },
  ];
}

/** fetch pengganti yang menolak dipanggil (dipakai jalur dialog params). */
function rejectingFetch(): typeof fetch {
  const reject = () => Promise.reject(new Error("tidak boleh POST run sebelum params diisi"));
  return reject as unknown as typeof fetch;
}

/** Jawaban server "tidak ada window hidup" (tidak ada klien SSE). */
function noWindowFetch(calls: string[]): typeof fetch {
  return ((input: string | URL | Request) => {
    calls.push(String(input));
    return Promise.resolve(
      new Response(JSON.stringify({ ok: true, reqId: "req-1", delivered: 0 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as unknown as typeof fetch;
}

Deno.test("bg11: id item menu workflow di-encode dan di-parse", () => {
  const id = trayWorkflowMenuId({ projectId: "p1", slug: "release-checklist" });
  equal(id, "workflow::p1::release-checklist");
  equal(isTrayWorkflowMenuId(id), true);
  const parsed = parseTrayWorkflowMenuId(id);
  equal(parsed?.projectId, "p1");
  equal(parsed?.slug, "release-checklist");

  equal(parseTrayWorkflowMenuId("chat:p1:session-1"), null, "id chat bukan item workflow");
  equal(parseTrayWorkflowMenuId("sessions"), null);
  equal(parseTrayWorkflowMenuId("workflow::p1"), null, "tanpa slug ditolak");
  equal(parseTrayWorkflowMenuId("workflow::::slug"), null, "tanpa projectId ditolak");
  equal(isTrayWorkflowMenuId(null), false);

  // Slug dengan `::` tetap terurai karena pemisah pertama yang dipakai.
  const weird = parseTrayWorkflowMenuId("workflow::p1::a::b");
  equal(weird?.projectId, "p1");
  equal(weird?.slug, "a::b");
});

Deno.test("bg11: submenu Workflows menyusun item dari snapshot", () => {
  const items = trayWorkflowMenuItems(sampleGroups()) as {
    item: { label: string; id: string; enabled: boolean };
  }[];
  equal(items.length, 2);
  equal(items[0].item.id, "workflow::p1::release-checklist");
  equal(items[0].item.label, "Release checklist");
  equal(items[0].item.enabled, true);
  equal(items[1].item.id, "workflow::p1::new-workflow");

  const submenu = trayWorkflowSubmenu(sampleGroups()) as {
    submenu: { label: string; items: unknown[] };
  };
  equal(submenu.submenu.label, "Workflows");
  equal(submenu.submenu.items.length, 2);

  const empty = trayWorkflowMenuItems([]) as { item: { id: string; enabled: boolean } }[];
  equal(empty.length, 1, "daftar kosong tetap punya satu item");
  equal(empty[0].item.enabled, false);
  equal(empty[0].item.id, "no-workflows");

  const twoProjects: TrayWorkflowGroup[] = [
    ...sampleGroups(),
    {
      projectId: "p2",
      name: "Beta",
      workflows: [{
        projectId: "p2",
        slug: "new-workflow",
        name: "New workflow",
        params: [],
        requiresParams: false,
      }],
    },
  ];
  const multi = trayWorkflowMenuItems(twoProjects) as { item: { label: string } }[];
  ok(
    multi.some((row) => row.item.label.includes("· Beta")),
    "project kedua disebut di label supaya nama workflow tidak ambigu",
  );
});

Deno.test("bg11: path + URL run dan dialog params", () => {
  equal(
    trayWorkflowRunPath({ projectId: "p1", slug: "new-workflow" }),
    "/api/projects/p1/workflows/new-workflow/run",
  );
  const paramsPath = trayWorkflowParamsPath({ projectId: "p1", slug: "release-checklist" });
  ok(paramsPath.startsWith("/panel/workflow-params?"));
  ok(paramsPath.includes("projectId=p1"));
  ok(paramsPath.includes("slug=release-checklist"));

  equal(
    trayWorkflowRunUrl("http://127.0.0.1:7777/", { projectId: "p1", slug: "new-workflow" }),
    "http://127.0.0.1:7777/api/projects/p1/workflows/new-workflow/run",
  );
  equal(
    trayWorkflowParamsUrl("http://127.0.0.1:7777", { projectId: "p1", slug: "x" }),
    "http://127.0.0.1:7777/panel/workflow-params?projectId=p1&slug=x",
  );
  equal(trayWorkflowUrl("", "/x"), null);
  equal(trayWorkflowUrl(null, "/x"), null);
  equal(trayWorkflowUrl("ftp://127.0.0.1/", "/x"), null);
});

Deno.test("bg11: parseTrayWorkflowGroups tahan payload rusak", () => {
  equal(parseTrayWorkflowGroups(null).length, 0);
  equal(parseTrayWorkflowGroups({ groups: "x" }).length, 0);

  const groups = parseTrayWorkflowGroups({
    groups: [
      { projectId: "p1", name: "Alpha", workflows: [{ slug: "a", params: [{ name: "v" }] }] },
      { projectId: "p2", workflows: [{ slug: "" }, null] },
      { projectId: "", workflows: [{ slug: "b" }] },
      "bukan grup",
    ],
  });
  equal(groups.length, 1, "grup tanpa workflow valid dilewati");
  equal(groups[0].workflows[0].name, "a", "nama kosong jatuh ke slug");
  equal(groups[0].workflows[0].requiresParams, true, "jumlah param menang atas flag server");
  equal(findTrayWorkflowItem(groups, { projectId: "p1", slug: "a" })?.slug, "a");
  equal(findTrayWorkflowItem(groups, { projectId: "p1", slug: "zzz" }), null);
});

Deno.test("bg11: aksi menu selalu membuka dialog konfirmasi (tanpa params pun)", async () => {
  // Tidak ada window hidup (delivered: 0) → dialog dibuka di window baru.
  const calls: string[] = [];
  const fetchStub = noWindowFetch(calls);

  const opened: string[] = [];
  const handled = await handleTrayWorkflowAction("workflow::p1::new-workflow", {
    allowWindow: true,
  }, {
    groups: sampleGroups,
    target: () => ({ baseUrl: "http://127.0.0.1:7777/", token: "tok-123" }),
    fetch: fetchStub,
    openWindow: (url: string) => {
      opened.push(url);
      return true;
    },
  });

  equal(handled, true);
  equal(calls.length, 1, "hanya minta dialog in-app, tidak ada POST run");
  equal(calls[0], "http://127.0.0.1:7777/api/tray/workflow-dialog");
  ok(
    calls.every((url) => !url.includes("/run")),
    "workflow jalan setelah user menekan Jalankan, bukan dari menu tray",
  );
  equal(opened.length, 1);
  equal(
    opened[0],
    "http://127.0.0.1:7777/panel/workflow-params?projectId=p1&slug=new-workflow",
  );

  // Daemon: workflow tanpa params pun membuka dialog lewat thin client.
  const noParams: (string | undefined)[] = [];
  const daemonCalls: string[] = [];
  equal(
    await handleTrayWorkflowAction("workflow::p1::new-workflow", { allowWindow: false }, {
      groups: sampleGroups,
      target: () => ({ baseUrl: "http://127.0.0.1:7777/", token: "tok-123" }),
      fetch: noWindowFetch(daemonCalls),
      launchThinClient: (options) => {
        noParams.push(options?.openPath);
        return { pid: 4243 };
      },
    }),
    true,
  );
  equal(noParams[0], "/panel/workflow-params?projectId=p1&slug=new-workflow");
});

Deno.test("bg11: aksi menu ber-params → window frameless atau thin client", async () => {
  const opened: string[] = [];
  const deps = {
    groups: sampleGroups,
    target: () => ({ baseUrl: "http://127.0.0.1:7777/", token: "tok" }),
    fetch: rejectingFetch(),
    openWindow: (url: string) => {
      opened.push(url);
      return true;
    },
  };

  equal(
    await handleTrayWorkflowAction("workflow::p1::release-checklist", {
      allowWindow: true,
    }, deps),
    true,
  );
  equal(opened.length, 1);
  equal(
    opened[0],
    "http://127.0.0.1:7777/panel/workflow-params?projectId=p1&slug=release-checklist",
  );

  // Daemon: tidak boleh membuat window sendiri → thin client dengan openPath.
  const launched: (string | undefined)[] = [];
  equal(
    await handleTrayWorkflowAction("workflow::p1::release-checklist", {
      allowWindow: false,
    }, {
      ...deps,
      openWindow: () => {
        throw new Error("daemon tidak boleh membuat window");
      },
      launchThinClient: (options) => {
        launched.push(options?.openPath);
        return { pid: 4242 };
      },
    }),
    true,
  );
  equal(launched.length, 1);
  equal(launched[0], "/panel/workflow-params?projectId=p1&slug=release-checklist");

  // Tanpa launcher (mis. main.ts belum menyuntik) → aksi gagal, bukan melempar.
  equal(
    await handleTrayWorkflowAction("workflow::p1::release-checklist", {
      allowWindow: false,
    }, { ...deps, openWindow: () => false }),
    false,
  );

  equal(await handleTrayWorkflowAction("show", { allowWindow: true }, deps), false);
});

Deno.test("bg11: LULLABY_THIN_CLIENT_OPEN_PATH hanya untuk path internal", () => {
  equal(
    normalizeThinClientOpenPath("/panel/workflow-params?projectId=p1&slug=x"),
    "/panel/workflow-params?projectId=p1&slug=x",
  );
  equal(
    normalizeThinClientOpenPath("panel/sessions"),
    "/panel/sessions",
    "tanpa slash tetap path internal",
  );
  equal(normalizeThinClientOpenPath(""), null);
  equal(normalizeThinClientOpenPath(null), null);
  equal(normalizeThinClientOpenPath("http://evil.test/x"), null, "URL penuh ditolak");
  equal(normalizeThinClientOpenPath("//evil.test/x"), null, "protocol-relative ditolak");
  equal(normalizeThinClientOpenPath("/panel/../api/settings"), null, "traversal ditolak");
  equal(normalizeThinClientOpenPath("/panel/a b"), null, "whitespace ditolak");

  equal(THIN_CLIENT_OPEN_PATH_ENV, "LULLABY_THIN_CLIENT_OPEN_PATH");
  const env = thinClientOpenPathEnv("/panel/workflow-params?projectId=p1&slug=x");
  equal(env[THIN_CLIENT_OPEN_PATH_ENV], "/panel/workflow-params?projectId=p1&slug=x");
  equal(Object.keys(thinClientOpenPathEnv("http://evil.test")).length, 0);
});

Deno.test("bg11: wiring main.ts + halaman params + script patch window.ts", () => {
  const read = (path: string) => Deno.readTextFileSync(new URL(`../${path}`, import.meta.url));

  const main = read("main.ts");
  ok(
    main.includes("setTrayWorkflowThinClientLauncher(spawnDetachedThinClient)"),
    "daemon menyuntik launcher thin client untuk dialog params",
  );
  ok(main.includes("THIN_CLIENT_OPEN_PATH_ENV"), "thin client membaca env openPath");
  ok(main.includes("normalizeThinClientOpenPath"), "openPath dinormalisasi sebelum dipakai");
  ok(
    main.includes("if (!openPath && await requestOpenWindow(info))"),
    "thin client beralas openPath tidak boleh berhenti di 'fokus window lama'",
  );
  ok(
    main.includes(`win.bind("panelAction"`),
    "dialog params thin client bisa menutup window-nya sendiri",
  );

  const entry = read("web/src/main.tsx");
  ok(entry.includes("WorkflowParamsPanel"), "halaman /panel/workflow-params dirender");
  ok(entry.includes("/^\\/panel\\/workflow-params\\/?$/"), "route panel params dikenali");
  ok(
    entry.includes("<WorkflowDialogHost />"),
    "shell memasang host dialog workflow (BG-11 fix: dialog di window yang sudah terbuka)",
  );

  const panel = read("web/src/components/WorkflowParamsPanel.tsx");
  ok(panel.includes("WorkflowParamsDialog"), "dialog params dipakai ulang");
  ok(panel.includes("api.runWorkflow"), "run lewat endpoint yang sama dengan tab Workflows");
  ok(panel.includes("workflowName={entry?.name"), "nama workflow diteruskan ke dialog");

  const list = read("web/src/components/TrayWorkflowList.tsx");
  ok(!list.includes("run(entry, {})"), "panel tray tidak boleh run tanpa dialog");
  ok(list.includes("setDialog(entry);"), "panel tray selalu membuka dialog konfirmasi");

  ok(
    read("web/src/components/WorkflowParamsDialog.tsx").includes("confirmOnly"),
    "dialog jadi konfirmasi saat workflow tanpa params",
  );

  // Patch window.ts dijalankan lewat `deno task bg11:window` (berkas ±61 KB,
  // tidak bisa ditulis ulang dari chat) — script + helper-nya harus ada.
  ok(
    read("scripts/apply-bg11-window.ts").includes("trayWorkflowSubmenu(trayWorkflowSnapshot())"),
  );
});
