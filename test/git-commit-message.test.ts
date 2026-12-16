import { equal, ok } from "node:assert/strict";

/**
 * GIT-SUGGEST — saran pesan commit dari diff.
 *
 * Yang diuji:
 * 1. pembersihan jawaban LLM (`parseCommitSuggestion`) + pemotongan diff,
 * 2. susunan prompt (system + konteks repo/diff),
 * 3. pengumpulan konteks nyata di repo git temporer (staged → working tree →
 *    bersih → bukan repo),
 * 4. guard route (`null` untuk path lain, 405, 401, 404, 400 no_changes).
 */
const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
db.closeDb();

const { closeDb, createLlmProvider, createProject } = db;
const { appToken } = await import("../src/server/session.ts");
const {
  buildCommitSuggestionTurns,
  collectCommitSuggestionContext,
  parseCommitSuggestion,
  truncateCommitDiff,
} = await import("../src/server/commit-message.ts");
const { handleGitCommitMessageRequest } = await import(
  "../src/server/routes/git-commit-message.ts"
);
const { runGit } = await import("../src/integrations/git.ts");

const TOKEN = appToken();

function request(
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (init.token !== undefined) headers.set("x-app-token", init.token);
  return new Request(`http://127.0.0.1${path}`, {
    method: init.method ?? "POST",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

/** Repo git temporer berisi satu commit awal; `null` bila git tidak tersedia. */
async function makeRepo(name: string): Promise<string | null> {
  const dir = `${dataDir}/${name}`;
  await Deno.mkdir(dir, { recursive: true });
  const setup: string[][] = [
    ["init"],
    ["config", "user.email", "test@example.com"],
    ["config", "user.name", "Test User"],
    ["config", "commit.gpgsign", "false"],
  ];
  try {
    for (const args of setup) {
      if ((await runGit(dir, args)).code !== 0) return null;
    }
    await Deno.writeTextFile(`${dir}/a.txt`, "satu\n");
    if ((await runGit(dir, ["add", "a.txt"])).code !== 0) return null;
    if ((await runGit(dir, ["commit", "-m", "init"])).code !== 0) return null;
  } catch {
    return null;
  }
  return dir;
}

Deno.test("commit-message: parseCommitSuggestion membersihkan jawaban model", () => {
  equal(parseCommitSuggestion(""), null);
  equal(parseCommitSuggestion("   \n "), null);
  equal(parseCommitSuggestion('""'), null);

  equal(parseCommitSuggestion("feat(git): saran pesan"), "feat(git): saran pesan");
  equal(parseCommitSuggestion("```\nfix: diff kosong\n```"), "fix: diff kosong");
  equal(parseCommitSuggestion("```text\nfix: diff kosong\n```"), "fix: diff kosong");
  equal(parseCommitSuggestion("Commit message: chore: rapikan"), "chore: rapikan");
  equal(parseCommitSuggestion("Pesan commit: chore: rapikan"), "chore: rapikan");
  equal(parseCommitSuggestion('"docs: perbarui panduan"'), "docs: perbarui panduan");

  // Subject + body multi-baris dipertahankan apa adanya
  const multi = "feat(git): tombol saran\n\n- pakai diff staged\n- fallback working tree";
  equal(parseCommitSuggestion(`\`\`\`\n${multi}\n\`\`\``), multi);

  // Jawaban kepanjangan dipotong
  const long = `feat: ${"x".repeat(2_500)}`;
  equal(parseCommitSuggestion(long)!.length, 2_000);
});

Deno.test("commit-message: truncateCommitDiff memotong diff besar dengan penanda", () => {
  equal(truncateCommitDiff("  pendek  "), "pendek");
  const big = "a".repeat(200);
  const truncated = truncateCommitDiff(big, 50);
  equal(truncated.startsWith("a".repeat(50)), true);
  ok(truncated.includes("diff truncated"), truncated);
  equal(truncateCommitDiff(big, 200), big);
});

Deno.test("commit-message: prompt memuat branch, daftar file, dan diff", () => {
  const turns = buildCommitSuggestionTurns("PROMPT SISTEM", {
    branch: "feat/git-suggest",
    files: ["  staged   M src/a.ts", "  new      ?? src/b.ts"],
    diff: "diff --git a/src/a.ts b/src/a.ts\n+const x = 1;",
    staged: true,
  });
  equal(turns.length, 2);
  equal(turns[0].role, "system");
  equal(turns[0].content, "PROMPT SISTEM");
  equal(turns[1].role, "user");
  ok(turns[1].content.includes("Branch: feat/git-suggest"));
  ok(turns[1].content.includes("staged (index)"));
  ok(turns[1].content.includes("src/a.ts"));
  ok(turns[1].content.includes("```diff"));

  // Tanpa diff teks (file baru/untracked) tetap ada catatan, bukan hunk kosong
  const untrackedOnly = buildCommitSuggestionTurns("P", {
    branch: "main",
    files: ["  new      ?? baru.ts"],
    diff: "",
    staged: false,
  });
  ok(untrackedOnly[1].content.includes("working tree"));
  ok(untrackedOnly[1].content.includes("untracked"));
  equal(untrackedOnly[1].content.includes("```diff"), false);
});

Deno.test("commit-message: konteks repo (staged, working tree, bersih)", async () => {
  const repo = await makeRepo("suggest-repo");
  if (!repo) {
    console.warn("git tidak tersedia — test konteks repo dilewati");
    return;
  }

  // Working tree bersih → tidak ada bahan untuk LLM
  const clean = await collectCommitSuggestionContext(repo);
  equal(clean.ok, false);
  equal(!clean.ok && clean.error, "no_changes");

  // Ubah file tanpa stage → fallback ke diff working tree
  await Deno.writeTextFile(`${repo}/a.txt`, "satu\ndua\n");
  const unstaged = await collectCommitSuggestionContext(repo);
  ok(unstaged.ok);
  equal(unstaged.ok && unstaged.context.staged, false);
  ok(unstaged.ok && unstaged.context.diff.includes("+dua"));
  ok(unstaged.ok && unstaged.context.files.some((line) => line.includes("a.txt")));

  // Stage → diff yang dipakai adalah diff index
  await runGit(repo, ["add", "a.txt"]);
  const staged = await collectCommitSuggestionContext(repo);
  ok(staged.ok);
  equal(staged.ok && staged.context.staged, true);
  ok(staged.ok && staged.context.diff.includes("+dua"));
  ok(staged.ok && staged.context.files.some((line) => line.includes("staged")));

  // Folder biasa (bukan repo) → git_unavailable
  const notRepo = `${dataDir}/bukan-repo`;
  await Deno.mkdir(notRepo, { recursive: true });
  const unavailable = await collectCommitSuggestionContext(notRepo);
  equal(unavailable.ok, false);
  equal(!unavailable.ok && unavailable.error, "git_unavailable");
});

Deno.test("commit-message: guard route commit-message", async () => {
  // Path lain → bukan milik modul ini
  equal(await handleGitCommitMessageRequest(request("/api/projects/p1/git/commit")), null);
  equal(await handleGitCommitMessageRequest(request("/api/projects/p1/git/discard")), null);

  // Method salah / tanpa token
  const wrongMethod = await handleGitCommitMessageRequest(
    request("/api/projects/p1/git/commit-message", { method: "GET", token: TOKEN }),
  );
  equal(wrongMethod?.status, 405);

  const noAuth = await handleGitCommitMessageRequest(
    request("/api/projects/p1/git/commit-message"),
  );
  equal(noAuth?.status, 401);

  // Project tidak ada
  const missing = await handleGitCommitMessageRequest(
    request("/api/projects/tidak-ada/git/commit-message", { token: TOKEN, body: {} }),
  );
  equal(missing?.status, 404);

  // Project tanpa workspace
  const project = await createProject({ id: crypto.randomUUID(), name: "Suggest Project" });
  const noWorkspace = await handleGitCommitMessageRequest(
    request(`/api/projects/${project.id}/git/commit-message`, { token: TOKEN, body: {} }),
  );
  equal(noWorkspace?.status, 400);
  const noWorkspaceBody = await noWorkspace!.json();
  ok(String(noWorkspaceBody.error).length > 0);

  // Workspace berupa repo bersih + provider LLM terdaftar → 400 no_changes
  const repo = await makeRepo("route-repo");
  if (!repo) {
    console.warn("git tidak tersedia — test route no_changes dilewati");
    return;
  }
  await createLlmProvider({
    id: crypto.randomUUID(),
    name: "Dummy",
    provider: "openai",
    model: "dummy-model",
    baseUrl: "http://127.0.0.1:1/v1",
    apiKey: "dummy-key",
    mode: "api",
  });
  const repoProject = await createProject({
    id: crypto.randomUUID(),
    name: "Repo Project",
    workspacePath: repo,
  });
  const noChanges = await handleGitCommitMessageRequest(
    request(`/api/projects/${repoProject.id}/git/commit-message`, { token: TOKEN, body: {} }),
  );
  equal(noChanges?.status, 400);
  const noChangesBody = await noChanges!.json();
  equal(noChangesBody.error, "no_changes");
  ok(String(noChangesBody.message).length > 0);
});

Deno.test({
  name: "commit-message: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
