import { equal, ok } from "node:assert/strict";
import { join } from "node:path";

/**
 * NEXT-2 (LOCAL-78B1CF): auto-load aturan repo + memori project.
 *
 * Yang dijaga:
 * 1. `AGENTS.md` / `CLAUDE.md` / `.lullaby/rules.md` / `.lullaby/rules/*.md`
 *    terbaca otomatis tanpa konfigurasi manual.
 * 2. Toggle "Project rules" (dan "Project memory") benar-benar mematikan /
 *    menyalakan injeksi ke system prompt.
 * 3. File raksasa dipotong — prompt tetap dibatasi, tidak pernah melempar.
 * 4. Memori project persisten antar sesi dan antar restart (DB ditutup lalu
 *    dibuka ulang) serta dibatasi jumlah/karakter + relevansi.
 */
const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
db.closeDb();
const { closeDb, createProject } = db;
const {
  addProjectMemory,
  deleteProjectMemory,
  listProjectMemories,
  MAX_MEMORY_CHARS,
  writeProjectContextSettings,
} = await import("../src/db/project-memories.ts");
const { loadProjectRules, MAX_RULES_TOTAL_CHARS, projectRulesPrompt } = await import(
  "../src/server/chat/project-rules.ts"
);
const { buildProjectContextPrompt, loadProjectContext, selectMemories } = await import(
  "../src/server/chat/project-context.ts"
);

async function makeWorkspace(files: Record<string, string>): Promise<string> {
  const root = await Deno.makeTempDir();
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, rel);
    await Deno.mkdir(join(target, ".."), { recursive: true });
    await Deno.writeTextFile(target, content);
  }
  return root;
}

async function makeProject(workspacePath: string | null): Promise<string> {
  const project = await createProject({
    id: crypto.randomUUID(),
    name: "Project Context",
    workspacePath: workspacePath ?? undefined,
  });
  return project.id;
}

Deno.test("aturan repo terbaca otomatis pada pesan pertama sesi baru", async () => {
  const root = await makeWorkspace({
    "AGENTS.md": "Selalu jalankan `deno task verify` sebelum selesai.",
    "CLAUDE.md": "Gunakan bahasa Indonesia untuk komentar.",
    ".lullaby/rules/style.md": "Maksimal 100 kolom per baris.",
  });
  try {
    const projectId = await makeProject(root);
    const prompt = await buildProjectContextPrompt(projectId, root, "tolong perbaiki bug login");
    ok(prompt.includes("## Project rules (auto-loaded from the workspace)"));
    ok(prompt.includes("deno task verify"));
    ok(prompt.includes("Gunakan bahasa Indonesia"));
    ok(prompt.includes("Maksimal 100 kolom"));
    const state = await loadProjectContext(projectId, root, "");
    equal(state.rulesEnabled, true);
    equal(state.rules.files.length, 3);
    equal(state.rules.files[0].path, "AGENTS.md");
    equal(state.rules.truncated, false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("toggle Project rules mematikan & menyalakan injeksi", async () => {
  const root = await makeWorkspace({ "AGENTS.md": "Aturan rahasia repo: selalu pakai tabs." });
  try {
    const projectId = await makeProject(root);
    const enabled = await buildProjectContextPrompt(projectId, root, "apa aturannya?");
    ok(enabled.includes("selalu pakai tabs"));

    await writeProjectContextSettings(projectId, { rulesEnabled: false });
    const disabled = await buildProjectContextPrompt(projectId, root, "apa aturannya?");
    equal(disabled, "");
    const state = await loadProjectContext(projectId, root, "");
    equal(state.rulesEnabled, false);
    equal(state.rules.files.length, 0);
    // File tetap ada di workspace — yang mati hanya injeksinya.
    ok((await loadProjectRules(root)).files.length === 1);

    await writeProjectContextSettings(projectId, { rulesEnabled: true });
    const again = await buildProjectContextPrompt(projectId, root, "apa aturannya?");
    ok(again.includes("selalu pakai tabs"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("file aturan raksasa dipotong, prompt tetap dibatasi", async () => {
  const huge = "x".repeat(300_000);
  const root = await makeWorkspace({ "AGENTS.md": `# Rules\n${huge}\nPENANDA-AKHIR` });
  try {
    const projectId = await makeProject(root);
    const rules = await loadProjectRules(root);
    equal(rules.files.length, 1);
    equal(rules.files[0].truncated, true);
    equal(rules.truncated, true);
    equal(rules.text.includes("PENANDA-AKHIR"), false);

    const prompt = await buildProjectContextPrompt(projectId, root, "kerjakan tiket");
    ok(prompt.length > 0);
    // Batas total + kepala prompt + catatan pemotongan (masih jauh di bawah 20k).
    ok(prompt.length <= MAX_RULES_TOTAL_CHARS + 1_000);
    ok(prompt.includes("dipotong"));
    ok(projectRulesPrompt(rules).length <= MAX_RULES_TOTAL_CHARS + 1_000);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("memori project persisten antar sesi dan antar restart daemon", async () => {
  const root = await makeWorkspace({ "AGENTS.md": "Aturan repo." });
  try {
    const projectId = await makeProject(root);
    await addProjectMemory(projectId, "Arsitektur: route REST ada di src/server/routes.");
    await addProjectMemory(projectId, "Jalankan test dengan deno task verify.");

    // Restart: koneksi SQLite ditutup lalu dibuka lagi (proses baru membaca file yang sama).
    closeDb();
    const persisted = await listProjectMemories(projectId);
    equal(persisted.length, 2);

    const prompt = await buildProjectContextPrompt(
      projectId,
      root,
      "bagaimana cara menjalankan test?",
    );
    ok(prompt.includes("## Project memory"));
    ok(prompt.includes("deno task verify"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("memori yang dihapus hilang dari prompt", async () => {
  const root = await makeWorkspace({});
  try {
    const projectId = await makeProject(root);
    const memory = await addProjectMemory(projectId, "Rahasia: jangan pakai npm publish.");
    ok((await buildProjectContextPrompt(projectId, root, "")).includes("npm publish"));
    equal(await deleteProjectMemory(projectId, memory.id), true);
    equal((await buildProjectContextPrompt(projectId, root, "")).includes("npm publish"), false);
    equal((await listProjectMemories(projectId)).length, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("toggle Project memory mematikan injeksi memori (aturan tetap jalan)", async () => {
  const root = await makeWorkspace({ "AGENTS.md": "Aturan repo tetap ada." });
  try {
    const projectId = await makeProject(root);
    await addProjectMemory(projectId, "Preferensi: selalu tulis commit message bahasa Indonesia.");
    await writeProjectContextSettings(projectId, { memoryEnabled: false });
    const prompt = await buildProjectContextPrompt(projectId, root, "commit message");
    ok(prompt.includes("Aturan repo tetap ada"));
    equal(prompt.includes("## Project memory"), false);
    equal(prompt.includes("commit message bahasa Indonesia"), false);

    await writeProjectContextSettings(projectId, { memoryEnabled: true });
    ok(
      (await buildProjectContextPrompt(projectId, root, "commit message"))
        .includes("commit message bahasa Indonesia"),
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("jumlah & relevansi memori yang disuntikkan dibatasi", async () => {
  const root = await makeWorkspace({});
  try {
    const projectId = await makeProject(root);
    for (let index = 0; index < 15; index++) {
      await addProjectMemory(projectId, `Catatan umum nomor ${index} tentang UI dan layout.`);
    }
    await addProjectMemory(projectId, "Test dijalankan dengan deno task verify.");
    await addProjectMemory(projectId, "Test E2E memakai vitest di folder web.");

    const all = await listProjectMemories(projectId);
    const selected = selectMemories(all, "bagaimana cara verify test?", { maxItems: 3 });
    equal(selected.length, 3);
    ok(selected[0].content.includes("verify"));
    ok(selected.every((memory) => memory.content.length > 0));

    const state = await loadProjectContext(projectId, root, "cara verify test", {
      maxMemories: 4,
      maxMemoryChars: 200,
    });
    equal(state.injected.length <= 4, true);
    equal(state.injected.reduce((sum, memory) => sum + memory.content.length, 0) <= 200, true);
    equal(state.memories.length, 17);

    const prompt = await buildProjectContextPrompt(projectId, root, "verify test", {
      maxMemories: 2,
      maxMemoryChars: 120,
    });
    equal(prompt.split("\n- ").length - 1 <= 2, true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("memori dinormalisasi: dipangkas & dibatasi panjangnya", async () => {
  const projectId = await makeProject(null);
  const memory = await addProjectMemory(projectId, `  ${"a".repeat(MAX_MEMORY_CHARS + 120)}  `);
  equal(memory.content.length, MAX_MEMORY_CHARS);
  // Duplikat isi identik tidak menambah baris baru.
  const duplicate = await addProjectMemory(projectId, memory.content);
  equal(duplicate.id, memory.id);
  equal((await listProjectMemories(projectId)).length, 1);
});

Deno.test("tanpa workspace tidak ada aturan yang disuntikkan", async () => {
  const projectId = await makeProject(null);
  const rules = await loadProjectRules(null);
  equal(rules.files.length, 0);
  equal(projectRulesPrompt(rules), "");
  equal(await buildProjectContextPrompt(projectId, null, "halo"), "");
});

Deno.test({
  name: "project context: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
