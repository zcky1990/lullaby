/**
 * Guard **sumber git `clone`** Menu API (LOCAL-A4010B lanjutan).
 *
 * Wizard Setup Git punya dropdown sumber: `existing` (folder/worktree lokal)
 * atau `clone` (git clone remote, pilihan SSH/HTTPS). Aturan yang diuji di sini
 * tidak butuh network/git:
 * - validasi + normalisasi URL clone (`git@host:path` ↔ `https://host/path`),
 *   termasuk penolakan token yang ditempel di URL,
 * - validasi folder tujuan clone (harus kosong, di luar workspace project),
 * - guard sumber: `setup.ts` punya jalur clone tanpa commit otomatis, DB punya
 *   kolom `git_source`, route meneruskan `gitSource`/`cloneUrl`, dan endpoint
 *   branch (`git-branches`/`git-branch`) tersedia untuk ganti branch setelah
 *   setup.
 */
import { equal, ok } from "node:assert/strict";
import { join } from "node:path";

const scope = await import("../src/server/api-client/git-scope.ts");
const { ApiGitBranchInput, ApiCollectionSetupInput } = await import(
  "../src/config/schema-api.ts"
);

function src(rel: string): string {
  return Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url));
}

Deno.test("api clone: URL dinormalisasi sesuai protokol", () => {
  equal(
    scope.resolveCloneUrl("https://github.com/org/repo", "https").url,
    "https://github.com/org/repo.git",
  );
  equal(
    scope.resolveCloneUrl("https://github.com/org/repo.git", "https").url,
    "https://github.com/org/repo.git",
  );
  equal(
    scope.resolveCloneUrl("https://github.com/org/repo", "ssh").url,
    "git@github.com:org/repo.git",
  );
  equal(
    scope.resolveCloneUrl("git@github.com:org/repo.git", "ssh").url,
    "git@github.com:org/repo.git",
  );
  // Shorthand `org/repo` dianggap GitHub (sama dengan normalizeCloneUrl).
  equal(scope.resolveCloneUrl("org/repo", "https").url, "https://github.com/org/repo.git");

  // URL kosong / ngawur ditolak dengan pesan yang menyebut contoh.
  const empty = scope.resolveCloneUrl("   ", "https");
  equal(empty.ok, false);
  ok(/wajib diisi/.test(empty.error ?? ""));
  const junk = scope.resolveCloneUrl("bukan url", "ssh");
  equal(junk.ok, false);
  ok(/git@github\.com/.test(junk.error ?? ""), junk.error);

  // Token di URL ditolak (kredensial tidak pernah disimpan aplikasi).
  const creds = scope.resolveCloneUrl("https://user:ghp_secret@github.com/org/repo", "https");
  equal(creds.ok, false);
  ok(/kredensial/.test(creds.error ?? ""), creds.error);
  // Username saja (ssh) tetap boleh.
  equal(scope.hasEmbeddedCredentials("ssh://git@github.com/org/repo.git"), false);
  equal(scope.hasEmbeddedCredentials("git@github.com:org/repo.git"), false);

  // Protokol tersirat dari URL tersimpan (dipakai saat repair/clone ulang).
  equal(scope.protocolFromUrl("git@github.com:org/repo.git"), "ssh");
  equal(scope.protocolFromUrl("https://github.com/org/repo.git"), "https");
});

Deno.test("api clone: folder tujuan harus kosong & di luar workspace project", async () => {
  const workspace = await Deno.makeTempDir({ prefix: "api-clone-ws-" });
  const parent = await Deno.makeTempDir({ prefix: "api-clone-parent-" });

  // Belum ada folder → boleh dibuat clone.
  const missing = await scope.checkCloneTarget(workspace, join(parent, "baru"));
  equal(missing.ok, true);
  equal(missing.exists, false);

  // Folder kosong → boleh.
  const emptyDir = join(parent, "kosong");
  await Deno.mkdir(emptyDir, { recursive: true });
  const empty = await scope.checkCloneTarget(workspace, emptyDir);
  equal(empty.ok, true);
  equal(empty.empty, true);

  // Folder berisi → ditolak (git clone menolak folder non-kosong).
  const busyDir = join(parent, "isi");
  await Deno.mkdir(busyDir, { recursive: true });
  await Deno.writeTextFile(join(busyDir, "catatan.txt"), "x");
  const busy = await scope.checkCloneTarget(workspace, busyDir);
  equal(busy.ok, false);
  ok(/harus kosong/.test(busy.error ?? ""), busy.error);

  // Di dalam workspace project → ditolak (jangan menanam repo di dalam repo).
  const inside = await scope.checkCloneTarget(workspace, join(workspace, "api-clone"));
  equal(inside.ok, false);
  ok(/di dalam workspace/.test(inside.error ?? ""), inside.error);

  // Tanpa workspace (project belum di-set) validasi folder tetap jalan.
  const noWorkspace = await scope.checkCloneTarget(null, join(parent, "lain"));
  equal(noWorkspace.ok, true);

  await Deno.remove(workspace, { recursive: true });
  await Deno.remove(parent, { recursive: true });
});

Deno.test("api clone: schema sumber/branch & normalisasi", () => {
  equal(scope.normalizeGitSource("clone"), "clone");
  equal(scope.normalizeGitSource(undefined), "existing");
  equal(scope.normalizeGitSource("ngawur"), "existing");
  equal(scope.normalizeCloneProtocol("ssh"), "ssh");
  equal(scope.normalizeCloneProtocol("https"), "https");
  equal(scope.normalizeCloneProtocol(undefined), "https");

  // `gitSource`/`cloneUrl`/`cloneProtocol` opsional supaya call site lama aman.
  const parsed = ApiCollectionSetupInput.safeParse({ cloneUrl: "git@github.com:org/repo.git" });
  equal(parsed.success, true);
  equal(parsed.data?.gitSource, undefined);

  // Endpoint branch: `create` default false, nama wajib.
  const branch = ApiGitBranchInput.safeParse({ name: "feature/x" });
  equal(branch.success, true);
  equal(branch.data?.create, false);
  equal(ApiGitBranchInput.safeParse({ name: "" }).success, false);
});

Deno.test("api clone: server punya jalur clone tanpa commit otomatis", () => {
  const setup = src("src/server/api-client/setup.ts");
  ok(setup.includes("setupCloneGit"));
  ok(setup.includes("cloneRepository"));
  ok(setup.includes("checkCloneTarget"));
  ok(setup.includes("resolveCloneUrl"));
  // Clone disimpan sebagai repo terpisah (scope worktree) + sumber clone.
  ok(setup.includes('git_source: "clone"'));
  ok(setup.includes("defaultClonePath"));
  // Branch dari clone lalu boleh diganti setelah setup.
  ok(setup.includes("checkoutCollectionBranch"));
  ok(setup.includes("listCollectionBranches"));
  // Commit otomatis hanya untuk worktree non-clone.
  ok(setup.includes('setup.gitSource === "existing"'));
  // Repair clone = clone ulang dari remote tersimpan.
  ok(setup.includes("repairCloneCollection"));
  ok(setup.includes('"recloned"'));

  const db = src("src/db/api-client.ts");
  ok(db.includes("git_source"));
  ok(db.includes("ADD COLUMN git_source"));
  ok(db.includes("DEFAULT 'existing'"));

  const schema = src("src/config/schema-api.ts");
  ok(schema.includes("ApiGitSource"));
  ok(schema.includes("ApiCloneProtocol"));
  ok(schema.includes("ApiGitBranchInput"));

  const routes = src("src/server/routes/api-client.ts");
  ok(routes.includes('url.searchParams.get("gitSource")'));
  ok(routes.includes('url.searchParams.get("cloneUrl")'));
  ok(routes.includes('url.searchParams.get("cloneProtocol")'));
  ok(routes.includes("git-branches"));
  ok(routes.includes("git-branch"));
  ok(routes.includes("checkoutCollectionBranch"));
  // Clone tidak menyalin isi lokasi lama (isi milik remote).
  ok(routes.includes('result.gitSource !== "clone"'));
});
