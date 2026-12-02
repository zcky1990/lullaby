/**
 * Tool chat Menu API: agent bisa membaca collection dan menambah sample request,
 * baik untuk storage `local` (SQLite) maupun `git` (file di worktree).
 */
import { equal } from "node:assert/strict";

const API_TOOL_NAMES = [
  "list_api_collections",
  "get_api_collection",
  "create_api_request",
  "update_api_request",
];

const dataDir = await Deno.makeTempDir({ prefix: "lullaby-api-chat-" });
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
const apiDb = await import("../src/db/api-client.ts");
const local = await import("../src/server/api-client/store-local.ts");
const gitStore = await import("../src/server/api-client/store-git.ts");
const apiTools = await import("../src/server/chat/api-tools.ts");
const { CHAT_TOOL_CATALOG, toolsFor } = await import("../src/server/chat/tools.ts");

const { closeDb, createProject } = db;
await apiDb.ensureApiClientTables();

const MASK = "••••••";

Deno.test("api chat tools: catalog + toolsFor", () => {
  const names = new Set(CHAT_TOOL_CATALOG.map((tool) => tool.name));
  for (const name of API_TOOL_NAMES) equal(names.has(name), true, name);

  const plan = toolsFor(null, "plan", false);
  equal(plan.some((tool) => tool.name === "list_api_collections"), true);
  equal(plan.some((tool) => tool.name === "get_api_collection"), true);
  equal(plan.some((tool) => tool.name === "create_api_request"), false);

  const build = toolsFor(null, "build", false);
  equal(build.some((tool) => tool.name === "create_api_request"), true);
  equal(build.some((tool) => tool.name === "update_api_request"), true);
});

Deno.test("api chat tools: local collection list/create/get/update", async () => {
  const project = await createProject({
    id: crypto.randomUUID(),
    name: "Chat API Local",
  });
  const collection = await local.createCollection(project.id, {
    name: "Backend API",
    storage: "local",
    allowLocalhost: false,
  });

  const listed = JSON.parse(await apiTools.listApiCollectionsTool(project.id));
  equal(listed.collections.length, 1);
  equal(listed.collections[0].id, collection.id);
  equal(listed.collections[0].storage, "local");
  equal(listed.collections[0].requestCount, 0);

  const created = JSON.parse(
    await apiTools.createApiRequestTool(project.id, {
      collection: "backend-api",
      name: "Get user",
      method: "get",
      url: "{{baseUrl}}/users/1",
      folder: "users",
      headers: [{ key: "Authorization", value: "secret-token", secret: true }],
      body: { mode: "json", raw: '{"ok":true}' },
      docs: "Contoh request user",
    }),
  );
  equal(created.ok, true);
  // Storage local: folder terpisah dari slug.
  equal(created.request.slug, "get-user");
  equal(created.request.folder, "users");
  equal(created.request.method, "GET");
  equal(created.request.url, "{{baseUrl}}/users/1");
  equal(created.request.headers[0].value, MASK);

  const detail = JSON.parse(
    await apiTools.getApiCollectionTool(project.id, {
      collection: collection.id,
      slug: "get-user",
    }),
  );
  equal(detail.request.name, "Get user");
  equal(detail.request.docs.includes("Contoh"), true);
  equal(detail.request.headers[0].value, MASK);

  const updated = JSON.parse(
    await apiTools.updateApiRequestTool(project.id, {
      collection: collection.id,
      slug: "get-user",
      url: "{{baseUrl}}/users/2",
      headers: [{ key: "Authorization", value: MASK, secret: true }],
    }),
  );
  equal(updated.ok, true);
  equal(updated.request.url, "{{baseUrl}}/users/2");
  equal(updated.request.headers[0].value, MASK);

  // Nilai secret asli tidak tertimpa placeholder mask.
  const stored = await local.getRequest(collection.id, "get-user");
  equal(stored.headers[0].value, "secret-token");

  // Collection boleh dialamatkan dengan nama.
  const byName = JSON.parse(
    await apiTools.getApiCollectionTool(project.id, { collection: "Backend API" }),
  );
  equal(
    byName.requests.some((request: { slug: string }) => request.slug === "get-user"),
    true,
  );

  const missing = await apiTools.createApiRequestTool(project.id, {
    collection: "tidak-ada",
    name: "X",
  });
  equal(missing.startsWith("Error:"), true);
});

Deno.test("api chat tools: git collection ditulis ke file worktree", async () => {
  const project = await createProject({
    id: crypto.randomUUID(),
    name: "Chat API Git",
  });
  const root = await Deno.makeTempDir({ prefix: "api-chat-git-" });
  await gitStore.writeScaffold(root, { name: "Git API", version: 1, folders: [] });
  const now = new Date().toISOString();
  const collectionId = crypto.randomUUID();
  await apiDb.insertCollectionRow({
    id: collectionId,
    project_id: project.id,
    name: "Git API",
    slug: "git-api",
    storage: "git",
    git_scope: "worktree",
    git_source: "existing",
    repo_root: null,
    worktree_path: root,
    branch: "api/git-api",
    base_ref: "HEAD",
    last_commit: null,
    remote_url: null,
    allow_localhost: 0,
    created_at: now,
    updated_at: now,
  });

  const created = JSON.parse(
    await apiTools.createApiRequestTool(project.id, {
      collection: "git-api",
      name: "List users",
      method: "GET",
      url: "{{baseUrl}}/users",
      folder: "users",
    }),
  );
  equal(created.ok, true);
  equal(created.collection.storage, "git");
  // Storage git: slug memuat folder (satu request = satu file).
  equal(created.request.slug, "users/list-users");

  const file = await Deno.readTextFile(`${root}/users/list-users.json`);
  equal(file.includes("{{baseUrl}}/users"), true);
  equal(file.includes("List users"), true);

  const updated = JSON.parse(
    await apiTools.updateApiRequestTool(project.id, {
      collection: collectionId,
      slug: "users/list-users",
      url: "{{baseUrl}}/v2/users",
    }),
  );
  equal(updated.request.url, "{{baseUrl}}/v2/users");
  equal(
    (await Deno.readTextFile(`${root}/users/list-users.json`)).includes("{{baseUrl}}/v2/users"),
    true,
  );

  const detail = JSON.parse(
    await apiTools.getApiCollectionTool(project.id, {
      collection: "git-api",
      slug: "users/list-users",
    }),
  );
  equal(detail.request.method, "GET");

  await Deno.remove(root, { recursive: true });
});

Deno.test({
  name: "api-chat-tools: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
