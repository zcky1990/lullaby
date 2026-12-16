import { equal, ok } from "node:assert/strict";

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);
Deno.env.delete("RND_SECRETS_KEY");

const db = await import("../src/db/db.ts");
const templates = await import("../src/server/templates.ts");
db.closeDb();

const { closeDb, listLlmProviders, listProjects, listRoles, recentEvents } = db;
const { applyTemplate, listTemplates, TemplateError } = templates;

// --- Fixture: folder `templates/` sementara ---------------------------------
const root = await Deno.makeTempDir();
const write = async (rel: string, content: string | Uint8Array) => {
  const path = `${root}/${rel}`;
  const dir = path.slice(0, path.lastIndexOf("/"));
  await Deno.mkdir(dir, { recursive: true });
  if (typeof content === "string") await Deno.writeTextFile(path, content);
  else await Deno.writeFile(path, content);
};

await write(
  "good/template.json",
  JSON.stringify({
    name: "Template Uji",
    description: "Template untuk test",
    version: "1.2.3",
    integrations: ["jira"],
    workflows: ["hello.yaml"],
    skills: ["guide.md"],
    role: { name: "Developer", description: "dev", persona: "Kamu developer." },
    llm: [{ name: "Template LLM", provider: "openai", model: "gpt-4o-mini" }],
  }),
);
await write("good/workspace/README.md", "# Halo\n");
await write("good/workspace/sub/note.txt", "catatan\n");
await write("good/workspace/.git/config", "[core]\n\trepositoryformatversion = 0\n");
// File > 1 MB harus dilewati.
await write("good/workspace/big.bin", new Uint8Array(1_200_000));
await write(
  "good/workflows/hello.yaml",
  'name: hello\ndescription: "starter"\nsteps:\n  - id: hello\n    run: echo hi\n',
);
await write("good/skills/guide.md", "---\nname: guide\ndescription: panduan\n---\n\nIsi.\n");
await write("good/roles.json", JSON.stringify([{ name: "Reviewer", persona: "Kamu reviewer." }]));

// Template tanpa `template.json`.
await write("nometa/workspace/a.txt", "a\n");

// Template dengan workflow invalid (step tanpa `run` / action tak didukung).
await write("badwf/template.json", JSON.stringify({ name: "Rusak", workflows: ["broken"] }));
await write(
  "badwf/workflows/broken.yaml",
  "name: broken\nsteps:\n  - id: boom\n    action: tidak.didukung\n",
);

async function expectTemplateError(
  run: () => Promise<unknown>,
  code: string,
  contains?: string,
): Promise<void> {
  let error: unknown = null;
  try {
    await run();
  } catch (err) {
    error = err;
  }
  ok(error, `seharusnya melempar TemplateError "${code}"`);
  ok(error instanceof TemplateError, `error harus TemplateError, dapat: ${String(error)}`);
  if (error instanceof TemplateError) equal(error.code, code);
  if (contains) {
    ok(
      (error as Error).message.includes(contains),
      `pesan harus memuat "${contains}": ${(error as Error).message}`,
    );
  }
}

Deno.test("templates: listTemplates melaporkan template rusak tanpa melempar", async () => {
  const { templates: list } = await listTemplates({ root });
  const ids = list.map((item) => item.id);
  equal(ids.includes("good"), true);
  equal(ids.includes("nometa"), true);

  const good = list.find((item) => item.id === "good");
  equal(good?.name, "Template Uji");
  equal(good?.version, "1.2.3");
  equal(good?.error, undefined);
  equal(good?.workflows.length, 1);
  equal(good?.skills[0], "guide");
  equal(good?.roles.length, 2);
  // `big.bin` (> 1 MB) tidak dihitung, `.git` tidak ikut.
  equal(good?.workspaceFiles, 2);

  const broken = list.find((item) => item.id === "nometa");
  ok(broken?.error, "template tanpa template.json harus punya pesan error");
  ok(broken?.error?.includes("template.json"));
});

Deno.test("templates: template tanpa template.json → error jelas", async () => {
  await expectTemplateError(
    () => applyTemplate("nometa", { name: "Tanpa Meta", root }),
    "template_meta_missing",
    "template.json",
  );
  await expectTemplateError(
    () => applyTemplate("tidak-ada", { name: "Hilang", root }),
    "template_not_found",
  );
});

Deno.test("templates: workflow invalid ditolak sebelum menulis apa pun", async () => {
  const before = (await listProjects()).length;
  await expectTemplateError(
    () => applyTemplate("badwf", { name: "Rusak", root }),
    "template_workflow_invalid",
    "broken",
  );
  equal((await listProjects()).length, before);
});

Deno.test("templates: applyTemplate menyalin workspace + seed workflow/skill/role/LLM", async () => {
  const workspace = await Deno.makeTempDir();
  const result = await applyTemplate("good", {
    name: "Project Uji",
    workspacePath: workspace,
    root,
  });

  equal(result.project.name, "Project Uji");
  equal(result.project.workspace_path, workspace);
  equal(result.template.id, "good");
  equal(result.integrations[0], "jira");

  // Isi workspace disalin, `.git` dan file > 1 MB dilewati.
  equal(await Deno.readTextFile(`${workspace}/README.md`), "# Halo\n");
  equal(await Deno.readTextFile(`${workspace}/sub/note.txt`), "catatan\n");
  equal(await Deno.stat(`${workspace}/big.bin`).then(() => true).catch(() => false), false);
  equal(await Deno.stat(`${workspace}/.git/config`).then(() => true).catch(() => false), false);
  equal(result.workspace.written.includes("README.md"), true);

  // Workflow starter + skill workspace.
  ok((await Deno.readTextFile(`${workspace}/.workflows/hello.yaml`)).includes("echo hi"));
  equal(result.workflows[0], "hello");
  ok((await Deno.readTextFile(`${workspace}/.agents/skills/guide/SKILL.md`)).includes("Isi."));
  equal(result.skills[0], "guide");

  // Role dari `template.json` + `roles.json`, dan LLM provider.
  const roles = (await listRoles()).map((role) => role.name);
  equal(roles.includes("Developer"), true);
  equal(roles.includes("Reviewer"), true);
  ok((await listLlmProviders()).some((row) => row.name === "Template LLM"));

  // Event `project.created` dengan nama template.
  const events = await recentEvents(50);
  const created = events.find((row) =>
    row.type === "project.created" &&
    JSON.parse(row.payload ?? "{}").projectId === result.project.id
  );
  ok(created, "event project.created harus tercatat");
  equal(JSON.parse(created?.payload ?? "{}").template, "good");
});

Deno.test("templates: workspace tidak menimpa file yang sudah ada", async () => {
  const workspace = await Deno.makeTempDir();
  await Deno.writeTextFile(`${workspace}/README.md`, "JANGAN DITIMPA\n");

  const result = await applyTemplate("good", {
    name: "Project Tabrakan",
    workspacePath: workspace,
    root,
  });

  equal(await Deno.readTextFile(`${workspace}/README.md`), "JANGAN DITIMPA\n");
  equal(result.workspace.skipped.includes("README.md"), true);
  equal(result.workspace.written.includes("README.md"), false);
  // File lain yang belum ada tetap ditulis.
  equal(await Deno.readTextFile(`${workspace}/sub/note.txt`), "catatan\n");
});

Deno.test({
  name: "templates: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
    await Deno.remove(root, { recursive: true });
  },
});
