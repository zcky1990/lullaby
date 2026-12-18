import {
  COMMANDS,
  displayChordString,
  resolveCommandChord,
  type KeybindingOverrides,
} from "@/lib/keybindings";
import type { Project, Role, SkillInfo, WorkflowSummary } from "@/lib/api";
import type { Translator } from "@/lib/i18n";

/**
 * NEXT-13 (LOCAL-F7E518) — penyusun item Command Palette.
 *
 * Semua fungsi di sini murni (menerima data + translator) supaya bisa diuji
 * tanpa React/DOM: `web/src/lib/command-palette.test.ts`.
 */

export interface PaletteItem {
  /** Id unik item (bukan selalu command id — item dinamis memakai prefix). */
  id: string;
  title: string;
  /** Label grup yang ditampilkan di kanan baris. */
  category: string;
  detail?: string;
  /** Label chord siap tampil (`Cmd/Ctrl+Shift+P`). */
  chord?: string | null;
  keywords?: string[];
  run: () => void | Promise<void>;
}

export type PaletteCommandRunner = (
  id: string,
  args?: Record<string, unknown>,
) => void | Promise<void>;

function chordLabel(id: string, overrides?: KeybindingOverrides): string | null {
  const chord = resolveCommandChord(id, overrides);
  return chord ? displayChordString(chord) : null;
}

/** Item untuk seluruh command statis di registry (`COMMANDS`). */
export function buildCommandItems(
  t: Translator,
  run: PaletteCommandRunner,
  overrides?: KeybindingOverrides,
): PaletteItem[] {
  return COMMANDS.map((command) => ({
    id: command.id,
    title: t(command.titleKey),
    category: t(`command.category.${command.category}`),
    chord: chordLabel(command.id, overrides),
    keywords: command.keywords,
    run: () => run(command.id),
  }));
}

export function buildProjectItems(
  t: Translator,
  projects: readonly Project[],
  run: PaletteCommandRunner,
): PaletteItem[] {
  return projects.map((project) => ({
    id: `project:${project.id}`,
    title: t("command.project.switchTitle", { name: project.name }),
    category: t("command.category.project"),
    detail: project.workspace_path ?? undefined,
    keywords: ["project", "proyek", project.name],
    run: () => run("project.switch", { projectId: project.id }),
  }));
}

export function buildWorkflowItems(
  t: Translator,
  workflows: readonly WorkflowSummary[],
  run: PaletteCommandRunner,
): PaletteItem[] {
  return workflows
    .filter((workflow) => !workflow.error)
    .map((workflow) => ({
      id: `workflow:${workflow.slug}`,
      title: t("command.workflow.runTitle", { name: workflow.name }),
      category: t("command.category.workflow"),
      detail: workflow.description ?? workflow.slug,
      keywords: ["workflow", "jalankan", "run", workflow.slug],
      run: () => run("workflow.run", { slug: workflow.slug }),
    }));
}

export function buildRoleItems(
  t: Translator,
  roles: readonly Role[],
  run: PaletteCommandRunner,
): PaletteItem[] {
  return roles.map((role) => ({
    id: `chat.role:${role.id}`,
    title: t("command.chat.startWithRoleTitle", { name: role.name }),
    category: t("command.category.chat"),
    detail: role.description ?? undefined,
    keywords: ["chat", "role", "agen", role.name],
    run: () => run("chat.startWithRole", { roleId: role.id }),
  }));
}

export function buildSkillItems(
  t: Translator,
  skills: readonly SkillInfo[],
  run: PaletteCommandRunner,
): PaletteItem[] {
  return skills.map((skill) => ({
    id: `chat.skill:${skill.name}`,
    title: t("command.chat.startWithSkillTitle", { name: skill.name }),
    category: t("command.category.chat"),
    detail: skill.description,
    keywords: ["chat", "skill", skill.name],
    run: () => run("chat.startWithSkill", { skillName: skill.name }),
  }));
}

/** Skor fuzzy sederhana (pola sama dengan `components/explorer/QuickOpen`). */
export function paletteScore(item: PaletteItem, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const title = item.title.toLowerCase();
  const prefixIndex = title.indexOf(q);
  if (prefixIndex >= 0) return 2000 - prefixIndex * 2 - title.length;

  let position = 0;
  let score = 0;
  let streak = 0;
  for (const char of q) {
    const found = title.indexOf(char, position);
    if (found < 0) break;
    streak = found === position ? streak + 1 : 0;
    score += 10 + streak * 3 - Math.min(found - position, 20);
    position = found + 1;
  }
  if (position > 0 && position >= q.length) return score - title.length;

  const haystack = [item.keywords?.join(" ") ?? "", item.category, item.detail ?? ""]
    .join(" ")
    .toLowerCase();
  return haystack.includes(q) ? 500 - q.length : -1;
}

/** Filter + urutkan item palette berdasarkan query. Query kosong = urutan asli. */
export function filterPaletteItems(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const q = query.trim();
  if (!q) return [...items];
  return items
    .map((item, index) => ({ item, index, score: paletteScore(item, q) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}

/** Bagi item per kategori (urutan kategori = kemunculan pertama). */
export function groupPaletteItems(
  items: readonly PaletteItem[],
): { category: string; items: PaletteItem[] }[] {
  const groups = new Map<string, PaletteItem[]>();
  for (const item of items) {
    const list = groups.get(item.category);
    if (list) list.push(item);
    else groups.set(item.category, [item]);
  }
  return [...groups.entries()].map(([category, list]) => ({ category, items: list }));
}
