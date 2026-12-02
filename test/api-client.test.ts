/**
 * Test Menu API (LOCAL-C2E9B7).
 *
 * Tidak ada network eksternal: server HTTP lokal (127.0.0.1) dipakai untuk
 * `send`, dan semua operasi git memakai temp repo. Test git di-skip bila
 * binary `git` tidak tersedia.
 */
import { equal, rejects, throws } from "node:assert/strict";
import { join } from "node:path";

const dataDir = await Deno.makeTempDir({ prefix: "lullaby-api-" });
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const { resolveWithinRoot } = await import("../src/fs/paths-root.ts");
const gitWorktree = await import("../src/integrations/git-worktree.ts");
const db = await import("../src/db/db.ts");
const { ensureApiClientTables } = await import("../src/db/api-client.ts");
const local = await import("../src/server/api-client/store-local.ts");
const gitStore = await import("../src/server/api-client/store-git.ts");
const { ApiClientError } = await import("../src/server/api-client/types.ts");
const send = await import("../src/server/api-client/send.ts");
const setup = await import("../src/server/api-client/setup.ts");
const postman = await import("../src/server/api-client/import-postman.ts");

const { createProject, closeDb } = db;
await ensureApiClientTables();

async function hasGit(): Promise<boolean> {
  try {
    const result = await new Deno.Command("git", { args: ["--version"], stdout: "null" })
      .output();
    return result.code === 0;
  } catch {
    return false;
  }
}

const GIT = await hasGit();

async function newProject(name: string, workspacePath?: string) {
  return await createProject({
    id: crypto.randomUUID(),
    name,
    workspacePath,
  });
}

function fakeGitCollection(worktreePath: string) {
  return {
    id: crypto.randomUUID(),
    projectId: "p",
    name: "Git API",
    slug: "git-api",
    storage: "git" as const,
    repoRoot: null,
    worktreePath,
    branch: "api/git-api",
    baseRef: "HEAD",
    lastCommit: null,
    remoteUrl: null,
    allowLocalhost: false,
    createdAt: "",
    updatedAt: "",
  };
}

// ---------------------------------------------------------------------------
// FS ber-root
// ---------------------------------------------------------------------------

Deno.test("api: resolveWithinRoot menolak path escape", async () => {
  const root = await Deno.makeTempDir({ prefix: "api-root-" });
  await Deno.writeTextFile(join(root, "ok.json"), "{}");
  equal(resolveWithinRoot(root, "ok.json") !== null, true);
  equal(resolveWithinRoot(root, "../x"), null);
  equal(resolveWithinRoot(root, "sub/../../x"), null);

  // Symlink keluar root ditolak.
  const outside = await Deno.makeTempDir({ prefix: "api-outside-" });
  try {
    await Deno.symlink(outside, join(root, "link"));
    equal(resolveWithinRoot(root, "link/secret.json"), null);
  } catch {
    // symlink tidak didukung (Windows non-admin) — bagian ini dilewati.
  }
  await Deno.remove(root, { recursive: true });
  await Deno.remove(outside, { recursive: true });
});

// ---------------------------------------------------------------------------
// store-local
// ---------------------------------------------------------------------------

Deno.test("api: store-local CRUD, slug unik, cascade, secret ter-mask", async () => {
  const project = await newProject("Local API");
  const collection = await local.createCollection(project.id, {
    name: "Demo",
    storage: "local",
    allowLocalhost: false,
  });
  equal(collection.storage, "local");
  equal((await local.listCollections(project.id)).length, 1);

  const created = await local.createRequest(collection.id, {
    name: "Get user",
    folder: "",
    method: "GET",
    url: "{{baseUrl}}/users/1",
    headers: [],
    query: [],
    body: { mode: "none", raw: "" },
    auth: { type: "none", in: "header" },
    docs: "",
  });
  equal(created.slug, "get-user");

  // Slug duplikat → suffix, bukan error.
  const duplicate = await local.createRequest(collection.id, {
    name: "Get user",
    folder: "",
    method: "GET",
    url: "",
    headers: [],
    query: [],
    body: { mode: "none", raw: "" },
    auth: { type: "none", in: "header" },
    docs: "",
  });
  equal(duplicate.slug, "get-user-2");

  // Slug invalid ditolak.
  await rejects(
    () =>
      local.createRequest(collection.id, {
        name: "Bad",
        folder: "",
        slug: "bad slug!",
        method: "GET",
        url: "",
        headers: [],
        query: [],
        body: { mode: "none", raw: "" },
        auth: { type: "none", in: "header" },
        docs: "",
      }),
    /Slug/,
  );

  await local.updateRequest(collection.id, created.slug, { name: "Get user (v2)" });
  equal((await local.getRequest(collection.id, created.slug)).name, "Get user (v2)");

  // Environment dengan secret: read dimask, nilai asli tetap bisa dipakai send.
  const saved = await local.saveEnvironments(collection.id, [{
    name: "dev",
    isDefault: true,
    variables: [
      { key: "baseUrl", value: "https://example.com", enabled: true, secret: false },
      { key: "token", value: "super-secret", enabled: true, secret: true },
    ],
  }]);
  const secretVar = saved[0].variables.find((variable) => variable.key === "token")!;
  equal(secretVar.value, "");
  equal(secretVar.hasValue, true);
  equal((await local.resolveVariables(collection.id, "dev")).token, "super-secret");

  // Secret tetap terenkripsi di SQLite: nilai mentah tidak muncul di kolom JSON.
  const stored = await db.getDb().then((handle) =>
    handle.prepare("SELECT variables FROM api_environments WHERE collection_id = ?")
      .get(collection.id) as { variables: string }
  );
  equal(stored.variables.includes("super-secret"), false);
  equal(stored.variables.includes("enc:v1:"), true);

  await local.deleteCollection(project.id, collection.id);
  equal((await local.listRequests(collection.id)).length, 0);
  equal((await local.getEnvironments(collection.id)).length, 0);
});

// ---------------------------------------------------------------------------
// store-git
// ---------------------------------------------------------------------------

Deno.test("api: store-git CRUD, konflik rev, tanpa nilai secret di file", async () => {
  const root = await Deno.makeTempDir({ prefix: "api-worktree-" });
  const collection = fakeGitCollection(root);
  await gitStore.writeScaffold(root, { name: "Git API", version: 1, folders: [] });

  const created = await gitStore.createRequest(collection, {
    name: "Get user",
    folder: "team",
    method: "GET",
    url: "{{baseUrl}}/users/{{id}}",
    headers: [],
    query: [],
    body: { mode: "json", raw: '{"a":1}' },
    auth: { type: "bearer", token: "{{token}}", in: "header" },
    docs: "",
  });
  equal(created.slug, "team/get-user");
  equal(created.folder, "team");

  const listed = await gitStore.listRequests(collection);
  equal(listed.some((request) => request.slug === "team/get-user"), true);

  // Revisi basi → conflict + payload terbaru.
  const error = await gitStore.updateRequest(collection, created.slug, {
    name: "Renamed",
    rev: "stale",
  }).catch((error) => error);
  equal(error instanceof ApiClientError, true);
  equal(error.code, "conflict");
  equal(error.details.latest.name, "Get user");

  await gitStore.updateRequest(collection, created.slug, {
    name: "Get user",
    rev: created.rev,
    url: "{{baseUrl}}/users/2",
  });
  equal((await gitStore.getRequest(collection, created.slug)).url, "{{baseUrl}}/users/2");

  // Secret tidak pernah ditulis ke file worktree.
  const environment = await gitStore.saveEnvironments(collection, [{
    name: "dev",
    isDefault: true,
    variables: [
      { key: "baseUrl", value: "https://example.com", enabled: true, secret: false },
      { key: "token", value: "super-secret", enabled: true, secret: true },
    ],
  }]);
  equal(environment[0].variables.some((variable) => variable.key === "token"), false);

  for await (const entry of Deno.readDir(root)) {
    void entry;
  }
  const files = await listAll(root);
  for (const file of files) {
    const content = await Deno.readTextFile(file);
    equal(content.includes("super-secret"), false, `nilai secret bocor di ${file}`);
  }
  equal(files.some((file) => file.endsWith(".local.json")), true);
  equal((await Deno.readTextFile(join(root, ".gitignore"))).includes("*.local.json"), true);

  // File rusak ditandai invalid, tidak menjatuhkan loader.
  await Deno.writeTextFile(join(root, "broken.json"), "{not json");
  const withBroken = await gitStore.listRequests(collection);
  equal(withBroken.some((request) => request.slug === "broken" && request.invalid), true);

  // Path escape ditolak.
  await rejects(() => gitStore.getRequest(collection, "../etc/passwd"), /tidak valid/);

  await gitStore.deleteRequest(collection, "broken");
  await Deno.remove(root, { recursive: true });
});

/** Server lokal di port acak (port 0 tidak selalu tersedia di sandbox CI). */
function serveOnFreePort(
  handler: (req: Request) => Response | Promise<Response>,
): Deno.HttpServer<Deno.NetAddr> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    try {
      return Deno.serve({ hostname: "127.0.0.1", port, onListen: () => {} }, handler);
    } catch (error) {
      if (!/Address already in use|AddrInUse/.test(String(error))) throw error;
    }
  }
  throw new Error("Tidak ada port lokal yang bebas untuk test.");
}

async function listAll(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(join(root, rel))) {
    if (entry.name === ".git") continue;
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory) out.push(...await listAll(root, path));
    else out.push(join(root, path));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Guard SSRF + send
// ---------------------------------------------------------------------------

Deno.test("api: guard URL menolak skema non-http dan target lokal", () => {
  for (const url of ["ftp://example.com", "file:///etc/passwd", "javascript:alert(1)"]) {
    throws(
      () => send.assertUrlAllowed(url, { allowLocalhost: false }),
      /Skema URL|URL tidak valid/,
    );
  }
  for (
    const url of [
      "http://127.0.0.1:9999",
      "http://[::1]:9999",
      "http://169.254.169.254/latest/meta-data",
      "http://192.168.1.1",
      "http://10.1.2.3",
      "http://foo.local",
    ]
  ) {
    throws(() => send.assertUrlAllowed(url, { allowLocalhost: false }), /diblok/);
  }
  equal(
    send.assertUrlAllowed("http://127.0.0.1:9999", { allowLocalhost: true }).hostname,
    "127.0.0.1",
  );
  equal(
    send.assertUrlAllowed("https://example.com/api", { allowLocalhost: false }).hostname,
    "example.com",
  );

  // Host aplikasi sendiri tetap diblok walau allowLocalhost=true.
  send.appAddressForTest({ hostname: "127.0.0.1", port: 4599 });
  throws(() =>
    send.assertUrlAllowed("http://127.0.0.1:4599/api/health", {
      allowLocalhost: true,
    }), /aplikasi ini sendiri/);
  send.appAddressForTest(null);
});

Deno.test("api: send memotong body 3 MB, timeout 504, cookie app tidak diteruskan", async () => {
  const seen: Array<Record<string, string>> = [];
  const big = "x".repeat(3 * 1024 * 1024);
  const handler = (req: Request): Response | Promise<Response> => {
    seen.push(Object.fromEntries(req.headers.entries()));
    const url = new URL(req.url);
    if (url.pathname === "/slow") {
      return new Promise<Response>((resolve) => {
        setTimeout(() => resolve(new Response("late")), 1500);
      });
    }
    if (url.pathname === "/big") {
      return new Response(big, { headers: { "content-type": "text/plain" } });
    }
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json" },
    });
  };
  const server = serveOnFreePort(handler);
  const port = (server.addr as Deno.NetAddr).port;

  const base = {
    method: "POST" as const,
    headers: [{ key: "cookie", value: "app_token=rahasia", enabled: true, secret: false }],
    query: [],
    body: { mode: "json" as const, raw: '{"a":1}' },
    auth: { type: "none" as const, in: "header" as const },
    timeoutMs: 5000,
  };

  const ok = await send.sendApiRequest({
    ...base,
    url: `http://127.0.0.1:${port}/ok`,
  }, { allowLocalhost: true, variables: {} });
  equal(ok.status, 200);
  equal(ok.body.includes("true"), true);
  // Header cookie milik aplikasi tidak boleh ikut.
  equal(seen[0]?.cookie, undefined);

  const bigResult = await send.sendApiRequest({
    ...base,
    method: "GET",
    url: `http://127.0.0.1:${port}/big`,
  }, { allowLocalhost: true, variables: {} });
  equal(bigResult.truncated, true);
  equal(bigResult.size, 3 * 1024 * 1024);

  const timeout = await send.sendApiRequest({
    ...base,
    method: "GET",
    url: `http://127.0.0.1:${port}/slow`,
    timeoutMs: 1000,
  }, { allowLocalhost: true, variables: {} }).catch((error) => error);
  equal(timeout instanceof ApiClientError, true);
  equal(timeout.status, 504);
  equal(timeout.code, "timeout");

  await server.shutdown();
});

// ---------------------------------------------------------------------------
// git worktree + setup/migrasi
// ---------------------------------------------------------------------------

Deno.test({
  name: "api: git worktree add/list/remove/prune",
  ignore: !GIT,
  fn: async () => {
    const repo = await Deno.makeTempDir({ prefix: "api-repo-" });
    await gitWorktree.gitInit(repo);
    await Deno.writeTextFile(join(repo, "README.md"), "# repo\n");
    await gitWorktree.initCommit(repo, "chore: init");
    equal(await gitWorktree.isGitRepo(repo), true);

    const worktree = await Deno.makeTempDir({ prefix: "api-wt-" });
    await Deno.remove(worktree, { recursive: true });
    const added = await gitWorktree.worktreeAdd(repo, worktree, "api/demo", "HEAD");
    equal(added.path, worktree);
    const list = await gitWorktree.worktreeList(repo);
    equal(list.some((entry) => entry.branch === "api/demo"), true);

    // Branch yang sudah ter-checkout tidak bisa dipakai lagi.
    const other = `${worktree}-2`;
    await rejects(
      () => gitWorktree.worktreeAdd(repo, other, "api/demo", "HEAD"),
      /sudah ter-checkout/,
    );

    await gitWorktree.worktreeRemove(repo, worktree);
    await gitWorktree.worktreePrune(repo);
    const after = await gitWorktree.worktreeList(repo);
    equal(after.some((entry) => entry.branch === "api/demo"), false);
    await Deno.remove(repo, { recursive: true });
  },
});

Deno.test({
  name: "api: setup menolak prasyarat gagal dan migrasi git→local menghapus worktree",
  ignore: !GIT,
  fn: async () => {
    const workspace = await Deno.makeTempDir({ prefix: "api-ws-" });
    const project = await newProject("Workspace API", workspace);
    const collection = await local.createCollection(project.id, {
      name: "Git Demo",
      storage: "local",
      allowLocalhost: true,
    });

    // Bukan repo & initRepo=false → 400.
    const notRepo = await setup.setupGit(project.id, collection.id, {
      initRepo: false,
      initialCommit: true,
      allowLocalhost: true,
      adoptExisting: false,
    }).catch((error) => error);
    equal(notRepo instanceof ApiClientError, true);
    equal(notRepo.status, 400);

    // Worktree di dalam workspace ditolak.
    await gitWorktree.gitInit(workspace);
    await Deno.writeTextFile(join(workspace, "README.md"), "# ws\n");
    await gitWorktree.initCommit(workspace, "chore: init");
    const inside = await setup.setupGit(project.id, collection.id, {
      initRepo: false,
      initialCommit: false,
      allowLocalhost: true,
      adoptExisting: false,
      worktreePath: join(workspace, "api-worktree"),
    }).catch((error) => error);
    equal(inside instanceof ApiClientError, true);
    equal(/di dalam workspace/.test(inside.message), true);

    // Setup normal (worktree di luar repo) + migrasi ke git lalu kembali ke local.
    const worktreePath = await Deno.makeTempDir({ prefix: "api-setup-wt-" });
    await Deno.remove(worktreePath, { recursive: true });
    await local.createRequest(collection.id, {
      name: "List users",
      folder: "",
      method: "GET",
      url: "{{baseUrl}}/users",
      headers: [],
      query: [],
      body: { mode: "none", raw: "" },
      auth: { type: "none", in: "header" },
      docs: "",
    });

    const migrated = await setup.migrate(project.id, collection.id, "git", {
      branch: "api/git-demo",
      worktreePath,
      initialCommit: true,
      allowLocalhost: true,
      adoptExisting: false,
      initRepo: false,
    });
    equal(migrated.direction, "local_to_git");
    equal(migrated.requests, 1);
    equal((await local.requireCollection(project.id, collection.id)).storage, "git");
    equal((await Deno.stat(worktreePath)).isDirectory, true);

    const gitRequests = await gitStore.listRequests(
      await local.requireCollection(project.id, collection.id),
    );
    equal(gitRequests.some((request) => request.slug === "list-users"), true);

    const back = await setup.migrate(project.id, collection.id, "local");
    equal(back.direction, "git_to_local");
    equal(back.worktreeRemoved, worktreePath);
    equal(await Deno.stat(worktreePath).then(() => true).catch(() => false), false);
    const after = await local.requireCollection(project.id, collection.id);
    equal(after.storage, "local");
    equal(after.name, "Git Demo");

    await Deno.remove(workspace, { recursive: true });
  },
});

// ---------------------------------------------------------------------------
// Import Postman
// ---------------------------------------------------------------------------

const POSTMAN_COLLECTION = JSON.stringify({
  info: {
    name: "Postman Fixture",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  item: [
    {
      name: "users",
      item: [
        {
          name: "Get user",
          request: {
            method: "GET",
            header: [{ key: "Accept", value: "application/json" }],
            url: {
              raw: "{{baseUrl}}/users/1?verbose=true",
              query: [{ key: "verbose", value: "true" }],
            },
            description: "Ambil user",
          },
        },
        {
          name: "Create user",
          request: {
            method: "POST",
            header: [],
            url: { raw: "{{baseUrl}}/users" },
            body: { mode: "raw", raw: '{"name":"a"}', options: { raw: { language: "json" } } },
            auth: { type: "bearer", bearer: [{ key: "token", value: "{{token}}" }] },
          },
        },
        {
          name: "Basic auth",
          request: {
            method: "GET",
            url: "{{baseUrl}}/private",
            auth: {
              type: "basic",
              basic: [
                { key: "username", value: "u" },
                { key: "password", value: "p" },
              ],
            },
          },
        },
        {
          name: "Query api key",
          request: {
            method: "GET",
            url: "{{baseUrl}}/keyed",
            auth: {
              type: "apikey",
              apikey: [
                { key: "key", value: "api_key" },
                { key: "value", value: "123" },
                { key: "in", value: "query" },
              ],
            },
          },
        },
        {
          name: "Upload file",
          request: {
            method: "POST",
            url: "{{baseUrl}}/upload",
            body: { mode: "formdata", formdata: [{ key: "file", type: "file" }] },
          },
        },
        {
          name: "OAuth",
          request: {
            method: "GET",
            url: "{{baseUrl}}/oauth",
            auth: { type: "oauth2", oauth2: [] },
          },
        },
      ],
    },
    {
      name: "Health",
      request: { method: "GET", url: "{{baseUrl}}/health" },
    },
  ],
});

const POSTMAN_ENV = JSON.stringify({
  name: "Local",
  values: [
    { key: "baseUrl", value: "https://example.com", enabled: true },
    { key: "apiToken", value: "secret-value", enabled: true, type: "secret" },
  ],
  _postman_variable_scope: "environment",
});

Deno.test("api: import Postman v2.1 mapping + laporan unsupported", () => {
  const parsed = postman.parsePostmanCollection(POSTMAN_COLLECTION);
  equal(parsed.name, "Postman Fixture");
  equal(parsed.requests.length, 7);
  const getUser = parsed.requests.find((request) => request.name === "Get user")!;
  equal(getUser.url, "{{baseUrl}}/users/1?verbose=true");
  equal(getUser.query[0].key, "verbose");
  equal(getUser.folder, "users");
  const create = parsed.requests.find((request) => request.name === "Create user")!;
  equal(create.body.mode, "json");
  equal(create.auth.type, "bearer");
  const basic = parsed.requests.find((request) => request.name === "Basic auth")!;
  equal(basic.auth.type, "basic");
  equal(basic.auth.username, "u");
  const apiKey = parsed.requests.find((request) => request.name === "Query api key")!;
  equal(apiKey.auth.type, "apiKey");
  equal(apiKey.auth.in, "query");

  // Item unsupported tetap dibuat tanpa body/auth, dilaporkan.
  equal(parsed.unsupported.some((item) => item.reason.includes("formdata")), true);
  equal(parsed.unsupported.some((item) => item.reason.includes("oauth2")), true);
  equal(parsed.requests.find((request) => request.name === "Upload file")!.body.mode, "none");
  equal(parsed.requests.find((request) => request.name === "OAuth")!.auth.type, "none");

  const environment = postman.parsePostmanEnvironment(POSTMAN_ENV);
  equal(environment.name, "local");
  equal(environment.variables.find((variable) => variable.key === "apiToken")!.secret, true);
  equal(environment.variables.find((variable) => variable.key === "baseUrl")!.secret, false);

  const preview = postman.previewPostman([POSTMAN_COLLECTION, POSTMAN_ENV]);
  equal(preview.requestCount, 7);
  equal(preview.environmentCount, 1);
  equal(preview.errors.length, 0);
});

Deno.test({
  name: "api: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
