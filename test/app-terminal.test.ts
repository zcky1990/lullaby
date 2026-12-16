import { equal, ok } from "node:assert/strict";

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
db.closeDb();
const { closeDb } = db;

const { handleAppTerminalRequest } = await import("../src/server/routes/app-terminal.ts");
const { readAppTerminalEnabled, writeAppTerminalEnabled } = await import(
  "../src/server/app-terminal-settings.ts"
);
const { appToken } = await import("../src/server/session.ts");
const { appTerminalCwd } = await import("../src/core/paths.ts");
const { closeAllTerminalSessions, createTerminalSession, getTerminalSession } = await import(
  "../src/server/terminal-sessions.ts"
);

function authed(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  headers.set("x-app-token", appToken());
  return new Request(`http://127.0.0.1:9999${path}`, { ...init, headers });
}

function putJson(path: string, body: unknown): Request {
  return authed(path, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function appSessionFixture(cwd: string) {
  return createTerminalSession({
    workspace: cwd,
    scope: "app",
    shell: "/bin/zsh",
    shellKind: "zsh",
    cols: 80,
    rows: 24,
  });
}

Deno.test("app terminal: default mati dan endpoint sesi ditolak 403", async () => {
  closeAllTerminalSessions();
  equal(await readAppTerminalEnabled(), false);

  const res = await handleAppTerminalRequest(authed("/api/app-terminals"));
  equal(res?.status, 403);
  const body = await res!.json();
  equal(body.error, "app_terminal_disabled");

  const ws = await handleAppTerminalRequest(authed("/api/app-terminal"));
  equal(ws?.status, 403, "websocket ikut ditolak selama sakelar mati");
});

Deno.test("app terminal: sakelar GET/PUT /api/settings/app-terminal", async () => {
  const before = await handleAppTerminalRequest(authed("/api/settings/app-terminal"));
  equal(before?.status, 200);
  equal((await before!.json()).enabled, false);

  const enabled = await handleAppTerminalRequest(
    putJson("/api/settings/app-terminal", { enabled: true }),
  );
  equal(enabled?.status, 200);
  const enabledBody = await enabled!.json();
  equal(enabledBody.enabled, true);
  equal(enabledBody.cwd, appTerminalCwd());
  equal(await readAppTerminalEnabled(), true);

  const after = await handleAppTerminalRequest(authed("/api/settings/app-terminal"));
  equal((await after!.json()).enabled, true);

  const invalid = await handleAppTerminalRequest(
    putJson("/api/settings/app-terminal", { enabled: "ya" }),
  );
  equal(invalid?.status, 400, "payload salah ditolak Zod");

  const disabled = await handleAppTerminalRequest(
    putJson("/api/settings/app-terminal", { enabled: false }),
  );
  equal((await disabled!.json()).enabled, false);
  equal(await readAppTerminalEnabled(), false);
});

Deno.test("app terminal: tanpa token → 401, path lain → null", async () => {
  const unauthorized = await handleAppTerminalRequest(
    new Request("http://127.0.0.1:9999/api/app-terminals"),
  );
  equal(unauthorized?.status, 401);

  const other = await handleAppTerminalRequest(authed("/api/projects/p1/terminals"));
  equal(other, null, "path project tidak boleh ditelan modul ini");
});

Deno.test("app terminal: upgrade non-WebSocket ditolak 400 saat sakelar aktif", async () => {
  await writeAppTerminalEnabled(true);
  const res = await handleAppTerminalRequest(authed("/api/app-terminal"));
  equal(res?.status, 400);
  ok((await res!.text()).includes("WebSocket upgrade required"));
  await writeAppTerminalEnabled(false);
});

Deno.test("app terminal: hanya sesi ber-scope app yang terdaftar & bisa di-kill", async () => {
  closeAllTerminalSessions();
  await writeAppTerminalEnabled(true);
  const cwd = appTerminalCwd();
  const projectSession = createTerminalSession({
    workspace: cwd,
    shell: "/bin/zsh",
    shellKind: "zsh",
    cols: 80,
    rows: 24,
  });
  const appSession = appSessionFixture(cwd);
  equal(projectSession.scope, "project", "default scope tetap project");

  const list = await handleAppTerminalRequest(authed("/api/app-terminals"));
  equal(list?.status, 200);
  const body = await list!.json();
  equal(body.enabled, true);
  equal(body.sessions.length, 1);
  equal(body.sessions[0].id, appSession.id);
  equal(body.sessions[0].scope, "app");

  const projectKill = await handleAppTerminalRequest(
    authed(`/api/app-terminals/${projectSession.id}`, { method: "DELETE" }),
  );
  equal(projectKill?.status, 404, "sesi project tidak bisa di-kill lewat endpoint aplikasi");

  const kill = await handleAppTerminalRequest(
    authed(`/api/app-terminals/${appSession.id}`, { method: "DELETE" }),
  );
  equal(kill?.status, 200);
  equal((await kill!.json()).ok, true);

  await writeAppTerminalEnabled(false);
  closeAllTerminalSessions();
});

Deno.test("app terminal: mematikan sakelar menutup sesi aplikasi yang masih hidup", async () => {
  closeAllTerminalSessions();
  await writeAppTerminalEnabled(true);
  const session = appSessionFixture(appTerminalCwd());

  const off = await handleAppTerminalRequest(
    putJson("/api/settings/app-terminal", { enabled: false }),
  );
  equal(off?.status, 200);
  equal((await off!.json()).enabled, false);
  equal(getTerminalSession(session.id), undefined, "PTY sesi aplikasi ikut ditutup");

  const list = await handleAppTerminalRequest(authed("/api/app-terminals"));
  equal(list?.status, 403, "endpoint sesi kembali 403 setelah sakelar mati");
  closeAllTerminalSessions();
});

Deno.test({
  name: "app terminal: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeAllTerminalSessions();
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
