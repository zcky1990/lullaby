/**
 * Guard **scope git** Menu API (LOCAL-A4010B lanjutan).
 *
 * Dua scope yang harus tetap konsisten:
 * - `worktree`  → git berbeda, file di worktree luar repo, commit/push dari panel API,
 * - `workspace` → git sama dengan project, file di `<workspace>/api-collections/<slug>`.
 *
 * Test ini fokus pada bagian yang **tidak butuh DB/git**: validasi folder di
 * dalam repo project (`checkSharedTarget`), pemindahan isi antar lokasi git
 * (`copyGitCollection`), dan guard sumber (`setup.ts` menolak commit/push scope
 * `workspace`; route meneruskan `gitScope`/`folder`).
 */
import { equal, ok } from "node:assert/strict";
import { join } from "node:path";

const scope = await import("../src/server/api-client/git-scope.ts");
const gitStore = await import("../src/server/api-client/store-git.ts");
const { copyGitCollection } = await import("../src/server/api-client/transfer.ts");

function src(rel: string): string {
  return Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url));
}

function fakeCollection(worktreePath: string) {
  return {
    id: crypto.randomUUID(),
    projectId: "p",
    name: "Scope API",
    slug: "scope-api",
    storage: "git" as const,
    gitScope: "workspace" as const,
    repoRoot: null,
    worktreePath,
    branch: "main",
    baseRef: "HEAD",
    lastCommit: null,
    remoteUrl: null,
    allowLocalhost: false,
    createdAt: "",
    updatedAt: "",
  };
}

Deno.test("api git-scope: folder collection wajib di dalam repo project", async () => {
  const workspace = await Deno.makeTempDir({ prefix: "api-scope-ws-" });

  // Kosong → tidak ada error, folder akan di-scaffold.
  const fresh = await scope.checkSharedTarget(workspace, "api-collections/demo");
  equal(fresh.ok, true);
  equal(fresh.exists, false);

  // Folder dengan api-collection.json → adoptable (bukan ditimpa).
  const dir = join(workspace, "api-collections", "demo");
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(
    join(dir, "api-collection.json"),
    JSON.stringify({ name: "Demo", version: 1, folders: [] }),
  );
  const adoptable = await scope.checkSharedTarget(workspace, "api-collections/demo");
  equal(adoptable.ok, true);
  equal(adoptable.exists, true);
  equal(adoptable.adoptable, true);

  // Folder tidak kosong tanpa api-collection.json → ditolak (jangan timpa user).
  await Deno.mkdir(join(workspace, "lain"), { recursive: true });
  await Deno.writeTextFile(join(workspace, "lain", "catatan.txt"), "x");
  const busy = await scope.checkSharedTarget(workspace, "lain");
  equal(busy.ok, false);
  ok(/tidak kosong/.test(busy.error ?? ""));

  // Folder di luar workspace / escape ditolak.
  for (const folder of ["", "..", "../keluar"]) {
    const outside = await scope.checkSharedTarget(workspace, folder);
    equal(outside.ok, false, `folder "${folder}" harus ditolak`);
  }

  // api-collection.json rusak juga ditolak.
  await Deno.writeTextFile(join(dir, "api-collection.json"), "{rusak");
  const broken = await scope.checkSharedTarget(workspace, "api-collections/demo");
  equal(broken.ok, false);
  ok(/tidak valid/.test(broken.error ?? ""));

  await Deno.remove(workspace, { recursive: true });
});

Deno.test("api git-scope: helper scope & folder default", () => {
  equal(scope.defaultCollectionFolder("demo"), "api-collections/demo");
  equal(scope.normalizeGitScope("workspace"), "workspace");
  equal(scope.normalizeGitScope(undefined), "worktree");
  equal(scope.normalizeGitScope("ngawur"), "worktree");

  // Cleanup collection hanya boleh menyentuh folder di dalam workspace.
  equal(scope.isDiscardableSharedFolder("/repo", "/repo/api-collections/demo"), true);
  equal(scope.isDiscardableSharedFolder("/repo", "/repo"), false);
  equal(scope.isDiscardableSharedFolder("/repo", "/tmp/lain"), false);
  equal(scope.isDiscardableSharedFolder(null, "/repo/api-collections/demo"), false);
});

Deno.test("api git-scope: pindah lokasi git menyalin request & environment", async () => {
  const fromDir = await Deno.makeTempDir({ prefix: "api-from-" });
  const toDir = await Deno.makeTempDir({ prefix: "api-to-" });
  const from = fakeCollection(fromDir);
  const to = fakeCollection(toDir);
  await gitStore.writeScaffold(fromDir, { name: "Scope API", version: 1, folders: [] });
  await gitStore.writeScaffold(toDir, { name: "Scope API", version: 1, folders: [] });

  await gitStore.createRequest(from, {
    name: "Health",
    folder: "ops",
    method: "GET",
    url: "{{baseUrl}}/health",
    headers: [],
    query: [],
    body: { mode: "none", raw: "" },
    auth: { type: "none", in: "header" },
    docs: "",
  });
  await gitStore.saveEnvironments(from, [{
    name: "dev",
    isDefault: true,
    variables: [{ key: "baseUrl", value: "https://example.com", enabled: true, secret: false }],
  }]);

  const copied = await copyGitCollection(from, to);
  equal(copied.requests, 1);
  equal(copied.environments, 1);

  const listed = await gitStore.listRequests(to);
  ok(listed.some((request) => request.slug === "ops/health"));
  const environments = await gitStore.getEnvironments(to);
  ok(environments.some((environment) => environment.name === "dev"));

  // Folder sama → tidak menyalin apa pun (hindari duplikat slug).
  const same = await copyGitCollection(from, from);
  equal(same.requests, 0);

  await Deno.remove(fromDir, { recursive: true });
  await Deno.remove(toDir, { recursive: true });
});

Deno.test("api git-scope: server menolak commit/push scope workspace", () => {
  const setup = src("src/server/api-client/setup.ts");
  // Guard shared scope ada di tiga aksi git harian (commit, push, repair).
  const guards = setup.match(/normalizeGitScope\(collection\.gitScope\) === "workspace"/g) ?? [];
  ok(guards.length >= 3, `guard scope workspace hanya ${guards.length}`);
  ok(setup.includes("SHARED_COMMIT_MESSAGE"));
  // Setup `workspace` tidak pernah commit otomatis (commit milik project).
  ok(setup.includes('commit: null'));
  ok(setup.includes('git_scope: "workspace"'));
  // Migrasi git→local scope workspace tidak menghapus folder repo.
  ok(setup.includes("preservedPath"));
  ok(setup.includes("sharedPreflight"));
});

Deno.test("api git-scope: schema, DB & route tetap satu sumber", () => {
  const schema = src("src/config/schema-api.ts");
  ok(schema.includes("ApiGitScope"));
  ok(schema.includes("gitScope: ApiGitScope.optional()"));

  const db = src("src/db/api-client.ts");
  // Kolom baru + migrasi ALTER untuk instalasi lama.
  ok(db.includes("git_scope"));
  ok(db.includes("ADD COLUMN git_scope"));
  ok(db.includes("DEFAULT 'worktree'"));

  const routes = src("src/server/routes/api-client.ts");
  ok(routes.includes('url.searchParams.get("gitScope")'));
  ok(routes.includes('url.searchParams.get("folder")'));
  ok(routes.includes("isDiscardableSharedFolder"));
  ok(routes.includes("copyGitCollection"));
});
