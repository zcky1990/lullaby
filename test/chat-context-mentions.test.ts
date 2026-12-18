import { equal, ok } from "node:assert/strict";
import { join } from "node:path";

/**
 * NEXT-3 (LOCAL-6EBB0E): resolver `@ Context Mention` untuk chat.
 *
 * Yang dijaga:
 * 1. Setiap mention di-resolve **di server** saat pesan dikirim
 *    (`resolveMentions`) dan menjadi blok konteks (`name` + `text`).
 * 2. Mention yang itemnya sudah tidak ada gagal dengan pesan jelas
 *    (`MentionResolveError`), bukan exception tanpa konteks / crash.
 * 3. `@api` tidak pernah membocorkan kredensial (header/query `secret`,
 *    `authorization`, blok `auth`, token `Bearer …` di body).
 * 4. `@problems` hanya memakai field yang di-whitelist.
 */
/** `assert`/`assertRejects` versi web-standard (Deno tidak punya di node:assert). */
function assert(value: unknown, message = "assertion failed"): void {
  if (!value) throw new Error(message);
}

async function assertRejects(
  fn: () => Promise<unknown>,
  check: (error: unknown) => boolean,
): Promise<void> {
  let caught: unknown;
  let failed = false;
  try {
    await fn();
  } catch (error) {
    caught = error;
    failed = true;
  }
  if (!failed) throw new Error("seharusnya gagal, tetapi resolve berhasil");
  if (!check(caught)) throw new Error(`error tidak sesuai: ${String(caught)}`);
}

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
db.closeDb();
const { createLocalTicket, createProject } = db;
const { MentionResolveError, formatProblemsContext, resolveMentions } = await import(
  "../src/server/chat/mentions.ts"
);
const { formatApiRequestContext } = await import("../src/server/chat/mentions.ts");
const { ensureApiClientTables } = await import("../src/db/api-client.ts");
const apiStore = await import("../src/server/api-client/store-local.ts");
await ensureApiClientTables();

async function makeWorkspace(files: Record<string, string>): Promise<string> {
  const root = await Deno.makeTempDir();
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, rel);
    await Deno.mkdir(join(target, ".."), { recursive: true });
    await Deno.writeTextFile(target, content);
  }
  return root;
}

async function makeProject(workspace: string, documentPath?: string): Promise<string> {
  const project = await createProject({
    id: crypto.randomUUID(),
    name: "Mention Project",
    workspacePath: workspace,
    documentPath,
  });
  return project.id;
}

Deno.test("@file me-resolve isi file workspace", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "export const a = 1;\n" });
  const projectId = await makeProject(workspace);

  const [mention] = await resolveMentions(projectId, workspace, [
    { kind: "file", value: "src/app.ts" },
  ]);
  equal(mention.name, "File src/app.ts");
  assert(mention.text.includes("export const a = 1;"));
  assert(mention.text.includes("# File: src/app.ts"));
});

Deno.test("@file yang sudah tidak ada gagal dengan pesan jelas", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);

  await assertRejects(
    () => resolveMentions(projectId, workspace, [{ kind: "file", value: "src/hilang.ts" }]),
    (error: unknown) => {
      ok(error instanceof MentionResolveError);
      assert(error.message.includes("@file src/hilang.ts"));
      assert(error.message.includes("tidak ditemukan"));
      return true;
    },
  );
});

Deno.test("@file menolak path keluar workspace (bukan crash)", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);

  await assertRejects(
    () => resolveMentions(projectId, workspace, [{ kind: "file", value: "../rahasia.txt" }]),
    (error: unknown) => error instanceof MentionResolveError,
  );
});

Deno.test("@doc lokal me-resolve dokumen markdown project", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const documentPath = await makeWorkspace({
    "plan.md": "# Rencana\n\nIsi rencana penting.\n",
  });
  const projectId = await makeProject(workspace, documentPath);

  const [mention] = await resolveMentions(projectId, workspace, [
    { kind: "doc", value: "plan.md", source: "local" },
  ]);
  assert(mention.name.includes("Rencana"));
  assert(mention.text.includes("Isi rencana penting."));
});

Deno.test("@doc yang tidak ada gagal dengan pesan jelas", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const documentPath = await makeWorkspace({ "plan.md": "# Rencana\n" });
  const projectId = await makeProject(workspace, documentPath);

  await assertRejects(
    () =>
      resolveMentions(projectId, workspace, [{ kind: "doc", value: "hilang.md", source: "local" }]),
    (error: unknown) => {
      ok(error instanceof MentionResolveError);
      assert(error.message.includes("@doc hilang.md"));
      return true;
    },
  );
});

Deno.test("@ticket lokal me-resolve detail tiket + gagal bila tidak ada", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);
  const ticket = await createLocalTicket(projectId, {
    title: "Perbaiki mention",
    description: "Chip mention harus bisa dihapus.",
    status: "In Progress",
    priority: "High",
  });

  const [mention] = await resolveMentions(projectId, workspace, [
    { kind: "ticket", value: ticket.id, source: "local" },
  ]);
  assert(mention.name.startsWith("Tiket LOCAL-"));
  assert(mention.text.includes("Perbaiki mention"));
  assert(mention.text.includes("Chip mention harus bisa dihapus."));

  await assertRejects(
    () =>
      resolveMentions(projectId, workspace, [
        { kind: "ticket", value: "LOCAL-FFFFFF", source: "local" },
      ]),
    (error: unknown) => {
      ok(error instanceof MentionResolveError);
      assert(error.message.includes("tiket lokal tidak ditemukan"));
      return true;
    },
  );
});

Deno.test("@problems memakai field whitelist saja", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);

  const [mention] = await resolveMentions(projectId, workspace, [
    {
      kind: "problems",
      value: "",
      problems: [
        {
          path: "src/app.ts",
          line: 3,
          column: 5,
          severity: "warning",
          message: "Variabel tidak dipakai",
          source: "typescript",
        },
      ],
    },
  ]);
  equal(mention.name, "@problems");
  assert(mention.text.includes("src/app.ts:3:5 [warning] Variabel tidak dipakai"));
  assert(mention.text.includes("- Error: 0"));

  // Payload diagnostics datang dari webview: field asing tidak boleh ikut masuk prompt.
  const text = formatProblemsContext([
    {
      path: "src/app.ts",
      line: 1,
      column: 1,
      severity: "error",
      message: "Boom",
      source: "eslint",
      // @ts-expect-error sengaja: meniru payload berisi data internal
      token: "secret-token-value",
      cookie: "session=abc",
    },
  ]);
  assert(!text.includes("secret-token-value"));
  assert(!text.includes("session=abc"));
});

Deno.test("@problems tanpa diagnostics gagal, bukan mengirim prompt kosong", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);

  await assertRejects(
    () => resolveMentions(projectId, workspace, [{ kind: "problems", value: "", problems: [] }]),
    (error: unknown) => {
      ok(error instanceof MentionResolveError);
      assert(error.message.includes("tidak ada diagnostics"));
      return true;
    },
  );
});

Deno.test("@api meredaksi header auth, secret, dan body sensitif", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);
  const collection = await apiStore.createCollection(projectId, {
    name: "Backend",
    storage: "local",
    allowLocalhost: false,
  });
  await apiStore.createRequest(collection.id, {
    name: "Get user",
    slug: "get-user",
    folder: "",
    method: "GET",
    url: "{{baseUrl}}/users/1",
    headers: [
      { key: "Authorization", value: "Bearer super-secret-token", enabled: true, secret: false },
      { key: "x-api-key", value: "key-123456789", enabled: true, secret: true },
      { key: "Accept", value: "application/json", enabled: true, secret: false },
    ],
    query: [{ key: "token", value: "query-secret", enabled: true, secret: false }],
    body: { mode: "json", raw: JSON.stringify({ password: "hunter2", name: "budi" }) },
    auth: {
      type: "bearer",
      token: "auth-token-value",
      username: "budi",
      password: "auth-password",
      in: "header",
    },
    docs: "Pakai header Authorization.",
  });

  const [mention] = await resolveMentions(projectId, workspace, [
    { kind: "api", value: "backend/get-user" },
  ]);
  equal(mention.name, "API backend/get-user");
  assert(mention.text.includes("GET"));
  assert(mention.text.includes("{{baseUrl}}/users/1"));
  assert(mention.text.includes("Accept: application/json"));
  assert(mention.text.includes("Authorization: ***"));
  assert(mention.text.includes("x-api-key: ***"));
  assert(mention.text.includes('"name": "budi"'));
  for (
    const secret of [
      "super-secret-token",
      "key-123456789",
      "query-secret",
      "hunter2",
      "auth-token-value",
      "auth-password",
      "budi@",
    ]
  ) {
    assert(!mention.text.includes(secret), `bocor: ${secret}`);
  }
});

Deno.test("@api meredaksi token Bearer yang tertulis di body teks", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);
  const collection = await apiStore.createCollection(projectId, {
    name: "Raw",
    storage: "local",
    allowLocalhost: false,
  });
  await apiStore.createRequest(collection.id, {
    name: "Kirim raw",
    slug: "raw-send",
    folder: "",
    method: "POST",
    url: "{{baseUrl}}/raw",
    headers: [],
    query: [],
    body: { mode: "raw", raw: "curl -H 'Authorization: Bearer abcdef123456'" },
    auth: { type: "none", in: "header" },
    docs: "",
  });

  const [mention] = await resolveMentions(projectId, workspace, [
    { kind: "api", value: "raw/raw-send" },
  ]);
  assert(!mention.text.includes("abcdef123456"));
  assert(mention.text.includes("***"));
});

Deno.test("@api request yang sudah tidak ada gagal dengan pesan jelas", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);
  await apiStore.createCollection(projectId, {
    name: "Backend",
    storage: "local",
    allowLocalhost: false,
  });

  await assertRejects(
    () => resolveMentions(projectId, workspace, [{ kind: "api", value: "backend/hilang" }]),
    (error: unknown) => {
      ok(error instanceof MentionResolveError);
      assert(error.message.includes("@api backend/hilang"));
      assert(error.message.includes("tidak ditemukan"));
      return true;
    },
  );
});

Deno.test("satu mention gagal menggagalkan seluruh resolve dengan daftar jelas", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "export const a = 1;\n" });
  const projectId = await makeProject(workspace);

  await assertRejects(
    () =>
      resolveMentions(projectId, workspace, [
        { kind: "file", value: "src/app.ts" },
        { kind: "file", value: "src/hilang.ts" },
        { kind: "api", value: "tidak-ada/request" },
      ]),
    (error: unknown) => {
      ok(error instanceof MentionResolveError);
      assert(error.message.includes("@file src/hilang.ts"));
      assert(error.message.includes("@api tidak-ada/request"));
      equal(error.failures.length, 2);
      return true;
    },
  );
});

Deno.test("@git me-resolve branch + diff (bila git tersedia)", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "export const a = 1;\n" });
  const projectId = await makeProject(workspace);
  const git = async (args: string[]) => {
    const out = await new Deno.Command("git", { cwd: workspace, args }).output();
    if (out.code !== 0) throw new Error(new TextDecoder().decode(out.stderr));
  };
  try {
    await git(["init", "-b", "main"]);
    await git(["config", "user.email", "test@example.com"]);
    await git(["config", "user.name", "Test"]);
    await git(["add", "."]);
    await git(["commit", "-m", "init"]);
  } catch (error) {
    // Lingkungan tanpa git: lompati bagian ini, sisanya tetap diuji.
    console.warn(`git tidak tersedia: ${(error as Error).message}`);
    return;
  }
  await Deno.writeTextFile(join(workspace, "src/app.ts"), "export const a = 2;\n");

  const [branch, diff] = await resolveMentions(projectId, workspace, [
    { kind: "git", value: "branch" },
    { kind: "git", value: "diff" },
  ]);
  equal(branch.name, "Git branch");
  assert(branch.text.includes("main"));
  assert(branch.text.includes("src/app.ts"));
  equal(diff.name, "Git diff");
  assert(diff.text.includes("export const a = 2;"));
});

Deno.test("mention ganda hanya di-resolve sekali", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "export const a = 1;\n" });
  const projectId = await makeProject(workspace);

  const resolved = await resolveMentions(projectId, workspace, [
    { kind: "file", value: "src/app.ts" },
    { kind: "file", value: "src/app.ts" },
  ]);
  equal(resolved.length, 1);
});

Deno.test("kategori mention tak dikenal gagal jelas", async () => {
  const workspace = await makeWorkspace({ "src/app.ts": "x" });
  const projectId = await makeProject(workspace);

  await assertRejects(
    () =>
      resolveMentions(projectId, workspace, [
        // @ts-expect-error sengaja: kategori dari klien lama / payload asing
        { kind: "unknown-kind", value: "x" },
      ]),
    (error: unknown) => {
      ok(error instanceof MentionResolveError);
      assert(error.message.includes("tidak dikenal"));
      return true;
    },
  );
});

Deno.test("formatApiRequestContext tanpa kredensial di input tetap aman", () => {
  const text = formatApiRequestContext(
    { name: "Koleksi", slug: "koleksi" },
    {
      slug: "x",
      name: "Request",
      folder: "",
      method: "GET",
      url: "https://api.example.com/v1/items?api_key=abc123456",
      headers: [],
      query: [],
      body: { mode: "none", raw: "" },
      auth: { type: "none", in: "header" },
      docs: "",
      sortOrder: 0,
    },
  );
  // URL adalah data yang ditulis user sendiri dan tetap ditampilkan apa adanya;
  // yang diredaksi adalah header/query/auth/body.
  assert(text.includes("https://api.example.com/v1/items?api_key=abc123456"));
});
