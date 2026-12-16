/**
 * PROD-6 (LOCAL-4D2FF6): guard sambungan provider tiket **Linear**.
 *
 * `test/linear.test.ts` sudah menguji klien GraphQL-nya (query, mapping state,
 * error 401/403). File ini menjaga sambungan ke sisa aplikasi supaya provider
 * Linear tidak diam-diam hilang saat refactor:
 * - schema: `kind: "linear"` + `apiKey` / `teamId` / `projectId?`,
 * - `testIntegration` → `POST https://api.linear.app/graphql` tanpa `Bearer`,
 * - tool chat: `sync_ticket` / `transition_ticket` menawarkan `linear`,
 * - route ticket + tool ticket memakai klien Linear,
 * - UI: form integrasi + label/badge provider.
 */
import { equal, match } from "node:assert/strict";
import {
  IntegrationKind,
  type LinearConfig,
  parseIntegrationConfig,
  SingletonKind,
  TicketProvider,
} from "../src/config/schema.ts";
import { closeDb } from "../src/db/db.ts";
import { testIntegration } from "../src/integrations/index.ts";
import { LINEAR_ENDPOINT } from "../src/integrations/linear.ts";
import { CHAT_TOOL_CATALOG, toolsFor } from "../src/server/chat/tools.ts";

const dataDir = await Deno.makeTempDir({ prefix: "lullaby-linear-wiring-" });
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const ROOT = new URL("../", import.meta.url);

/** Baca sumber relatif root project (guard wiring, tanpa jaringan/DB). */
function source(path: string): string {
  return Deno.readTextFileSync(new URL(path, ROOT));
}

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: { query?: string; variables?: Record<string, unknown> };
}

/** Fetch tiruan: rekam request Linear tanpa jaringan. */
function installFetch(handler: () => Response) {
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
    calls.push({ url, headers, body });
    return Promise.resolve(handler());
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

Deno.test("linear wiring: schema menerima kind + field Linear", () => {
  equal(IntegrationKind.safeParse("linear").success, true);
  equal(SingletonKind.safeParse("linear").success, true);
  equal(TicketProvider.safeParse("linear").success, true);

  // Semua field opsional: form boleh menyimpan sebagian dulu.
  equal(parseIntegrationConfig("linear", {}).success, true);

  const parsed = parseIntegrationConfig("linear", {
    apiKey: "lin_api_x",
    teamId: "team-uuid",
    projectId: "",
  });
  equal(parsed.success, true);
  if (parsed.success) {
    const cfg = parsed.data as unknown as LinearConfig;
    equal(cfg.apiKey, "lin_api_x");
    equal(cfg.teamId, "team-uuid");
    equal(cfg.projectId, undefined);
  }
});

Deno.test("linear wiring: testIntegration memanggil GraphQL tanpa Bearer", async () => {
  const mock = installFetch(() => Response.json({ data: { viewer: { name: "Ada" } } }));
  try {
    const result = await testIntegration({
      kind: "linear",
      mode: "api",
      config: { apiKey: "lin_api_wiring", teamId: "team-uuid" },
    });
    equal(result.ok, true);
    match(result.message, /Ada/);

    equal(mock.calls.length, 1);
    const call = mock.calls[0];
    equal(call.url, LINEAR_ENDPOINT);
    equal(call.headers["authorization"], "lin_api_wiring");
    equal(call.headers["authorization"].startsWith("Bearer"), false);
    match(call.body.query ?? "", /viewer/);
  } finally {
    mock.restore();
  }
});

Deno.test("linear wiring: 403 dari Linear dilaporkan sebagai gagal", async () => {
  const mock = installFetch(() => new Response("forbidden", { status: 403 }));
  try {
    const result = await testIntegration({
      kind: "linear",
      mode: "api",
      config: { apiKey: "lin_api_wiring" },
    });
    equal(result.ok, false);
    equal(result.status, 403);
    match(result.message, /403/);
  } finally {
    mock.restore();
  }
});

Deno.test("linear wiring: tool chat menawarkan provider linear", () => {
  const build = toolsFor(null, "build", false);

  const sync = build.find((item) => item.name === "sync_ticket");
  equal(Boolean(sync), true, "sync_ticket");
  const syncParams = (sync?.parameters ?? {}) as {
    properties?: Record<string, { enum?: string[] }>;
  };
  equal(syncParams.properties?.provider?.enum?.includes("linear"), true, "sync_ticket.provider");

  const transition = build.find((item) => item.name === "transition_ticket");
  equal(Boolean(transition), true, "transition_ticket");
  const transitionParams = (transition?.parameters ?? {}) as {
    properties?: Record<string, { enum?: string[] }>;
  };
  equal(
    transitionParams.properties?.source?.enum?.includes("linear"),
    true,
    "transition_ticket.source",
  );

  const catalog = CHAT_TOOL_CATALOG.find((item) => item.name === "sync_ticket");
  match(catalog?.description ?? "", /Linear/);
});

Deno.test("linear wiring: route + tool tiket memakai klien Linear", () => {
  const router = source("src/server/router.ts");
  // GET /tickets (sumber eksternal) + create/transition issue Linear.
  match(router, /listLinearTickets\(/);
  match(router, /createLinearIssue\(/);
  match(router, /integrationContext\(projectId,\s*"linear"\)/);

  const ticketTools = source("src/server/chat/ticket-tools.ts");
  equal(ticketTools.includes("listLinearTickets("), true, "listLinearTickets");
  equal(ticketTools.includes("getLinearTicket("), true, "getLinearTicket");
  equal(ticketTools.includes("createLinearIssue("), true, "createLinearIssue");
  equal(ticketTools.includes("updateLinearIssueState("), true, "updateLinearIssueState");
});

Deno.test("linear wiring: UI punya opsi, label, dan badge Linear", () => {
  const form = source("web/src/lib/integrations.ts");
  match(form, /kind: "linear"/);
  match(form, /key: "apiKey"/);
  match(form, /key: "teamId"/);
  match(form, /key: "projectId"/);

  const board = source("web/src/lib/ticket-board.ts");
  match(board, /"Linear"/);
  match(board, /export function providerLabel/);

  const panel = source("web/src/components/tickets/TicketPanel.tsx");
  match(panel, /providerLabel\(provider\)/);

  const detail = source("web/src/components/tickets/TicketDetailDialog.tsx");
  match(detail, /ticketSource === "linear"/);
});

Deno.test({
  name: "linear wiring: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
