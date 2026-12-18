/**
 * NEXT-6 (LOCAL-99DF82) — Build paralel di git worktree terisolasi.
 *
 * Yang dijaga di sini:
 * - pembuatan worktree (`agent/<label>` di `{appDataDir}/agent-worktrees/...`)
 *   dan pembersihannya (buang manual + cleanup yatim saat start),
 * - dua run paralel tidak saling menimpa working tree utama,
 * - merge / cherry-pick membawa hasil worktree ke branch lokal,
 * - guard: run **tanpa** opsi tetap memakai working tree utama
 *   (`resolveRunWorkspace`) dan record `chat_runs` tanpa worktree tetap dihapus
 *   seperti perilaku lama.
 */
import { equal, ok, rejects } from "node:assert/strict";
import { join, resolve } from "node:path";
import type { LlmProviderRow } from "../src/db/db.ts";
import type { Run } from "../src/server/chat/types.ts";

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const worktree = await import("../src/server/chat/worktree.ts");
const { branchExists } = await import("../src/integrations/git-worktree.ts");
const { runGit } = await import("../src/integrations/git.ts");
const db = await import("../src/db/db.ts");
db.closeDb();
const { closeDb, createProject, getChatRun } = db;
const { hydrateChatRun, persistChatRun } = await import("../src/server/chat/persist.ts");
const { deleteRun, getRun, setRun } = await import("../src/server/chat/state.ts");
const { prepareWriteChange, recordAppliedWrite } = await import("../src/server/chat/review.ts");
const { writeWorkspaceFile } = await import("../src/fs/workspace.ts");

const PROVIDER: LlmProviderRow = {
  id: "agent-worktree-test",
  name: "agent-worktree-test",
  provider: "openai",
  model: null,
  base_url: null,
  api_key: null,
  mode: "api",
  config: "{}",
  created_at: "",
  updated_at: "",
};

async function gitBin(cwd: string, args: string[]): Promise<number> {
  try {
    const result = await new Deno.Command("git", {
      cwd,
      args,
      stdout: "null",
      stderr: "null",
      env: {
        ...Deno.env.toObject(),
        GIT_AUTHOR_NAME: "Lullaby Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Lullaby Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).output();
    return result.code;
  } catch {
    return -1;
  }
}

const GIT = (await gitBin(Deno.cwd(), ["--version"])) === 0;

async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true).catch(() => false);
}

/** Repo git sementara dengan satu commit awal di branch `main`. */
async function initRepo(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "agent-wt-repo-" });
  await gitBin(root, ["init", "-q"]);
  await gitBin(root, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  await Deno.writeTextFile(join(root, "README.md"), "# repo\n");
  await gitBin(root, ["add", "-A"]);
  await gitBin(root, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "awal"]);
  return root;
}

function makeRun(projectId: string, workspace: string): Run {
  return {
    id: crypto.randomUUID(),
    provider: PROVIDER,
    workspace,
    sessionId: "agent-worktree-session",
    turns: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    changes: [],
    projectId,
    mode: "build",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    createdAt: Date.now(),
  };
}

Deno.test("worktree agent: run tanpa opsi tetap di working tree utama", () => {
  equal(worktree.resolveRunWorkspace("/repo/project", null), "/repo/project");
  equal(worktree.resolveRunWorkspace("/repo/project", undefined), "/repo/project");
  equal(worktree.resolveRunWorkspace("/repo/project", "   "), "/repo/project");
  equal(worktree.resolveRunWorkspace(null, null), null);
  equal(
    worktree.resolveRunWorkspace("/repo/project", "/app/agent-worktrees/p/run"),
    "/app/agent-worktrees/p/run",
  );
});

Deno.test("worktree agent: hanya path agent-worktrees yang boleh dibersihkan", () => {
  const root = worktree.agentWorktreeRoot();
  ok(root.endsWith("agent-worktrees"), root);
  equal(worktree.isAgentWorktreePath(join(root, "project-1", "run-1")), true);
  // Worktree Menu API (`{appDataDir}/worktrees`) dan folder pengguna tidak boleh ikut.
  equal(worktree.isAgentWorktreePath(join(root, "..", "worktrees", "proj", "api")), false);
  equal(worktree.isAgentWorktreePath("/tmp/repo"), false);
  equal(worktree.isAgentWorktreePath(root), false);
  equal(worktree.isAgentWorktreePath(""), false);
});

Deno.test({
  name: "worktree agent: dua run paralel dapat worktree berbeda dan tidak saling menimpa",
  ignore: !GIT,
  fn: async () => {
    const repo = await initRepo();
    try {
      const first = await worktree.createAgentWorktree({
        workspace: repo,
        projectId: "proj-1",
        label: "LOCAL-AAA111",
      });
      const second = await worktree.createAgentWorktree({
        workspace: repo,
        projectId: "proj-1",
        label: "LOCAL-BBB222",
      });

      equal(first.path === second.path, false);
      equal(first.branch === second.branch, false);
      ok(first.branch.startsWith("agent/"), first.branch);
      ok(first.branch.includes("local-aaa111"), first.branch);
      ok(worktree.isAgentWorktreePath(first.path), first.path);
      equal(await branchExists(repo, first.branch), true);
      equal(await branchExists(repo, second.branch), true);

      // Tulis di satu worktree tidak muncul di worktree lain maupun working tree utama.
      await Deno.writeTextFile(join(first.path, "satu.txt"), "dari run 1\n");
      await Deno.writeTextFile(join(second.path, "dua.txt"), "dari run 2\n");
      equal(await exists(join(repo, "satu.txt")), false);
      equal(await exists(join(repo, "dua.txt")), false);
      equal(await exists(join(second.path, "satu.txt")), false);
      equal(await exists(join(first.path, "dua.txt")), false);
      // File yang sudah di-commit (README) tetap ada di kedua worktree.
      equal(await exists(join(first.path, "README.md")), true);
      equal(await exists(join(second.path, "README.md")), true);

      const list = await worktree.listAgentWorktrees(repo);
      equal(list.length, 2);
      const firstSummary = list.find((item) => item.path === resolve(first.path));
      ok(firstSummary, "worktree pertama harus terdaftar");
      equal(firstSummary?.branch, first.branch);
      equal(firstSummary?.baseBranch, "main");
      equal(firstSummary?.commits, 0);
      equal(firstSummary?.dirty, true);

      const diff = await worktree.agentWorktreeDiff(repo, first.path);
      equal(diff.branch, first.branch);
      ok(diff.files.some((file) => file.path === "satu.txt"), JSON.stringify(diff.files));
      equal(diff.files.some((file) => file.path === "dua.txt"), false);
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  },
});

Deno.test({
  name: "worktree agent: buang worktree menghapus folder, branch, dan menolak path asing",
  ignore: !GIT,
  fn: async () => {
    const repo = await initRepo();
    try {
      const handle = await worktree.createAgentWorktree({
        workspace: repo,
        projectId: "proj-2",
        label: "LOCAL-DISCARD",
      });
      await Deno.writeTextFile(join(handle.path, "x.txt"), "x\n");

      const result = await worktree.discardAgentWorktree(repo, handle.path);
      equal(result.branch, handle.branch);
      equal(result.branchDeleted, true);
      equal(result.path, resolve(handle.path));
      equal(await exists(handle.path), false);
      equal(await branchExists(repo, handle.branch), false);
      equal((await worktree.listAgentWorktrees(repo)).length, 0);

      // Guard: path di luar `{appDataDir}/agent-worktrees` tidak boleh dihapus.
      await rejects(() => worktree.discardAgentWorktree(repo, join(repo, "src")));
      const stray = join(repo, "berkas-penting.txt");
      await Deno.writeTextFile(stray, "jangan dihapus\n");
      await rejects(() => worktree.discardAgentWorktree(repo, stray));
      equal(await exists(stray), true);
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  },
});

Deno.test({
  name: "worktree agent: merge & cherry-pick membawa hasil ke branch lokal",
  ignore: !GIT,
  fn: async () => {
    const repo = await initRepo();
    try {
      const handle = await worktree.createAgentWorktree({
        workspace: repo,
        projectId: "proj-3",
        label: "LOCAL-MERGE",
      });
      await Deno.writeTextFile(join(handle.path, "fitur.txt"), "isi fitur\n");

      const merged = await worktree.mergeAgentWorktree(repo, handle.path, "merge");
      equal(merged.branch, handle.branch);
      equal(merged.mode, "merge");
      ok(merged.commit !== null, "perubahan worktree harus di-commit dulu");
      equal(await Deno.readTextFile(join(repo, "fitur.txt")), "isi fitur\n");
      const log = await runGit(repo, ["log", "-1", "--pretty=%s"]);
      ok(log.stdout.includes(handle.branch), log.stdout);

      const second = await worktree.createAgentWorktree({
        workspace: repo,
        projectId: "proj-3",
        label: "LOCAL-PICK",
      });
      await Deno.writeTextFile(join(second.path, "dua.txt"), "isi dua\n");
      const picked = await worktree.mergeAgentWorktree(repo, second.path, "cherry-pick");
      equal(picked.mode, "cherry-pick");
      equal(await Deno.readTextFile(join(repo, "dua.txt")), "isi dua\n");
      // Working tree utama bersih: tidak ada perubahan yang tertinggal.
      const status = await runGit(repo, ["status", "--porcelain"]);
      equal(status.stdout.trim(), "");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  },
});

Deno.test({
  name: "worktree agent: cleanup membuang worktree yatim dan menyisakan yang dipakai run",
  ignore: !GIT,
  fn: async () => {
    const repo = await initRepo();
    try {
      const keep = await worktree.createAgentWorktree({
        workspace: repo,
        projectId: "proj-4",
        label: "LOCAL-KEEP",
      });
      const orphan = await worktree.createAgentWorktree({
        workspace: repo,
        projectId: "proj-4",
        label: "LOCAL-ORPHAN",
      });
      await Deno.writeTextFile(join(orphan.path, "yatim.txt"), "y\n");

      const cleaned = await worktree.cleanupAgentWorktrees({
        workspaces: [repo],
        keepPaths: [keep.path],
      });
      equal(cleaned.removed.length, 1);
      equal(cleaned.removed[0], resolve(orphan.path));
      equal(cleaned.kept, 1);
      equal(await exists(orphan.path), false);
      equal(await exists(keep.path), true);
      equal((await worktree.listAgentWorktrees(repo)).length, 1);

      // Folder sisa (tidak terdaftar sebagai worktree git) juga dibersihkan.
      const stray = join(worktree.agentWorktreeRoot(), "proj-4", "sisa-crash");
      await Deno.mkdir(stray, { recursive: true });
      const again = await worktree.cleanupAgentWorktrees({
        workspaces: [repo],
        keepPaths: [keep.path],
      });
      ok(again.prunedDirs >= 1, `prunedDirs=${again.prunedDirs}`);
      equal(await exists(stray), false);
      equal(await exists(keep.path), true);
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  },
});

Deno.test({
  name: "worktree agent: create ditolak bila workspace bukan repo git",
  ignore: !GIT,
  fn: async () => {
    const plain = await Deno.makeTempDir({ prefix: "agent-wt-plain-" });
    try {
      const input = { workspace: plain, projectId: "proj-5", label: "LOCAL-NOGIT" };
      await rejects(() => worktree.createAgentWorktree(input), /repo git|bukan git/i);
    } finally {
      await Deno.remove(plain, { recursive: true });
    }
  },
});

Deno.test("chat_runs: worktree_path/branch dipersist dan dipakai saat hydrate", async () => {
  const root = await Deno.makeTempDir({ prefix: "agent-wt-persist-" });
  const worktreeDir = await Deno.makeTempDir({ prefix: "agent-wt-root-" });
  try {
    await Deno.writeTextFile(join(root, "note.txt"), "v0\n");
    await Deno.writeTextFile(join(worktreeDir, "note.txt"), "v0\n");
    const project = await createProject({
      id: crypto.randomUUID(),
      name: "Agent Worktree Persist",
      workspacePath: root,
    });

    const run = makeRun(project.id, worktreeDir);
    run.worktreePath = worktreeDir;
    run.worktreeBranch = "agent/local-persist";
    setRun(run);
    await persistChatRun(run, "running");
    equal((await getChatRun(run.id))?.worktree_path, worktreeDir);
    equal((await getChatRun(run.id))?.worktree_branch, "agent/local-persist");

    // Satu perubahan diterapkan di dalam worktree (bukan di working tree utama).
    const call = {
      id: crypto.randomUUID(),
      name: "write_file",
      arguments: JSON.stringify({ path: "note.txt", content: "v1\n" }),
    };
    const prepared = await prepareWriteChange(run, call);
    if (!prepared.change) throw new Error(prepared.result || "no_change");
    await writeWorkspaceFile(worktreeDir, "note.txt", "v1\n");
    await recordAppliedWrite(run, prepared.change, true);

    run.finishedAt = Date.now();
    await persistChatRun(run, "review");
    equal((await getChatRun(run.id))?.status, "review");

    // Restart: run dipulihkan dengan workspace = root worktree, bukan workspace utama.
    deleteRun(run.id);
    equal(getRun(run.id), undefined);
    const hydrated = await hydrateChatRun(run.id);
    equal(hydrated?.workspace, worktreeDir);
    equal(hydrated?.worktreePath, worktreeDir);
    equal(hydrated?.worktreeBranch, "agent/local-persist");
    equal(await Deno.readTextFile(join(root, "note.txt")), "v0\n");
    equal(await Deno.readTextFile(join(worktreeDir, "note.txt")), "v1\n");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(worktreeDir, { recursive: true });
  }
});

Deno.test("chat_runs: run tanpa worktree tetap tidak meninggalkan record", async () => {
  const root = await Deno.makeTempDir({ prefix: "agent-wt-plainrun-" });
  try {
    const project = await createProject({
      id: crypto.randomUUID(),
      name: "Agent Worktree Guard",
      workspacePath: root,
    });
    const run = makeRun(project.id, root);
    setRun(run);
    await persistChatRun(run, "running");
    equal((await getChatRun(run.id))?.worktree_path, null);

    run.finishedAt = Date.now();
    await persistChatRun(run, "review");
    equal(await getChatRun(run.id), null);
    deleteRun(run.id);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("worktree agent: buang worktree ditolak selama run masih memakainya", async () => {
  const repo = await Deno.makeTempDir({ prefix: "agent-wt-live-" });
  const live = join(worktree.agentWorktreeRoot(), "proj-live", "run-live");
  const run = makeRun("proj-live", live);
  run.worktreePath = live;
  try {
    setRun(run);
    await rejects(() => worktree.discardAgentWorktree(repo, live), /run aktif|masih dipakai/i);
    equal(await exists(live), false);
  } finally {
    deleteRun(run.id);
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("chat_runs: dua run worktree paralel tetap punya record masing-masing", async () => {
  const root = await Deno.makeTempDir({ prefix: "agent-wt-parallel-" });
  try {
    const project = await createProject({
      id: crypto.randomUUID(),
      name: "Agent Worktree Parallel",
      workspacePath: root,
    });
    const first = makeRun(project.id, join(root, "wt-a"));
    first.sessionId = "agent-worktree-par-a";
    first.worktreePath = join(root, "wt-a");
    first.worktreeBranch = "agent/local-par-a";
    const second = makeRun(project.id, join(root, "wt-b"));
    second.sessionId = "agent-worktree-par-b";
    second.worktreePath = join(root, "wt-b");
    second.worktreeBranch = "agent/local-par-b";

    setRun(first);
    await persistChatRun(first, "running");
    setRun(second);
    await persistChatRun(second, "running");

    // Record run pertama tidak boleh dipangkas saat run kedua selesai: worktree-nya
    // masih dirujuk record itu, kalau hilang cleanup yatim akan menghapusnya.
    first.finishedAt = Date.now();
    await persistChatRun(first, "review");
    second.finishedAt = Date.now();
    await persistChatRun(second, "review");

    equal((await getChatRun(first.id))?.worktree_branch, "agent/local-par-a");
    equal((await getChatRun(second.id))?.worktree_branch, "agent/local-par-b");

    deleteRun(first.id);
    deleteRun(second.id);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test({
  name: "worktree agent: cleanup temp data dir",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    closeDb();
    Deno.env.delete("RND_APP_DATA_DIR");
    await Deno.remove(dataDir, { recursive: true });
  },
});
