import { equal, ok, throws } from "node:assert/strict";
import { join } from "node:path";
import { runGit } from "../src/integrations/git.ts";
import { parseWorkflow } from "../src/server/workflow/parse.ts";
import {
  bumpVersionFile,
  classifySubject,
  commitAndTag,
  formatSemver,
  groupCommits,
  parseSemver,
  planRelease,
  releaseTag,
  renderChangelog,
  resolveTargetVersion,
  rewriteVersionInJson,
  runReleaseCli,
} from "../src/server/workflow/release.ts";

const WORKFLOW_FILE = new URL("../.workflows/release-checklist.yaml", import.meta.url);

async function initRepo(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "release-wf-" });
  await runGit(dir, ["init", "-q"]);
  await runGit(dir, ["config", "user.email", "release@example.com"]);
  await runGit(dir, ["config", "user.name", "Release Bot"]);
  await runGit(dir, ["config", "commit.gpgsign", "false"]);
  await runGit(dir, ["config", "tag.gpgsign", "false"]);
  return dir;
}

async function commitFile(dir: string, file: string, content: string, message: string) {
  await Deno.writeTextFile(join(dir, file), content);
  await runGit(dir, ["add", "-A"]);
  const result = await runGit(dir, ["commit", "-q", "-m", message]);
  equal(result.code, 0, `git commit gagal: ${result.stderr}`);
}

async function tags(dir: string): Promise<string[]> {
  const result = await runGit(dir, ["tag", "--list"]);
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

async function countCommits(dir: string): Promise<number> {
  const result = await runGit(dir, ["rev-list", "--count", "HEAD"]);
  return Number(result.stdout.trim());
}

const DENO_JSON = `{
  "name": "release-demo",
  "version": "0.1.0",
  "tasks": {
    "test": "deno test -A test/"
  }
}
`;

Deno.test(
  "release workflow: parseWorkflow menerima .workflows/release-checklist.yaml",
  async () => {
    const yaml = await Deno.readTextFile(WORKFLOW_FILE);
    const definition = parseWorkflow(yaml, "release-checklist");

    equal(definition.name, "release-checklist");
    equal(definition.type, "graph");
    ok(definition.description && /release/i.test(definition.description));

    const params = new Map(definition.params.map((param) => [param.name, param]));
    equal(params.get("version")?.default, "patch");
    equal(params.get("dry_run")?.default, "1");
    equal(params.get("push")?.default, "0");
    ok(params.has("channel"));
    ok(params.has("from_ref"));
  },
);

Deno.test("release workflow: urutan & dependency step benar", async () => {
  const yaml = await Deno.readTextFile(WORKFLOW_FILE);
  const definition = parseWorkflow(yaml, "release-checklist");

  equal(
    definition.steps.map((step) => step.id).join(","),
    "commits,changelog,version,commit_tag,pr_link,notify",
  );
  equal(
    definition.layers.map((layer) => layer.join(",")).join(" > "),
    "commits > changelog > version > commit_tag > pr_link > notify",
  );

  const byId = new Map(definition.steps.map((step) => [step.id, step]));
  equal(byId.get("commits")!.kind, "shell");
  equal(byId.get("changelog")!.kind, "llm");
  equal(byId.get("version")!.kind, "shell");
  equal(byId.get("commit_tag")!.kind, "shell");
  equal(byId.get("pr_link")!.kind, "shell");
  equal(byId.get("notify")!.kind, "notify");

  equal(byId.get("commits")!.depends.join(","), "");
  equal(byId.get("changelog")!.depends.join(","), "commits");
  equal(byId.get("version")!.depends.join(","), "changelog");
  equal(byId.get("commit_tag")!.depends.join(","), "version");
  equal(byId.get("pr_link")!.depends.join(","), "commit_tag");
  equal(byId.get("notify")!.depends.sort().join(","), "changelog,commit_tag,pr_link");

  // changelog = LLM per kategori; notify = channel dari param + changelog & tautan PR.
  ok(byId.get("changelog")!.with?.prompt?.includes("${COMMITS}"));
  ok(byId.get("changelog")!.with?.system?.includes("Breaking"));
  equal(byId.get("notify")!.notify?.channel, "${params.channel}");
  ok(byId.get("notify")!.notify?.message?.includes("${CHANGELOG}"));
  ok(byId.get("notify")!.notify?.message?.includes("${PR_URL}"));

  // Semua step shell memakai helper release + env aksi yang sesuai.
  equal(byId.get("commits")!.env.RELEASE_ACTION, "changelog");
  equal(byId.get("version")!.env.RELEASE_ACTION, "bump");
  equal(byId.get("commit_tag")!.env.RELEASE_ACTION, "commit-tag");
  equal(byId.get("pr_link")!.env.RELEASE_ACTION, "pr-link");
  equal(byId.get("version")!.outputs.join(","), "VERSION_PLAN,next");
  equal(byId.get("commit_tag")!.env.RELEASE_VERSION, "${steps.version.outputs.next}");
  // Default aman: dry_run dari param (default "1") diteruskan ke semua step git.
  equal(byId.get("commit_tag")!.env.RELEASE_DRY_RUN, "${params.dry_run}");
});

Deno.test("release workflow: dry_run tidak menulis file versi", async () => {
  const dir = await Deno.makeTempDir({ prefix: "release-wf-" });
  try {
    const file = join(dir, "deno.json");
    await Deno.writeTextFile(file, DENO_JSON);

    const planned = await bumpVersionFile({ cwd: dir, target: "minor", dryRun: true });
    equal(planned.file, "deno.json");
    equal(planned.from, "0.1.0");
    equal(planned.to, "0.2.0");
    equal(planned.changed, true);
    equal(planned.written, false);
    equal(await Deno.readTextFile(file), DENO_JSON);

    const applied = await bumpVersionFile({ cwd: dir, target: "minor", dryRun: false });
    equal(applied.written, true);
    const after = await Deno.readTextFile(file);
    equal(JSON.parse(after).version, "0.2.0");
    // Field lain + format tetap utuh (hanya nilai version yang diganti).
    ok(after.includes('"name": "release-demo"'));
    ok(after.includes('"test": "deno test -A test/"'));
    equal(rewriteVersionInJson(DENO_JSON, "9.9.9").includes('"version": "9.9.9"'), true);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("release workflow: dry_run tidak commit & tidak membuat tag", async () => {
  const dir = await initRepo();
  try {
    await commitFile(dir, "deno.json", DENO_JSON, "chore: init");
    const before = await countCommits(dir);

    const dry = await commitAndTag({ cwd: dir, version: "0.2.0", dryRun: true, push: false });
    equal(dry.dryRun, true);
    equal(dry.committed, false);
    equal(dry.tagged, false);
    equal(dry.tag, "v0.2.0");
    ok(dry.plan.includes('git commit -m "chore(release): v0.2.0"'));
    ok(dry.plan.includes("git tag v0.2.0"));
    equal(await countCommits(dir), before);
    equal((await tags(dir)).length, 0);

    // Default (tanpa dryRun) juga harus aman: dianggap dry run.
    const implicitDry = await commitAndTag({ cwd: dir, version: "0.2.0" });
    equal(implicitDry.dryRun, true);
    equal((await tags(dir)).length, 0);

    // Eksekusi nyata: version file boleh berubah karena bump dijalankan terpisah.
    const bumped = await bumpVersionFile({ cwd: dir, target: "minor", dryRun: false });
    equal(bumped.written, true);
    const real = await commitAndTag({ cwd: dir, version: bumped.to, dryRun: false });
    equal(real.dryRun, false);
    equal(real.committed, true);
    equal(real.tagged, true);
    equal(real.pushed, false);
    equal(await countCommits(dir), before + 1);
    equal((await tags(dir)).join(","), "v0.2.0");
    const log = await runGit(dir, ["log", "-1", "--pretty=format:%s"]);
    equal(log.stdout.trim(), "chore(release): v0.2.0");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test(
  "release workflow: planRelease menyusun changelog per kategori tanpa menulis",
  async () => {
    const dir = await initRepo();
    try {
      await commitFile(dir, "deno.json", DENO_JSON, "chore: init");
      await commitFile(dir, "a.txt", "a\n", "feat(api): tambah endpoint release");
      await commitFile(dir, "b.txt", "b\n", "fix: perbaiki tag yang gagal");
      await commitFile(dir, "c.txt", "c\n", "feat!: hapus opsi lama");

      const plan = await planRelease({ cwd: dir, version: "minor", dryRun: true });
      equal(plan.dryRun, true);
      equal(plan.currentVersion, "0.1.0");
      equal(plan.nextVersion, "0.2.0");
      equal(plan.tag, "v0.2.0");
      equal(plan.commitMessage, "chore(release): v0.2.0");
      equal(plan.versionFile, "deno.json");
      equal(plan.range, "HEAD");
      equal(plan.commits.length, 4);
      equal(plan.groups.feat.length, 1);
      equal(plan.groups.fix.length, 1);
      equal(plan.groups.breaking.length, 1);
      ok(plan.actions.includes("git add -A"));
      ok(plan.actions.includes('git commit -m "chore(release): v0.2.0"'));
      ok(plan.actions.includes("git tag v0.2.0"));
      ok(plan.actions.some((action) => /tidak push/.test(action)));
      ok(plan.changelog.includes("## v0.2.0"));
      ok(plan.changelog.includes("### Breaking Changes"));
      ok(plan.changelog.includes("### Features"));
      ok(plan.changelog.includes("### Fixes"));

      // dry run: file & git tidak berubah.
      const text = await Deno.readTextFile(join(dir, "deno.json"));
      equal(JSON.parse(text).version, "0.1.0");
      equal((await tags(dir)).length, 0);
      equal(await countCommits(dir), 4);

      // push hanya muncul bila diminta eksplisit.
      const withPush = await planRelease({ cwd: dir, version: "minor", dryRun: true, push: true });
      ok(withPush.actions.includes("git push --follow-tags"));
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
);

Deno.test("release workflow: changelog memakai range tag terakhir..HEAD", async () => {
  const dir = await initRepo();
  try {
    await commitFile(dir, "deno.json", DENO_JSON, "chore: init");
    await runGit(dir, ["tag", "v0.1.0"]);
    await commitFile(dir, "a.txt", "a\n", "feat: fitur baru");
    await commitFile(dir, "b.txt", "b\n", "fix: bug lama");

    const plan = await planRelease({ cwd: dir, version: "patch", dryRun: true });
    equal(plan.fromRef, "v0.1.0");
    equal(plan.range, "v0.1.0..HEAD");
    equal(plan.nextVersion, "0.1.1");
    equal(plan.commits.length, 2);
    equal(plan.groups.feat.join(","), "feat: fitur baru");
    equal(plan.groups.fix.join(","), "fix: bug lama");

    const explicit = await planRelease({
      cwd: dir,
      version: "0.5.0",
      fromRef: "HEAD~1",
      dryRun: true,
    });
    equal(explicit.range, "HEAD~1..HEAD");
    equal(explicit.nextVersion, "0.5.0");
    equal(explicit.commits.length, 1);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("release workflow: semver, klasifikasi commit, dan render changelog", () => {
  equal(parseSemver("v1.2.3")?.minor, 2);
  equal(formatSemver({ major: 1, minor: 2, patch: 3 }), "1.2.3");
  equal(parseSemver("bukan-versi"), null);
  throws(() => resolveTargetVersion("0.1.0", "next"));

  equal(resolveTargetVersion("1.2.3", ""), "1.2.4");
  equal(resolveTargetVersion("1.2.3", "auto"), "1.2.4");
  equal(resolveTargetVersion("1.2.3", "minor"), "1.3.0");
  equal(resolveTargetVersion("1.2.3", "major"), "2.0.0");
  equal(resolveTargetVersion("1.2.3", "v2.5.0"), "2.5.0");
  equal(releaseTag("2.5.0"), "v2.5.0");

  equal(classifySubject("feat(api): x"), "feat");
  equal(classifySubject("fix: x"), "fix");
  equal(classifySubject("feat!: x"), "breaking");
  equal(classifySubject("refactor: x"), "other");
  equal(classifySubject("fix: BREAKING CHANGE pada config"), "breaking");

  const groups = groupCommits([
    { subject: "feat: satu" },
    { subject: "fix: dua" },
    { subject: "chore: tiga" },
  ]);
  equal(groups.feat.length, 1);
  equal(groups.fix.length, 1);
  equal(groups.other.length, 1);
  equal(groups.breaking.length, 0);

  const changelog = renderChangelog(groups, { version: "v1.0.0", previousTag: "v0.9.0" });
  ok(changelog.includes("## v1.0.0"));
  ok(changelog.includes("sejak v0.9.0"));
  ok(!changelog.includes("Breaking Changes"));
  ok(
    renderChangelog({ breaking: [], feat: [], fix: [], other: [] }, { version: "1.0.0" }).includes(
      "Tidak ada perubahan",
    ),
  );
});

Deno.test("release workflow: CLI dry_run hanya mencetak rencana", async () => {
  const dir = await initRepo();
  try {
    await commitFile(dir, "deno.json", DENO_JSON, "chore: init");
    await commitFile(dir, "a.txt", "a\n", "feat: fitur baru");

    const changelog = await runReleaseCli({
      action: "changelog",
      cwd: dir,
      version: "minor",
      dryRun: true,
    });
    equal(changelog.code, 0);
    ok(changelog.stdout.includes("DRY RUN"));
    ok(changelog.stdout.includes("v0.2.0"));
    ok(changelog.stdout.includes("feat: fitur baru"));

    const bump = await runReleaseCli({ action: "bump", cwd: dir, version: "minor", dryRun: true });
    equal(bump.code, 0);
    ok(bump.stdout.includes("TIDAK ditulis"));
    equal(JSON.parse(await Deno.readTextFile(join(dir, "deno.json"))).version, "0.1.0");

    const commitTag = await runReleaseCli({
      action: "commit-tag",
      cwd: dir,
      version: "0.2.0",
      dryRun: true,
    });
    equal(commitTag.code, 0);
    ok(commitTag.stdout.includes("[dry-run]"));
    equal((await tags(dir)).length, 0);
    equal(await countCommits(dir), 2);

    const unknown = await runReleaseCli({ action: "nope", cwd: dir });
    equal(unknown.code, 1);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
