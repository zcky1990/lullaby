import { deepEqual, equal, ok } from "node:assert/strict";
import { handleTrayWorkflowAction } from "../src/desktop/tray-workflow-actions.ts";
import type { TrayWorkflowGroup } from "../src/desktop/tray-workflows.ts";
import { subscribe } from "../src/server/bus.ts";
import { handleTrayWorkflowsRequest } from "../src/server/routes/tray-workflows.ts";
import { appToken } from "../src/server/session.ts";
import {
  consumeWorkflowDialog,
  pendingWorkflowDialogs,
  requestWorkflowDialog,
  resetTrayWorkflowDialogsForTest,
  WORKFLOW_DIALOG_EVENT,
  WORKFLOW_DIALOG_TTL_MS,
} from "../src/server/tray-workflow-dialog.ts";

/**
 * BG-11 (in-app dialog) — dialog konfirmasi workflow dari menu tray native
 * tampil di **window yang sudah terbuka**, bukan window/proses baru.
 *
 * Yang dikunci:
 * 1. pending in-memory: TTL `WORKFLOW_DIALOG_TTL_MS` + consume-once,
 * 2. permintaan dipublikasikan sebagai event SSE `workflow.dialog`
 *    (`{ reqId, projectId, slug }`), `delivered` = jumlah klien SSE,
 * 3. route `POST /api/tray/workflow-dialog` (+ `pending` / `consume`): auth,
 *    validasi `projectId` + `slug`, `delivered: 0` saat tidak ada window hidup,
 * 4. aksi menu: `delivered > 0` → **tidak ada** window/thin client baru dan
 *    tidak ada `POST …/run`; window yang ada diminta tampil
 *    (`/api/instance/open-window`); `delivered === 0` → fallback window/thin
 *    client seperti sebelumnya,
 * 5. guard wiring web: `WorkflowDialogHost` dipasang di shell (`main.tsx`) dan
 *    memakai `WorkflowParamsDialog` + `api.runWorkflow` + konsumsi permintaan.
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

const DIALOG_URL = "http://127.0.0.1/api/tray/workflow-dialog";
const PENDING_URL = `${DIALOG_URL}/pending`;
const CONSUME_URL = `${DIALOG_URL}/consume`;

Deno.test("bg11 dialog: pending punya TTL dan hanya bisa dikonsumsi sekali", () => {
  resetTrayWorkflowDialogsForTest();
  const createdAt = 1_000;
  const { reqId } = requestWorkflowDialog("p1", "release-checklist", createdAt);
  equal(typeof reqId, "string");
  ok(reqId.length > 0);

  equal(pendingWorkflowDialogs(createdAt).length, 1, "permintaan baru tersimpan");
  equal(
    pendingWorkflowDialogs(createdAt + WORKFLOW_DIALOG_TTL_MS - 1).length,
    1,
    "belum kedaluwarsa sebelum TTL",
  );
  equal(
    pendingWorkflowDialogs(createdAt + WORKFLOW_DIALOG_TTL_MS).length,
    0,
    "kedaluwarsa tepat setelah TTL",
  );

  // Consume-once: permintaan kedua untuk reqId yang sama ditolak.
  const second = requestWorkflowDialog("p1", "new-workflow", createdAt);
  equal(consumeWorkflowDialog(second.reqId), true);
  equal(consumeWorkflowDialog(second.reqId), false, "consume-once");
  equal(consumeWorkflowDialog(""), false);
  equal(consumeWorkflowDialog(null), false);
  equal(pendingWorkflowDialogs(createdAt).length, 0);
  resetTrayWorkflowDialogsForTest();
});

Deno.test("bg11 dialog: permintaan dikirim sebagai event SSE workflow.dialog", () => {
  resetTrayWorkflowDialogsForTest();
  const events: Array<{ type: string; payload?: unknown }> = [];
  const off = subscribe((data) => {
    events.push(JSON.parse(data) as { type: string; payload?: unknown });
  });
  try {
    const { reqId, delivered } = requestWorkflowDialog("p1", "release-checklist");
    equal(delivered > 0, true, "ada klien SSE → delivered > 0");
    const event = events.find((row) => row.type === WORKFLOW_DIALOG_EVENT);
    ok(event, "event workflow.dialog dikirim ke klien");
    deepEqual(event!.payload, { reqId, projectId: "p1", slug: "release-checklist" });
  } finally {
    off();
    resetTrayWorkflowDialogsForTest();
  }

  // Tanpa klien SSE (tidak ada window hidup) → delivered 0 = pemicu fallback.
  const noClients = requestWorkflowDialog("p1", "new-workflow");
  equal(noClients.delivered, 0, "tidak ada window hidup");
  resetTrayWorkflowDialogsForTest();
});

Deno.test("bg11 dialog: route POST + auth + validasi + pending/consume", async () => {
  resetTrayWorkflowDialogsForTest();
  const token = appToken();
  const authHeaders = { "x-app-token": token, "content-type": "application/json" };

  equal(
    await handleTrayWorkflowsRequest(new Request("http://127.0.0.1/api/health")),
    null,
    "path lain tidak ditangani handler ini",
  );

  const wrongMethod = await handleTrayWorkflowsRequest(new Request(DIALOG_URL));
  equal(wrongMethod?.status, 405, "hanya POST");

  const unauthorized = await handleTrayWorkflowsRequest(
    new Request(DIALOG_URL, {
      method: "POST",
      body: JSON.stringify({ projectId: "p1", slug: "new-workflow" }),
    }),
  );
  equal(unauthorized?.status, 401, "wajib auth (cookie / x-app-token)");

  const invalid = await handleTrayWorkflowsRequest(
    new Request(DIALOG_URL, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ projectId: "p1" }),
    }),
  );
  equal(invalid?.status, 400, "projectId + slug wajib diisi");

  const created = await handleTrayWorkflowsRequest(
    new Request(DIALOG_URL, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ projectId: "p1", slug: "new-workflow" }),
    }),
  );
  equal(created?.status, 200);
  const body = await created!.json() as { ok: boolean; reqId: string; delivered: number };
  equal(body.ok, true);
  ok(body.reqId.length > 0);
  equal(body.delivered, 0, "tanpa klien SSE → pemanggil memakai fallback window");

  const pending = await handleTrayWorkflowsRequest(
    new Request(PENDING_URL, { headers: authHeaders }),
  );
  equal(pending?.status, 200);
  const pendingBody = await pending!.json() as {
    requests: { reqId: string; projectId: string; slug: string }[];
  };
  equal(pendingBody.requests.length, 1);
  equal(pendingBody.requests[0].reqId, body.reqId);
  equal(pendingBody.requests[0].slug, "new-workflow");

  const consumed = await handleTrayWorkflowsRequest(
    new Request(CONSUME_URL, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ reqId: body.reqId }),
    }),
  );
  const consumedBody = await consumed!.json() as { ok: boolean; consumed: boolean };
  equal(consumedBody.consumed, true);

  const again = await handleTrayWorkflowsRequest(
    new Request(CONSUME_URL, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ reqId: body.reqId }),
    }),
  );
  equal((await again!.json() as { consumed: boolean }).consumed, false, "consume-once");

  equal(
    (await handleTrayWorkflowsRequest(new Request(PENDING_URL)))?.status,
    401,
    "pending pun wajib auth",
  );
  resetTrayWorkflowDialogsForTest();
});

Deno.test("bg11 dialog: aksi menu minta dialog in-app saat ada window hidup", async () => {
  const calls: { url: string; method: string }[] = [];
  const fetchStub = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: (init?.method ?? "GET").toUpperCase() });
    if (url.endsWith("/api/tray/workflow-dialog")) {
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, reqId: "req-1", delivered: 2 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }
    return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  }) as unknown as typeof fetch;

  const opened: string[] = [];
  const launched: (string | undefined)[] = [];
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
    launchThinClient: (options) => {
      launched.push(options?.openPath);
      return { pid: 4242 };
    },
  });

  equal(handled, true);
  equal(opened.length, 0, "dialog in-app: tidak ada window baru");
  equal(launched.length, 0, "dialog in-app: tidak ada thin client baru");
  equal(calls[0].url, "http://127.0.0.1:7777/api/tray/workflow-dialog");
  equal(calls[0].method, "POST");
  ok(
    calls.some((row) => row.url.endsWith("/api/instance/open-window") && row.method === "POST"),
    "window yang sudah ada diminta tampil (BG-3)",
  );
  ok(
    calls.every((row) => !row.url.includes("/run")),
    "tidak ada POST run: workflow jalan setelah user menekan Jalankan",
  );

  // Daemon: `allowWindow: false` pun tidak spawn thin client selama ada window hidup.
  const daemonCalls: string[] = [];
  const daemonLaunched: (string | undefined)[] = [];
  equal(
    await handleTrayWorkflowAction("workflow::p1::release-checklist", {
      allowWindow: false,
    }, {
      groups: sampleGroups,
      target: () => ({ baseUrl: "http://127.0.0.1:7777/", token: "tok-123" }),
      fetch: ((input: string | URL | Request) => {
        const url = String(input);
        daemonCalls.push(url);
        if (url.endsWith("/api/tray/workflow-dialog")) {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, reqId: "req-2", delivered: 1 }), {
              status: 200,
            }),
          );
        }
        return Promise.resolve(new Response("{}", { status: 200 }));
      }) as unknown as typeof fetch,
      openWindow: () => {
        throw new Error("daemon tidak boleh membuat window");
      },
      launchThinClient: (options) => {
        daemonLaunched.push(options?.openPath);
        return { pid: 4243 };
      },
    }),
    true,
  );
  equal(daemonLaunched.length, 0, "daemon pun memakai dialog in-app bila ada window hidup");
  ok(daemonCalls.some((url) => url.endsWith("/api/tray/workflow-dialog")));
});

Deno.test("bg11 dialog: tanpa window hidup aksi jatuh ke window/thin client", async () => {
  const fetchStub = ((input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/api/tray/workflow-dialog")) {
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, reqId: "req-3", delivered: 0 }), { status: 200 }),
      );
    }
    return Promise.resolve(new Response("{}", { status: 200 }));
  }) as unknown as typeof fetch;

  const opened: string[] = [];
  equal(
    await handleTrayWorkflowAction("workflow::p1::new-workflow", { allowWindow: true }, {
      groups: sampleGroups,
      target: () => ({ baseUrl: "http://127.0.0.1:7777/", token: "tok" }),
      fetch: fetchStub,
      openWindow: (url: string) => {
        opened.push(url);
        return true;
      },
    }),
    true,
  );
  equal(opened.length, 1, "delivered 0 → window frameless seperti sebelumnya");
  equal(
    opened[0],
    "http://127.0.0.1:7777/panel/workflow-params?projectId=p1&slug=new-workflow",
  );
});

Deno.test("bg11 dialog: guard wiring host dialog di shell + pemakaian endpoint", () => {
  const read = (path: string) => Deno.readTextFileSync(new URL(`../${path}`, import.meta.url));

  const entry = read("web/src/main.tsx");
  ok(entry.includes("<WorkflowDialogHost />"), "host dialog dipasang di shell");
  ok(
    entry.includes("WorkflowDialogHost"),
    "host dialog di-import main.tsx",
  );

  const host = read("web/src/components/WorkflowDialogHost.tsx");
  ok(
    host.includes("useEventSubscription"),
    "host berlangganan event SSE workflow.dialog",
  );
  ok(host.includes("workflowDialogFromEvent"), "payload event divalidasi");
  ok(host.includes("loadPendingWorkflowDialogs"), "permintaan yang belum ditangani ikut dibaca");
  ok(host.includes("consumeWorkflowDialog"), "permintaan dikonsumsi setelah dijalankan/ditutup");
  ok(host.includes("WorkflowParamsDialog"), "dialog yang sama dengan tab Workflows dipakai ulang");
  ok(host.includes("api.runWorkflow"), "run lewat endpoint yang sama");

  const lib = read("web/src/lib/tray-workflows.ts");
  ok(lib.includes("parseWorkflowDialogRequests"), "parser pending jawaban server");
  ok(lib.includes("workflowDialogFromEvent"), "parser payload SSE");
  ok(lib.includes("/api/tray/workflow-dialog/pending"), "endpoint pending dipakai");
  ok(lib.includes("/api/tray/workflow-dialog/consume"), "endpoint consume dipakai");

  const route = read("src/server/routes/tray-workflows.ts");
  ok(route.includes("/api/tray/workflow-dialog"), "route dialog terdaftar");
  ok(route.includes("/api/tray/workflow-dialog/pending"), "route pending terdaftar");
  ok(route.includes("/api/tray/workflow-dialog/consume"), "route consume terdaftar");

  const server = read("src/server/tray-workflow-dialog.ts");
  ok(server.includes("WORKFLOW_DIALOG_TTL_MS"), "TTL permintaan ada");
  ok(server.includes("WORKFLOW_DIALOG_EVENT"), "nama event SSE ada");
});
