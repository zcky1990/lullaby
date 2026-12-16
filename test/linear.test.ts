import { equal, match, rejects } from "node:assert/strict";
import type { LinearConfig } from "../src/config/schema.ts";
import {
  createLinearIssue,
  getTicket,
  LINEAR_ENDPOINT,
  LinearError,
  listLinearIssues,
  listTickets,
  mapLinearPriority,
  mapLinearState,
  pickLinearState,
  testLinear,
  updateLinearIssueState,
} from "../src/integrations/linear.ts";

const CFG: LinearConfig = { apiKey: "lin_api_test_key", teamId: "team-uuid" };

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: { query?: string; variables?: Record<string, unknown> };
}

/** Fetch tiruan: merekam request Linear, tanpa jaringan. */
function installFetch(handler: (call: Captured) => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string"
      ? input
      : input instanceof URL
      ? input.toString()
      : input.url;
    const headers = Object.fromEntries(new Headers(init?.headers ?? {}).entries());
    let body: Captured["body"] = {};
    try {
      body = init?.body ? JSON.parse(String(init.body)) : {};
    } catch {
      body = {};
    }
    const call: Captured = {
      url,
      method: String(init?.method ?? "GET").toUpperCase(),
      headers,
      body,
    };
    calls.push(call);
    return Promise.resolve(handler(call));
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

const ISSUE_NODE = {
  id: "issue-1",
  identifier: "ENG-123",
  title: "Perbaiki board",
  url: "https://linear.app/acme/issue/ENG-123/perbaiki-board",
  priority: 2,
  priorityLabel: "High",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  state: { name: "In Progress", type: "started" },
  assignee: { name: "Ada Lovelace", email: "ada@example.com" },
  labels: { nodes: [{ name: "bug" }] },
};

Deno.test("linear: testLinear memakai GraphQL dan Authorization tanpa Bearer", async () => {
  const mock = installFetch(() => Response.json({ data: { viewer: { name: "Ada" } } }));
  try {
    const result = await testLinear(CFG);
    equal(result.ok, true);
    match(result.message, /Ada/);

    equal(mock.calls.length, 1);
    const call = mock.calls[0];
    equal(call.url, LINEAR_ENDPOINT);
    equal(call.method, "POST");
    equal(call.headers["authorization"], "lin_api_test_key");
    equal(call.headers["authorization"].startsWith("Bearer"), false);
    match(call.headers["content-type"], /application\/json/);
    match(call.body.query ?? "", /viewer/);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: testLinear menolak API key kosong tanpa memanggil jaringan", async () => {
  const mock = installFetch(() => Response.json({ data: {} }));
  try {
    const result = await testLinear({ apiKey: "" });
    equal(result.ok, false);
    match(result.message, /API key/);
    equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: mapping state Linear → kolom Kanban lokal", () => {
  equal(mapLinearState({ name: "Todo", type: "unstarted" }), "To Do");
  equal(mapLinearState({ name: "In Progress", type: "started" }), "In Progress");
  equal(mapLinearState({ name: "Done", type: "completed" }), "Done");
  equal(mapLinearState({ name: "Canceled", type: "canceled" }), "Backlog");
  equal(mapLinearState({ name: "Cancelled", type: "cancelled" }), "Backlog");
  equal(mapLinearState({ name: "Backlog", type: "backlog" }), "Backlog");
  // nama custom lebih spesifik daripada tipe Linear
  equal(mapLinearState({ name: "In Review", type: "started" }), "Test");
  equal(mapLinearState({ name: "QA", type: "started" }), "Test");
  // tipe tanpa nama yang dikenali → fallback tipe
  equal(mapLinearState({ name: "Triage", type: "triage" }), "Backlog");
  equal(mapLinearState(null), "Backlog");
});

Deno.test("linear: prioritas angka/label Linear → prioritas lokal", () => {
  equal(mapLinearPriority({ priority: 1 }), "Urgent");
  equal(mapLinearPriority({ priority: 2 }), "High");
  equal(mapLinearPriority({ priority: 3 }), "Medium");
  equal(mapLinearPriority({ priority: 4 }), "Low");
  equal(mapLinearPriority({ priority: 0, priorityLabel: "No priority" }), undefined);
  equal(mapLinearPriority({ priority: 1, priorityLabel: "Urgent" }), "Urgent");
});

Deno.test("linear: listLinearIssues memetakan issue + mengirim filter tim & cursor", async () => {
  const mock = installFetch(() =>
    Response.json({
      data: {
        issues: {
          nodes: [ISSUE_NODE],
          pageInfo: { hasNextPage: true, endCursor: "cursor-2" },
        },
      },
    })
  );
  try {
    const page = await listLinearIssues(CFG, ["team-uuid"], "cursor-1");
    equal(page.tickets.length, 1);
    const ticket = page.tickets[0];
    equal(ticket.key, "ENG-123");
    equal(ticket.summary, "Perbaiki board");
    equal(ticket.status, "In Progress");
    equal(ticket.assignee, "Ada Lovelace");
    equal(ticket.priority, "High");
    equal(ticket.source, "linear");
    equal(ticket.url, ISSUE_NODE.url);
    equal(page.nextCursor, "cursor-2");

    const variables = mock.calls[0].body.variables ?? {};
    equal(variables.first, 50);
    equal(variables.after, "cursor-1");
    equal(
      JSON.stringify(variables.filter),
      JSON.stringify({ team: { id: { in: ["team-uuid"] } } }),
    );
    match(mock.calls[0].body.query ?? "", /issues\(/);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: listTickets memfilter ke teamId dan berhenti saat halaman habis", async () => {
  const mock = installFetch(() =>
    Response.json({
      data: { issues: { nodes: [ISSUE_NODE], pageInfo: { hasNextPage: false, endCursor: null } } },
    })
  );
  try {
    const tickets = await listTickets(CFG);
    equal(tickets.length, 1);
    equal(mock.calls.length, 1);
    const variables = mock.calls[0].body.variables ?? {};
    equal(
      JSON.stringify(variables.filter),
      JSON.stringify({ team: { id: { in: ["team-uuid"] } } }),
    );
    equal(variables.after, undefined);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: getTicket membaca detail issue (labels + deskripsi)", async () => {
  const mock = installFetch(() =>
    Response.json({ data: { issue: { ...ISSUE_NODE, description: "Isi tiket" } } })
  );
  try {
    const ticket = await getTicket(CFG, "ENG-123");
    equal(ticket.key, "ENG-123");
    equal(ticket.description, "Isi tiket");
    equal(ticket.labels.join(","), "bug");
    equal(mock.calls[0].body.variables?.id, "ENG-123");
  } finally {
    mock.restore();
  }
});

Deno.test("linear: error HTTP 401 → testLinear gagal dengan status 401", async () => {
  const mock = installFetch(() => new Response("unauthorized", { status: 401 }));
  try {
    const result = await testLinear(CFG);
    equal(result.ok, false);
    equal(result.status, 401);
    match(result.message, /401/);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: error HTTP 403 → testLinear gagal dengan status 403", async () => {
  const mock = installFetch(() => new Response("forbidden", { status: 403 }));
  try {
    const result = await testLinear(CFG);
    equal(result.ok, false);
    equal(result.status, 403);
    match(result.message, /403/);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: error otentikasi GraphQL (HTTP 200) dipetakan ke 401", async () => {
  const mock = installFetch(() =>
    Response.json({
      errors: [
        { message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } },
      ],
    })
  );
  try {
    const result = await testLinear(CFG);
    equal(result.ok, false);
    equal(result.status, 401);
    match(result.message, /Authentication required/);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: error GraphQL tanpa kode izin → 400 dan listTickets melempar", async () => {
  const mock = installFetch(() =>
    Response.json({
      errors: [{ message: "Team not found", extensions: { code: "INVALID_INPUT" } }],
    })
  );
  try {
    await rejects(
      async () => await listTickets(CFG),
      (error: unknown) => error instanceof LinearError && error.status === 400,
    );
  } finally {
    mock.restore();
  }
});

Deno.test("linear: 403 saat listTickets → LinearError status 403", async () => {
  const mock = installFetch(() => new Response("forbidden", { status: 403 }));
  try {
    await rejects(
      async () => await listTickets(CFG),
      (error: unknown) => error instanceof LinearError && error.status === 403,
    );
  } finally {
    mock.restore();
  }
});

Deno.test("linear: createLinearIssue mengirim mutation issueCreate", async () => {
  const mock = installFetch(() =>
    Response.json({
      data: {
        issueCreate: {
          success: true,
          issue: { id: "issue-9", identifier: "ENG-9", url: "https://linear.app/acme/issue/ENG-9" },
        },
      },
    })
  );
  try {
    const created = await createLinearIssue(
      { ...CFG, projectId: "project-uuid" },
      {
        summary: "Tiket baru",
        description: "<p>Halo <b>dunia</b></p>",
        priority: "Urgent",
      },
    );
    equal(created.key, "ENG-9");
    equal(created.id, "issue-9");
    match(created.url, /ENG-9/);

    const call = mock.calls[0];
    match(call.body.query ?? "", /issueCreate/);
    const input = (call.body.variables?.input ?? {}) as Record<string, unknown>;
    equal(input.teamId, "team-uuid");
    equal(input.title, "Tiket baru");
    equal(input.priority, 1);
    equal(input.projectId, "project-uuid");
    equal(input.description, "Halo dunia");
  } finally {
    mock.restore();
  }
});

Deno.test("linear: createLinearIssue butuh teamId", async () => {
  const mock = installFetch(() => Response.json({ data: {} }));
  try {
    await rejects(
      async () => await createLinearIssue({ apiKey: "k" }, { summary: "x" }),
      (error: unknown) => error instanceof LinearError && error.status === 400,
    );
    equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

Deno.test("linear: updateLinearIssueState memilih state dari kolom kanonik", async () => {
  const states = [
    { id: "state-todo", name: "Todo", type: "unstarted" },
    { id: "state-progress", name: "In Progress", type: "started" },
    { id: "state-review", name: "In Review", type: "started" },
    { id: "state-done", name: "Done", type: "completed" },
    { id: "state-canceled", name: "Canceled", type: "canceled" },
  ];
  const mock = installFetch((call) => {
    if ((call.body.query ?? "").includes("team(id:")) {
      return Response.json({ data: { team: { id: "team-uuid", states: { nodes: states } } } });
    }
    return Response.json({ data: { issueUpdate: { success: true } } });
  });
  try {
    // "Test" tidak punya state bernama sama, jadi dipetakan ke "In Review"
    // (kolom kanonik Test) — bukan ke "In Progress".
    await updateLinearIssueState(CFG, "ENG-123", "Test");
    await updateLinearIssueState(CFG, "ENG-123", "Done");

    const updates = mock.calls.filter((call) => (call.body.query ?? "").includes("issueUpdate"));
    equal(updates.length, 2);
    equal((updates[0].body.variables?.input as { stateId?: string }).stateId, "state-review");
    equal((updates[1].body.variables?.input as { stateId?: string }).stateId, "state-done");
    equal(updates[1].body.variables?.id, "ENG-123");
  } finally {
    mock.restore();
  }
});

Deno.test("linear: pickLinearState mendahulukan nama persis lalu kolom kanonik", () => {
  const states = [
    { id: "a", name: "Todo", type: "unstarted" },
    { id: "b", name: "In Progress", type: "started" },
    { id: "c", name: "In Review", type: "started" },
    { id: "d", name: "Canceled", type: "canceled" },
  ];
  equal(pickLinearState(states, "In Progress")?.id, "b");
  equal(pickLinearState(states, "To Do")?.id, "a");
  equal(pickLinearState(states, "Test")?.id, "c");
  equal(pickLinearState(states, "Backlog")?.id, "d");
  equal(pickLinearState(states, "Done"), undefined);
});

Deno.test("linear: updateLinearIssueState melempar bila state target tidak ada", async () => {
  const mock = installFetch(() =>
    Response.json({
      data: {
        team: {
          id: "team-uuid",
          states: { nodes: [{ id: "a", name: "Done", type: "completed" }] },
        },
      },
    })
  );
  try {
    await rejects(
      async () => await updateLinearIssueState(CFG, "ENG-123", "Backlog"),
      /State Linear untuk/,
    );
  } finally {
    mock.restore();
  }
});
