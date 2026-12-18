/**
 * NEXT-2 (LOCAL-78B1CF): auto-load aturan repo dari `workspace_path`.
 *
 * Sumber (urutan prioritas):
 * 1. `AGENTS.md`
 * 2. `CLAUDE.md`
 * 3. `.lullaby/rules.md`
 * 4. `.lullaby/rules/*.md` (urut nama file)
 *
 * Semua pembacaan lewat `src/fs/workspace.ts` (path-traversal guarded + cap
 * ukuran), jadi file raksasa tidak pernah membuat request chat gagal: isinya
 * dipotong per file dan total, lalu diberi catatan pemotongan.
 */
import { listDirectory, readWorkspaceFile } from "../../fs/workspace.ts";

export const PROJECT_RULE_CANDIDATES = ["AGENTS.md", "CLAUDE.md", ".lullaby/rules.md"];
export const PROJECT_RULES_DIR = ".lullaby/rules";
/** Batas per file yang disuntikkan ke system prompt. */
export const MAX_RULE_FILE_CHARS = 6_000;
/** Batas total seluruh aturan yang disuntikkan. */
export const MAX_RULES_TOTAL_CHARS = 12_000;
export const MAX_RULE_FILES = 12;

export interface ProjectRuleFile {
  path: string;
  chars: number;
  truncated: boolean;
}

export interface ProjectRules {
  files: ProjectRuleFile[];
  text: string;
  truncated: boolean;
  /** File yang ditemukan tetapi tidak ikut disuntikkan (batas total/file). */
  skipped: string[];
}

export interface ProjectRulesOptions {
  maxFileChars?: number;
  maxTotalChars?: number;
  maxFiles?: number;
}

const EMPTY_RULES: ProjectRules = { files: [], text: "", truncated: false, skipped: [] };

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

async function fileExists(workspace: string, rel: string): Promise<boolean> {
  try {
    const file = await readWorkspaceFile(workspace, rel);
    return !file.binary && file.size > 0;
  } catch {
    return false;
  }
}

async function discoverRulePaths(workspace: string, maxFiles: number): Promise<string[]> {
  const paths: string[] = [];
  for (const candidate of PROJECT_RULE_CANDIDATES) {
    if (paths.length >= maxFiles) return paths;
    if (await fileExists(workspace, candidate)) paths.push(candidate);
  }
  try {
    const listing = await listDirectory(workspace, PROJECT_RULES_DIR);
    const names = listing.entries
      .filter((entry) => entry.type === "file" && entry.name.toLowerCase().endsWith(".md"))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
    for (const name of names) {
      if (paths.length >= maxFiles) return paths;
      paths.push(`${PROJECT_RULES_DIR}/${name}`);
    }
  } catch {
    // direktori .lullaby/rules tidak ada — tidak masalah
  }
  return paths;
}

export async function loadProjectRules(
  workspace: string | null,
  options: ProjectRulesOptions = {},
): Promise<ProjectRules> {
  if (!workspace) return { ...EMPTY_RULES };
  const maxFileChars = clampInt(options.maxFileChars, MAX_RULE_FILE_CHARS, 200, 50_000);
  const maxTotalChars = clampInt(options.maxTotalChars, MAX_RULES_TOTAL_CHARS, 400, 100_000);
  const maxFiles = clampInt(options.maxFiles, MAX_RULE_FILES, 1, 50);

  const paths = await discoverRulePaths(workspace, maxFiles);
  const files: ProjectRuleFile[] = [];
  const skipped: string[] = [];
  const sections: string[] = [];
  let used = 0;
  let truncated = false;

  for (const path of paths) {
    let content = "";
    try {
      const read = await readWorkspaceFile(workspace, path);
      if (read.binary) continue;
      content = read.content.trim();
    } catch {
      continue;
    }
    if (!content) continue;
    const remaining = maxTotalChars - used;
    if (remaining <= 0) {
      skipped.push(path);
      truncated = true;
      continue;
    }
    const limit = Math.min(maxFileChars, remaining);
    const sliced = content.slice(0, limit);
    const cut = sliced.length < content.length;
    const block = cut
      ? `${sliced}\n… (dipotong: ${content.length - sliced.length} karakter lagi tidak disuntikkan)`
      : sliced;
    sections.push(`### ${path}\n${block}`);
    used += block.length + path.length + 6;
    files.push({ path, chars: block.length, truncated: cut });
    if (cut) truncated = true;
  }

  return { files, text: sections.join("\n\n"), truncated, skipped };
}

export function projectRulesPrompt(rules: ProjectRules): string {
  if (!rules.files.length || !rules.text.trim()) return "";
  const note = rules.truncated || rules.skipped.length
    ? "\n\n(Catatan: sebagian isi aturan dipotong karena batas ukuran prompt.)"
    : "";
  return `\n\n## Project rules (auto-loaded from the workspace)\n` +
    `These conventions come from the repository itself — read them first and follow them for ` +
    `every answer and tool call.\n\n${rules.text}${note}`;
}
