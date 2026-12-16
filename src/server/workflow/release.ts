/**
 * PROD-9 (LOCAL-C93056) — helper release checklist.
 *
 * Dipakai oleh workflow `.workflows/release-checklist.yaml` (dipanggil sebagai
 * `deno run -A src/server/workflow/release.ts`) dan oleh test
 * `test/release-workflow.test.ts`.
 *
 * Aksi (`RELEASE_ACTION`): `changelog` | `plan` | `bump` | `commit-tag` | `pr-link`.
 *
 * Keselamatan: `dry_run` **default aktif** (`RELEASE_DRY_RUN`/`dry_run` kosong
 * dianggap `1`) — tidak menulis file version, tidak `git add`/`commit`/`tag`,
 * dan **tidak pernah push** kecuali `push=1` (atau `RELEASE_PUSH=1`).
 */
import { join } from "node:path";
import {
  checkGitRepository,
  commit as gitCommit,
  createTag,
  getStatus,
  type GitCommit,
  latestTag,
  logRange,
  normalizeWorkspacePath,
  runGit,
  stageAll,
} from "../../integrations/git.ts";

export type CommitCategory = "breaking" | "feat" | "fix" | "other";

export type BumpLevel = "major" | "minor" | "patch";

const VERSION_FILES = ["deno.json", "package.json"];
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const VERSION_KEY_RE = /("version"\s*:\s*")([^"]*)(")/;
const DEFAULT_COMMIT_LIMIT = 100;
const CATEGORY_ORDER: CommitCategory[] = ["breaking", "feat", "fix", "other"];
const CATEGORY_LABEL: Record<CommitCategory, string> = {
  breaking: "Breaking Changes",
  feat: "Features",
  fix: "Fixes",
  other: "Lainnya",
};

export interface Semver {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
}

export function parseSemver(value: string): Semver | null {
  const match = SEMVER_RE.exec(value.trim().replace(/^v/i, ""));
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4],
  };
}

export function formatSemver(version: Semver): string {
  const base = `${version.major}.${version.minor}.${version.patch}`;
  return version.prerelease ? `${base}-${version.prerelease}` : base;
}

export function bumpSemver(current: string, level: BumpLevel): string {
  const parsed = parseSemver(current);
  if (!parsed) throw new Error(`Versi sekarang tidak valid: ${current}`);
  if (level === "major") return `${parsed.major + 1}.0.0`;
  if (level === "minor") return `${parsed.major}.${parsed.minor + 1}.0`;
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

/**
 * `target` boleh level (`major|minor|patch`), versi eksplisit (`X.Y.Z` / `vX.Y.Z`),
 * atau kosong / `auto` → pakai `fallbackLevel` (default `patch`).
 */
export function resolveTargetVersion(
  current: string,
  target: string | undefined,
  fallbackLevel: BumpLevel = "patch",
): string {
  const raw = (target ?? "").trim();
  const value = raw === "" || raw === "auto" ? fallbackLevel : raw;
  const level = value.toLowerCase();
  if (level === "major" || level === "minor" || level === "patch") {
    return bumpSemver(current, level);
  }
  const parsed = parseSemver(value);
  if (!parsed) {
    throw new Error(`Versi target tidak valid: ${target} (pakai X.Y.Z atau major|minor|patch)`);
  }
  return formatSemver(parsed);
}

export interface VersionSource {
  /** Nama file relatif workspace (`deno.json` / `package.json`). */
  file: string;
  path: string;
  version: string;
  text: string;
}

export function readVersionFromJson(text: string): string | null {
  const match = VERSION_KEY_RE.exec(text);
  const value = match?.[2]?.trim() ?? "";
  return value || null;
}

/** Tulis ulang nilai `"version"` tanpa mengubah format/indentasi file. */
export function rewriteVersionInJson(text: string, version: string): string {
  if (!readVersionFromJson(text)) throw new Error("Field `version` tidak ditemukan di file.");
  return text.replace(
    VERSION_KEY_RE,
    (_all: string, pre: string, _old: string, post: string) => `${pre}${version}${post}`,
  );
}

export async function detectVersionSource(cwd: string): Promise<VersionSource | null> {
  for (const file of VERSION_FILES) {
    const path = join(cwd, file);
    const text = await Deno.readTextFile(path).catch(() => null);
    if (text === null) continue;
    const version = readVersionFromJson(text);
    if (version) return { file, path, version, text };
  }
  return null;
}

export interface VersionBumpResult {
  file: string;
  from: string;
  to: string;
  changed: boolean;
  written: boolean;
  dryRun: boolean;
}

/** Baca versi dari `deno.json`/`package.json` lalu tulis kembali bila tidak dry run. */
export async function bumpVersionFile(input: {
  cwd: string;
  target?: string;
  dryRun?: boolean;
}): Promise<VersionBumpResult> {
  const dryRun = input.dryRun !== false;
  const source = await detectVersionSource(input.cwd);
  if (!source) {
    throw new Error("File versi tidak ditemukan (butuh deno.json atau package.json).");
  }
  const to = resolveTargetVersion(source.version, input.target);
  const nextText = rewriteVersionInJson(source.text, to);
  const changed = nextText !== source.text;
  const written = !dryRun && changed;
  if (written) await Deno.writeTextFile(source.path, nextText);
  return { file: source.file, from: source.version, to, changed, written, dryRun };
}

export function classifySubject(subject: string): CommitCategory {
  const value = subject.trim();
  if (/^[A-Za-z]+(\([^)]*\))?!:/.test(value) || /BREAKING[ -]?CHANGE/i.test(value)) {
    return "breaking";
  }
  if (/^feat(\([^)]*\))?[!:]/i.test(value)) return "feat";
  if (/^fix(\([^)]*\))?[!:]/i.test(value)) return "fix";
  return "other";
}

export interface ReleaseCommit extends GitCommit {
  category: CommitCategory;
}

export function groupCommits(
  commits: Array<{ subject: string }>,
): Record<CommitCategory, string[]> {
  const groups: Record<CommitCategory, string[]> = {
    breaking: [],
    feat: [],
    fix: [],
    other: [],
  };
  for (const item of commits) {
    const subject = (item.subject ?? "").trim();
    if (!subject) continue;
    groups[classifySubject(subject)].push(subject);
  }
  return groups;
}

/** Changelog deterministik (dipakai sebagai bahan prompt LLM & fallback). */
export function renderChangelog(
  groups: Record<CommitCategory, string[]>,
  options: { version: string; date?: string; previousTag?: string },
): string {
  const tag = options.version.startsWith("v") ? options.version : `v${options.version}`;
  const lines: string[] = [`## ${tag}${options.date ? ` — ${options.date}` : ""}`];
  if (options.previousTag) lines.push("", `_Perubahan sejak ${options.previousTag}_`);
  let printed = false;
  for (const category of CATEGORY_ORDER) {
    const items = groups[category] ?? [];
    if (items.length === 0) continue;
    printed = true;
    lines.push("", `### ${CATEGORY_LABEL[category]}`, "");
    for (const item of items) lines.push(`- ${item}`);
  }
  if (!printed) lines.push("", "- Tidak ada perubahan.");
  return lines.join("\n").trimEnd();
}

export function releaseTag(version: string): string {
  const parsed = parseSemver(version);
  if (!parsed) throw new Error(`Versi rilis tidak valid: ${version}`);
  return `v${formatSemver(parsed)}`;
}

export function releaseCommitMessage(tag: string): string {
  return `chore(release): ${tag}`;
}

export async function resolveFromRef(cwd: string, fromRef?: string): Promise<string> {
  const explicit = (fromRef ?? "").trim();
  if (explicit) return explicit;
  return await latestTag(cwd);
}

export interface ReleaseCommits {
  fromRef: string;
  range: string;
  commits: ReleaseCommit[];
}

/** Commit sejak `fromRef` (default: tag terakhir) sampai `HEAD`. */
export async function releaseCommits(
  cwd: string,
  fromRef?: string,
  limit = DEFAULT_COMMIT_LIMIT,
): Promise<ReleaseCommits> {
  const from = await resolveFromRef(cwd, fromRef);
  const range = from ? `${from}..HEAD` : "HEAD";
  const commits = await logRange(cwd, range, limit);
  return {
    fromRef: from,
    range,
    commits: commits.map((item) => ({ ...item, category: classifySubject(item.subject) })),
  };
}

export interface ReleasePlan {
  cwd: string;
  dryRun: boolean;
  push: boolean;
  versionInput: string;
  currentVersion: string;
  nextVersion: string;
  versionFile: string;
  tag: string;
  commitMessage: string;
  fromRef: string;
  range: string;
  commits: ReleaseCommit[];
  groups: Record<CommitCategory, string[]>;
  changelog: string;
  actions: string[];
}

/** Rencana rilis lengkap. **Tidak pernah** menulis file atau menyentuh git. */
export async function planRelease(input: {
  cwd: string;
  version?: string;
  fromRef?: string;
  dryRun?: boolean;
  push?: boolean;
  limit?: number;
}): Promise<ReleasePlan> {
  const dryRun = input.dryRun !== false;
  const push = input.push === true;
  const check = await checkGitRepository(input.cwd);
  if (!check.ok) throw new Error(check.error ?? "Workspace bukan git repository.");

  const source = await detectVersionSource(input.cwd);
  const currentVersion = source?.version ?? "0.0.0";
  const versionInput = (input.version ?? "").trim() || "patch";
  const nextVersion = resolveTargetVersion(currentVersion, versionInput);
  const tag = releaseTag(nextVersion);
  const message = releaseCommitMessage(tag);

  const collected = await releaseCommits(
    input.cwd,
    input.fromRef,
    input.limit ?? DEFAULT_COMMIT_LIMIT,
  );
  const groups = groupCommits(collected.commits);
  const changelog = renderChangelog(groups, {
    version: tag,
    previousTag: collected.fromRef || undefined,
  });

  const versionFile = source?.file ?? "(deno.json / package.json tidak ditemukan)";
  const actions = [
    `baca versi ${currentVersion} dari ${versionFile}`,
    `tulis versi ${nextVersion} ke ${versionFile}`,
    "git add -A",
    `git commit -m "${message}"`,
    `git tag ${tag}`,
    push ? "git push --follow-tags" : "tidak push (set push=1 untuk push)",
  ];

  return {
    cwd: input.cwd,
    dryRun,
    push,
    versionInput,
    currentVersion,
    nextVersion,
    versionFile,
    tag,
    commitMessage: message,
    fromRef: collected.fromRef,
    range: collected.range,
    commits: collected.commits,
    groups,
    changelog,
    actions,
  };
}

export function renderPlanText(plan: ReleasePlan): string {
  const lines = [
    `# Release ${plan.tag} · ${plan.dryRun ? "DRY RUN (tidak ada yang ditulis)" : "EXECUTE"}`,
    `- versi: ${plan.currentVersion} → ${plan.nextVersion} (${plan.versionFile})`,
    `- range git: ${plan.range}${plan.fromRef ? "" : " (tanpa tag sebelumnya)"}`,
    `- commit: ${plan.commits.length}`,
    "",
    "## Rencana aksi",
    ...plan.actions.map((item, index) => `${index + 1}. ${item}`),
    "",
    "## Commit",
    ...(plan.commits.length > 0
      ? plan.commits.map((item) => `- ${item.short} [${item.category}] ${item.subject}`)
      : ["- (tidak ada commit)"]),
  ];
  return lines.join("\n");
}

export interface CommitTagResult {
  dryRun: boolean;
  tag: string;
  message: string;
  committed: boolean;
  tagged: boolean;
  pushed: boolean;
  pushError?: string;
  plan: string[];
  log: string;
}

/**
 * `git add -A` → commit `chore(release): vX.Y.Z` → `git tag vX.Y.Z`.
 * Push hanya bila `push: true`. Dengan `dryRun` (default) tidak ada yang dijalankan.
 */
export async function commitAndTag(input: {
  cwd: string;
  version: string;
  dryRun?: boolean;
  push?: boolean;
  message?: string;
}): Promise<CommitTagResult> {
  const dryRun = input.dryRun !== false;
  const push = input.push === true;
  const tag = releaseTag(input.version);
  const message = input.message?.trim() || releaseCommitMessage(tag);
  const plan = [
    "git add -A",
    `git commit -m "${message}"`,
    `git tag ${tag}`,
    ...(push ? ["git push --follow-tags"] : []),
  ];

  if (dryRun) {
    return {
      dryRun: true,
      tag,
      message,
      committed: false,
      tagged: false,
      pushed: false,
      plan,
      log: `[dry-run] rencana: ${plan.join(" → ")}`,
    };
  }

  const check = await checkGitRepository(input.cwd);
  if (!check.ok) throw new Error(check.error ?? "Workspace bukan git repository.");

  await stageAll(input.cwd);
  const staged = await runGit(input.cwd, ["diff", "--cached", "--quiet"]);
  let committed = false;
  if (staged.code !== 0) {
    await gitCommit(input.cwd, message);
    committed = true;
  }

  const existing = await runGit(input.cwd, ["tag", "--list", tag]);
  if (existing.code === 0 && existing.stdout.trim() === tag) {
    throw new Error(`Tag ${tag} sudah ada — hapus dulu atau pilih versi lain.`);
  }
  await createTag(input.cwd, tag);

  let pushed = false;
  let pushError: string | undefined;
  if (push) {
    const result = await runGit(input.cwd, ["push", "--follow-tags"]);
    if (result.code === 0) {
      pushed = true;
    } else {
      pushError = result.stderr.trim() || result.stdout.trim() || "git push gagal.";
    }
  }

  const lines = [
    committed
      ? `[git] commit dibuat: ${message}`
      : "[git] tidak ada perubahan untuk di-commit — tag dibuat di HEAD",
    `[git] tag dibuat: ${tag}`,
    pushed
      ? "[git] push --follow-tags selesai"
      : pushError
      ? `[git] push gagal: ${pushError}`
      : "[git] push dilewati (push=0)",
  ];

  return {
    dryRun: false,
    tag,
    message,
    committed,
    tagged: true,
    pushed,
    pushError,
    plan,
    log: lines.join("\n"),
  };
}

/**
 * Cari URL PR terbuka untuk branch aktif (PROD-4 / `createPullRequest`).
 * Best-effort: `""` bila project/integrasi GitHub/PR tidak tersedia.
 */
export async function resolvePullRequestUrl(
  input: { cwd: string; branch?: string },
): Promise<string> {
  try {
    const db = await import("../../db/db.ts");
    const { GithubConfig } = await import("../../config/schema.ts");
    const { listPullRequests } = await import("../../integrations/github.ts");

    const target = normalizeWorkspacePath(input.cwd);
    const projects = await db.listProjects();
    const project = projects.find((item) => {
      const workspace = item.workspace_path?.trim();
      return Boolean(workspace) && normalizeWorkspacePath(workspace!) === target;
    });
    if (!project) return "";

    const row = await db.getIntegration(project.id, "github");
    if (!row) return "";

    const parsed = GithubConfig.safeParse(JSON.parse(row.config) as unknown);
    if (!parsed.success) return "";
    const cfg = { ...parsed.data };
    if (!cfg.org || !cfg.repo || !cfg.token?.trim()) return "";

    const branch = input.branch?.trim() || (await getStatus(input.cwd)).branch;
    if (!branch) return "";

    const list = await listPullRequests(cfg, { head: branch, state: "open", limit: 5 });
    if (!list.ok) return "";
    return list.data[0]?.url ?? "";
  } catch {
    return "";
  }
}

/** Tambahkan `key=value` ke `$DAGU_OUTPUT_FILE` (step `outputs:` di workflow). */
async function appendOutputFile(values: Record<string, string>): Promise<void> {
  const file = (Deno.env.get("DAGU_OUTPUT_FILE") ?? "").trim();
  if (!file) return;
  const body = Object.entries(values).map(([key, value]) => `${key}=${value}`).join("\n");
  await Deno.writeTextFile(file, `${body}\n`, { append: true });
}

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  cwd: string;
  version?: string;
  fromRef?: string;
  dryRun?: boolean;
  push?: boolean;
  action?: string;
  branch?: string;
}

/** Inti CLI — dipisah dari `main()` agar bisa diuji tanpa `Deno.exit`. */
export async function runReleaseCli(options: CliOptions): Promise<CliResult> {
  const action = (options.action ?? "plan").trim().toLowerCase() || "plan";
  const dryRun = options.dryRun !== false;
  const push = options.push === true;
  try {
    switch (action) {
      case "changelog": {
        const plan = await planRelease({
          cwd: options.cwd,
          version: options.version,
          fromRef: options.fromRef,
          dryRun,
          push,
        });
        return {
          code: 0,
          stdout: `${renderPlanText(plan)}\n\n## Changelog dasar\n\n${plan.changelog}`,
          stderr: "",
        };
      }
      case "plan": {
        const plan = await planRelease({
          cwd: options.cwd,
          version: options.version,
          fromRef: options.fromRef,
          dryRun,
          push,
        });
        return { code: 0, stdout: renderPlanText(plan), stderr: "" };
      }
      case "bump": {
        const result = await bumpVersionFile({
          cwd: options.cwd,
          target: options.version,
          dryRun,
        });
        const head = result.dryRun
          ? `[dry-run] ${result.file}: ${result.from} → ${result.to} (file TIDAK ditulis)`
          : result.written
          ? `[bump] ${result.file}: ${result.from} → ${result.to} (ditulis)`
          : `[bump] ${result.file}: ${result.from} → ${result.to} (tidak ada perubahan)`;
        await appendOutputFile({ next: result.to });
        return { code: 0, stdout: head, stderr: "" };
      }
      case "commit-tag": {
        const raw = (options.version ?? "").trim();
        let tagVersion = "";
        if (raw && !isLevel(raw)) {
          // Versi eksplisit (biasanya hasil step `version`) — jangan bump dua kali.
          const parsed = parseSemver(raw);
          if (!parsed) throw new Error(`Versi rilis tidak valid: ${raw}`);
          tagVersion = formatSemver(parsed);
        } else {
          const plan = await planRelease({
            cwd: options.cwd,
            version: raw || "patch",
            fromRef: options.fromRef,
            dryRun,
            push,
          });
          tagVersion = plan.nextVersion;
        }
        const result = await commitAndTag({ cwd: options.cwd, version: tagVersion, dryRun, push });
        return {
          code: result.pushError ? 1 : 0,
          stdout: result.log,
          stderr: result.pushError ?? "",
        };
      }
      case "pr-link": {
        const url = await resolvePullRequestUrl({ cwd: options.cwd, branch: options.branch });
        return {
          code: 0,
          stdout: url || "(belum ada PR terbuka untuk branch ini)",
          stderr: "",
        };
      }
      default:
        return { code: 1, stdout: "", stderr: `Aksi tidak dikenal: ${action}` };
    }
  } catch (error) {
    return { code: 1, stdout: "", stderr: (error as Error).message };
  }
}

function isLevel(value: string): boolean {
  const clean = value.trim().toLowerCase();
  return clean === "major" || clean === "minor" || clean === "patch" || clean === "auto" ||
    clean === "";
}

function envFlag(value: string | undefined, fallback: boolean): boolean {
  const clean = (value ?? "").trim().toLowerCase();
  if (!clean) return fallback;
  return !(clean === "0" || clean === "false" || clean === "no" || clean === "off");
}

async function main(): Promise<void> {
  const env = Deno.env.toObject();
  const write = (text: string) => {
    if (!text) return;
    const body = text.endsWith("\n") ? text : `${text}\n`;
    Deno.stdout.write(new TextEncoder().encode(body));
  };
  const result = await runReleaseCli({
    action: env.RELEASE_ACTION ?? "plan",
    cwd: (env.RELEASE_CWD ?? "").trim() || Deno.cwd(),
    version: env.RELEASE_VERSION ?? env.version ?? "patch",
    fromRef: env.RELEASE_FROM_REF ?? env.from_ref ?? "",
    dryRun: envFlag(env.RELEASE_DRY_RUN ?? env.dry_run, true),
    push: envFlag(env.RELEASE_PUSH ?? env.push, false),
    branch: env.RELEASE_BRANCH ?? "",
  });
  write(result.stdout);
  if (result.stderr) Deno.stderr.write(new TextEncoder().encode(`${result.stderr}\n`));
  if (result.code !== 0) Deno.exit(result.code);
}

if (import.meta.main) {
  await main();
}
