import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { appDataDir } from "../core/paths.ts";
import {
  createLlmProvider,
  createProject,
  createRole,
  deleteLlmProvider,
  deleteProject,
  deleteRole,
  listLlmProviders,
  listRoles,
  type ProjectRow,
} from "../db/db.ts";
import { isAuthorized, json, readJson, record } from "./http.ts";
import { projectSlug } from "./skills.ts";
import { parseWorkflow } from "./workflow/parse.ts";
import { syncWorkflowSchedule } from "./workflow/schedule-sync.ts";
import { WorkflowError, type WorkflowDefinition } from "./workflow/types.ts";

/**
 * PROD-7 (LOCAL-CA872D) — project dari template.
 *
 * ```
 * templates/<id>/
 *   template.json     metadata (nama, deskripsi, versi, integrasi, workflow,
 *                     skills, role, llm)
 *   workspace/        isi workspace awal (boleh kosong)
 *   workflows/*.yaml  workflow starter — wajib lolos `parseWorkflow`
 *   skills/*.md       skill workspace (`.agents/skills/<slug>/SKILL.md`)
 *   roles.json        daftar role awal (opsional, array `{ name, persona }`)
 * ```
 *
 * Route (didaftarkan di `main.ts`, `router.ts` tidak diubah):
 * - `GET  /api/templates`
 * - `POST /api/projects/from-template` body `{ templateId, name, workspacePath? }`
 * - `POST /api/projects` dengan `templateId` di body (dipakai UI: `onCreate`
 *   milik `WorkspacePanel` sudah memperbarui daftar project + memilih project
 *   baru, jadi `App.tsx` tidak perlu diubah).
 *
 * Batas keamanan: `.git` tidak disalin, file > 1 MB dilewati, maksimal 500
 * file / 10 MB per template, dan file yang sudah ada di workspace tidak pernah
 * ditimpa (hanya ditulis bila belum ada).
 */
export const TEMPLATE_META_FILE = "template.json";
export const TEMPLATE_WORKSPACE_DIR = "workspace";
export const TEMPLATE_WORKFLOWS_DIR = "workflows";
export const TEMPLATE_SKILLS_DIR = "skills";
export const TEMPLATE_ROLES_FILE = "roles.json";

export const MAX_TEMPLATE_FILES = 500;
export const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;
export const MAX_TEMPLATE_FILE_BYTES = 1024 * 1024;

const TEMPLATE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const SKIPPED_DIRS = new Set([".git"]);

export class TemplateError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

const TemplateRoleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional(),
  persona: z.string().trim().min(1).max(8000),
});

const TemplateLlmSchema = z.object({
  name: z.string().trim().min(1).max(80),
  provider: z.string().trim().min(1).max(40).default("openai"),
  model: z.string().trim().max(200).optional(),
  baseUrl: z.string().trim().max(400).optional(),
  mode: z.enum(["api", "mcp"]).default("api"),
});

const TemplateMetaSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(600).optional(),
  version: z.string().trim().max(40).optional(),
  integrations: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  workflows: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  skills: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  role: TemplateRoleSchema.optional(),
  roles: z.array(TemplateRoleSchema).max(20).optional(),
  llm: z.array(TemplateLlmSchema).max(10).optional(),
});

export type TemplateMeta = z.infer<typeof TemplateMetaSchema>;
export type TemplateRoleSeed = z.infer<typeof TemplateRoleSchema>;
export type TemplateLlmSeed = z.infer<typeof TemplateLlmSchema>;

export interface TemplateSummary {
  id: string;
  name: string;
  description?: string;
  version?: string;
  integrations: string[];
  workflows: string[];
  skills: string[];
  roles: string[];
  workspaceFiles: number;
  /** Terisi bila folder template rusak (mis. tanpa `template.json`). */
  error?: string;
}

export interface TemplateWorkspaceResult {
  path: string;
  written: string[];
  skipped: string[];
}

export interface TemplateSkillSeed {
  slug: string;
  text: string;
}

export interface ApplyTemplateResult {
  project: ProjectRow;
  template: { id: string; name: string; version?: string };
  workspace: TemplateWorkspaceResult;
  workflows: string[];
  skills: string[];
  roles: string[];
  llmProviders: string[];
  /** Integrasi yang diminta template — belum dikonfigurasi (butuh rahasia). */
  integrations: string[];
}

export interface ApplyTemplateOptions {
  name: string;
  workspacePath?: string;
  /** Override folder `templates/` (dipakai test). */
  root?: string;
}

/** Folder `templates/` milik aplikasi (relatif modul, bukan `Deno.cwd()`). */
export function templatesRoot(override?: string): string {
  const raw = override?.trim() || Deno.env.get("RND_TEMPLATES_DIR")?.trim();
  if (raw) return resolve(raw);
  return resolve(fileURLToPath(new URL("../../templates/", import.meta.url)));
}

function normalizeTemplateId(templateId: string): string {
  const id = (templateId ?? "").trim();
  if (!id || id.startsWith(".") || !TEMPLATE_ID_PATTERN.test(id)) {
    throw new TemplateError("template_not_found", `Template "${templateId}" tidak ditemukan.`);
  }
  return id;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch {
    return null;
  }
}

async function readMeta(dir: string, id: string): Promise<TemplateMeta> {
  const file = join(dir, TEMPLATE_META_FILE);
  const raw = await readText(file);
  if (raw === null) {
    throw new TemplateError(
      "template_meta_missing",
      `Template "${id}" tidak punya ${TEMPLATE_META_FILE} (${file}).`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new TemplateError(
      "template_meta_invalid",
      `${TEMPLATE_META_FILE} template "${id}" bukan JSON valid: ${(error as Error).message}`,
    );
  }
  const result = TemplateMetaSchema.safeParse(parsed);
  if (!result.success) {
    throw new TemplateError(
      "template_meta_invalid",
      `${TEMPLATE_META_FILE} template "${id}" tidak valid.`,
      result.error.issues.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`),
    );
  }
  return result.data;
}

async function listFiles(dir: string, extensions: string[]): Promise<string[]> {
  const files: string[] = [];
  try {
    for await (const entry of Deno.readDir(dir)) {
      if (!entry.isFile) continue;
      if (!extensions.some((ext) => entry.name.toLowerCase().endsWith(ext))) continue;
      files.push(join(dir, entry.name));
    }
  } catch {
    return [];
  }
  return files.sort();
}

function slugFromFile(file: string, extensions: string[]): string {
  let name = basename(file);
  for (const ext of extensions) {
    if (name.toLowerCase().endsWith(ext)) {
      name = name.slice(0, -ext.length);
      break;
    }
  }
  return name;
}

export interface TemplateWorkflowSeed {
  slug: string;
  yaml: string;
  definition: WorkflowDefinition;
}

/** Parse semua workflow starter lewat `parseWorkflow`; yang invalid ditolak. */
function collectWorkflowSeeds(
  files: string[],
  meta: TemplateMeta | undefined,
  id: string,
  contents: Map<string, string>,
): TemplateWorkflowSeed[] {
  const bySlug = new Map<string, string>();
  for (const file of files) bySlug.set(slugFromFile(file, [".yaml", ".yml"]), file);

  const wanted = meta?.workflows
    ? meta.workflows.map((name) => slugFromFile(name.trim(), [".yaml", ".yml"]))
    : [...bySlug.keys()];

  const seeds: TemplateWorkflowSeed[] = [];
  const problems: string[] = [];

  for (const slug of wanted) {
    const file = bySlug.get(slug);
    if (!file) {
      problems.push(`${TEMPLATE_WORKFLOWS_DIR}/${slug}.yaml tidak ditemukan`);
      continue;
    }
    const yaml = contents.get(file) ?? "";
    if (!yaml.trim()) {
      problems.push(`${TEMPLATE_WORKFLOWS_DIR}/${slug}.yaml kosong`);
      continue;
    }
    try {
      seeds.push({ slug, yaml, definition: parseWorkflow(yaml, slug) });
    } catch (error) {
      const workflowError = error as WorkflowError;
      const detail = workflowError.issues?.length
        ? `: ${workflowError.issues.join("; ")}`
        : "";
      problems.push(
        `${TEMPLATE_WORKFLOWS_DIR}/${slug}.yaml — ${workflowError.message}${detail}`,
      );
    }
  }

  if (problems.length > 0) {
    throw new TemplateError(
      "template_workflow_invalid",
      `Workflow template "${id}" tidak valid: ${problems.join(" | ")}`,
      problems,
    );
  }
  return seeds;
}

interface PlannedFile {
  rel: string;
  abs: string;
  size: number;
}

async function planWorkspace(
  dir: string,
  id: string,
): Promise<{ files: PlannedFile[]; skipped: string[]; bytes: number }> {
  const files: PlannedFile[] = [];
  const skipped: string[] = [];
  let bytes = 0;

  const walk = async (abs: string, rel: string): Promise<void> => {
    const entries: Deno.DirEntry[] = [];
    try {
      for await (const entry of Deno.readDir(abs)) entries.push(entry);
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      // Symlink dilewati: bisa menunjuk ke luar folder template.
      if (entry.isSymlink) continue;
      const childAbs = join(abs, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory) {
        if (SKIPPED_DIRS.has(entry.name)) continue;
        await walk(childAbs, childRel);
        continue;
      }
      if (!entry.isFile) continue;
      const stat = await Deno.stat(childAbs).catch(() => null);
      if (!stat?.isFile) continue;
      if (stat.size > MAX_TEMPLATE_FILE_BYTES) {
        skipped.push(`${childRel} (> 1 MB)`);
        continue;
      }
      files.push({ rel: childRel, abs: childAbs, size: stat.size });
      bytes += stat.size;
      if (files.length > MAX_TEMPLATE_FILES) {
        throw new TemplateError(
          "template_too_large",
          `Template "${id}" punya lebih dari ${MAX_TEMPLATE_FILES} file.`,
        );
      }
      if (bytes > MAX_TEMPLATE_BYTES) {
        throw new TemplateError(
          "template_too_large",
          `Ukuran template "${id}" melebihi batas ${Math.round(MAX_TEMPLATE_BYTES / 1_000_000)} MB.`,
        );
      }
    }
  };

  await walk(dir, "");
  return { files, skipped, bytes };
}

async function readRolesSeed(
  dir: string,
  meta: TemplateMeta | undefined,
  id: string,
): Promise<TemplateRoleSeed[]> {
  const roles: TemplateRoleSeed[] = [];
  const raw = await readText(join(dir, TEMPLATE_ROLES_FILE));
  if (raw !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new TemplateError(
        "template_roles_invalid",
        `${TEMPLATE_ROLES_FILE} template "${id}" bukan JSON valid: ${(error as Error).message}`,
      );
    }
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === "object" &&
          Array.isArray((parsed as { roles?: unknown }).roles))
      ? (parsed as { roles: unknown[] }).roles
      : null;
    if (!list) {
      throw new TemplateError(
        "template_roles_invalid",
        `${TEMPLATE_ROLES_FILE} template "${id}" harus berupa array role.`,
      );
    }
    for (const item of list) {
      const result = TemplateRoleSchema.safeParse(item);
      if (!result.success) {
        throw new TemplateError(
          "template_roles_invalid",
          `${TEMPLATE_ROLES_FILE} template "${id}" tidak valid.`,
          result.error.issues.map((issue) =>
            `${issue.path.join(".") || "root"}: ${issue.message}`
          ),
        );
      }
      roles.push(result.data);
    }
  }
  for (const role of [meta?.role, ...(meta?.roles ?? [])]) {
    if (role) roles.push(role);
  }
  // Dedup berdasarkan nama (role bersifat global, dipakai lintas project).
  const seen = new Set<string>();
  return roles.filter((role) => {
    const key = role.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Tulis hanya bila file belum ada (tidak pernah menimpa file yang ada). */
async function writeIfAbsent(target: string, data: string | Uint8Array): Promise<boolean> {
  const exists = await Deno.stat(target).then(() => true).catch(() => false);
  if (exists) return false;
  await Deno.mkdir(dirname(target), { recursive: true });
  if (typeof data === "string") {
    await Deno.writeTextFile(target, data, { createNew: true });
  } else {
    await Deno.writeFile(target, data, { createNew: true });
  }
  return true;
}

async function describeTemplate(dir: string, id: string): Promise<TemplateSummary> {
  const meta = await readMeta(dir, id);
  const workflowFiles = await listFiles(join(dir, TEMPLATE_WORKFLOWS_DIR), [".yaml", ".yml"]);
  const skillFiles = await listFiles(join(dir, TEMPLATE_SKILLS_DIR), [".md"]);
  const roles = await readRolesSeed(dir, meta, id);
  const plan = await planWorkspace(join(dir, TEMPLATE_WORKSPACE_DIR), id);

  return {
    id,
    name: meta.name,
    description: meta.description,
    version: meta.version,
    integrations: meta.integrations ?? [],
    workflows: meta.workflows
      ? meta.workflows.map((name) => slugFromFile(name.trim(), [".yaml", ".yml"]))
      : workflowFiles.map((file) => slugFromFile(file, [".yaml", ".yml"])),
    skills: meta.skills
      ? meta.skills.map((name) => slugFromFile(name.trim(), [".md"]))
      : skillFiles.map((file) => slugFromFile(file, [".md"])),
    roles: roles.map((role) => role.name),
    workspaceFiles: plan.files.length,
  };
}

/** Daftar template di folder `templates/` (template rusak tetap dilaporkan). */
export async function listTemplates(
  options: { root?: string } = {},
): Promise<{ root: string; templates: TemplateSummary[] }> {
  const root = templatesRoot(options.root);
  const ids: string[] = [];
  try {
    for await (const entry of Deno.readDir(root)) {
      if (!entry.isDirectory) continue;
      if (!TEMPLATE_ID_PATTERN.test(entry.name)) continue;
      ids.push(entry.name);
    }
  } catch {
    return { root, templates: [] };
  }
  ids.sort((a, b) => a.localeCompare(b));

  const templates: TemplateSummary[] = [];
  for (const id of ids) {
    try {
      templates.push(await describeTemplate(join(root, id), id));
    } catch (error) {
      templates.push({
        id,
        name: id,
        integrations: [],
        workflows: [],
        skills: [],
        roles: [],
        workspaceFiles: 0,
        error: (error as Error).message,
      });
    }
  }
  return { root, templates };
}

/**
 * Buat project baru dari template: `createProject` + salin isi workspace +
 * seed workflow/skill/role/LLM. Semua validasi (metadata, workflow, batas
 * ukuran) dilakukan sebelum menulis apa pun; bila salah satu langkah gagal,
 * project dan file yang sudah sempat dibuat dibatalkan (kompensasi), jadi
 * hasilnya "semua atau tidak sama sekali".
 */
export async function applyTemplate(
  templateId: string,
  options: ApplyTemplateOptions,
): Promise<ApplyTemplateResult> {
  const id = normalizeTemplateId(templateId);
  const root = templatesRoot(options.root);
  const dir = join(root, id);
  const stat = await Deno.stat(dir).catch(() => null);
  if (!stat?.isDirectory) {
    throw new TemplateError("template_not_found", `Template "${id}" tidak ditemukan.`);
  }

  const name = (options.name ?? "").trim();
  if (!name || name.length > 120) {
    throw new TemplateError("invalid_name", "Nama project wajib diisi (maks 120 karakter).");
  }

  const meta = await readMeta(dir, id);

  // --- Rencana (belum ada efek samping) -------------------------------------
  const workflowFiles = await listFiles(join(dir, TEMPLATE_WORKFLOWS_DIR), [".yaml", ".yml"]);
  const workflowContents = new Map<string, string>();
  for (const file of workflowFiles) {
    workflowContents.set(file, await readText(file) ?? "");
  }
  const workflowSeeds = collectWorkflowSeeds(workflowFiles, meta, id, workflowContents);

  const skillFiles = await listFiles(join(dir, TEMPLATE_SKILLS_DIR), [".md"]);
  const wantedSkills = meta?.skills
    ? meta.skills.map((value) => slugFromFile(value.trim(), [".md"]))
    : null;
  const skills: TemplateSkillSeed[] = [];
  for (const file of skillFiles) {
    const slug = slugFromFile(file, [".md"]);
    if (wantedSkills && !wantedSkills.includes(slug)) continue;
    skills.push({ slug, text: await readText(file) ?? "" });
  }

  const roleSeeds = await readRolesSeed(dir, meta, id);
  const llmSeeds = meta.llm ?? [];
  const plan = await planWorkspace(join(dir, TEMPLATE_WORKSPACE_DIR), id);

  // --- Efek samping (dengan kompensasi) -------------------------------------
  const projectId = crypto.randomUUID();
  const workspacePath = options.workspacePath?.trim()
    ? resolve(options.workspacePath.trim())
    : join(appDataDir(), projectSlug(name, projectId), "workspace");

  const createdFiles: string[] = [];
  const createdRoles: string[] = [];
  const createdProviders: string[] = [];
  let project: ProjectRow | null = null;

  try {
    project = await createProject({ id: projectId, name, workspacePath });

    const workspace: TemplateWorkspaceResult = { path: workspacePath, written: [], skipped: [] };
    for (const file of plan.files) {
      const target = join(workspacePath, file.rel);
      const bytes = await Deno.readFile(file.abs);
      if (await writeIfAbsent(target, bytes)) {
        createdFiles.push(target);
        workspace.written.push(file.rel);
      } else {
        workspace.skipped.push(file.rel);
      }
    }

    const writtenWorkflows: string[] = [];
    for (const seed of workflowSeeds) {
      const target = join(workspacePath, ".workflows", `${seed.slug}.yaml`);
      if (await writeIfAbsent(target, seed.yaml)) {
        createdFiles.push(target);
        writtenWorkflows.push(seed.slug);
        await syncWorkflowSchedule(project.id, seed.slug, seed.definition);
      } else {
        workspace.skipped.push(`.workflows/${seed.slug}.yaml`);
      }
    }

    const writtenSkills: string[] = [];
    for (const seed of skills) {
      const target = join(workspacePath, ".agents", "skills", seed.slug, "SKILL.md");
      if (await writeIfAbsent(target, seed.text)) {
        createdFiles.push(target);
        writtenSkills.push(seed.slug);
      } else {
        workspace.skipped.push(`.agents/skills/${seed.slug}/SKILL.md`);
      }
    }

    const existingRoles = new Set((await listRoles()).map((role) => role.name.toLowerCase()));
    const writtenRoles: string[] = [];
    for (const seed of roleSeeds) {
      if (existingRoles.has(seed.name.toLowerCase())) continue;
      const role = await createRole({
        name: seed.name,
        description: seed.description,
        persona: seed.persona,
      });
      createdRoles.push(role.id);
      existingRoles.add(seed.name.toLowerCase());
      writtenRoles.push(role.name);
    }

    const existingProviders = await listLlmProviders();
    const providerKeys = new Set(
      existingProviders.map((row) =>
        `${row.name.toLowerCase()}|${row.provider.toLowerCase()}|${(row.model ?? "").toLowerCase()}`
      ),
    );
    const writtenProviders: string[] = [];
    for (const seed of llmSeeds) {
      const key = `${seed.name.toLowerCase()}|${seed.provider.toLowerCase()}|${
        (seed.model ?? "").toLowerCase()
      }`;
      if (providerKeys.has(key)) continue;
      const provider = await createLlmProvider({
        id: crypto.randomUUID(),
        name: seed.name,
        provider: seed.provider,
        model: seed.model,
        baseUrl: seed.baseUrl,
        mode: seed.mode,
      });
      createdProviders.push(provider.id);
      providerKeys.add(key);
      writtenProviders.push(provider.name);
    }

    await record("project.created", { projectId: project.id, template: id });

    return {
      project,
      template: { id, name: meta.name, version: meta.version },
      workspace,
      workflows: writtenWorkflows,
      skills: writtenSkills,
      roles: writtenRoles,
      llmProviders: writtenProviders,
      integrations: meta.integrations ?? [],
    };
  } catch (error) {
    await rollbackTemplate({
      projectId: project?.id ?? null,
      files: createdFiles,
      roleIds: createdRoles,
      providerIds: createdProviders,
    });
    throw error;
  }
}

async function rollbackTemplate(state: {
  projectId: string | null;
  files: string[];
  roleIds: string[];
  providerIds: string[];
}): Promise<void> {
  for (const file of [...state.files].reverse()) {
    await Deno.remove(file).catch(() => {});
  }
  for (const roleId of state.roleIds) {
    await deleteRole(roleId).catch(() => {});
  }
  for (const providerId of state.providerIds) {
    await deleteLlmProvider(providerId).catch(() => {});
  }
  if (state.projectId) await deleteProject(state.projectId).catch(() => {});
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

const FromTemplateInput = z.object({
  templateId: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  workspacePath: z.string().trim().max(1000).optional(),
});

function templateErrorResponse(error: unknown): Response {
  if (error instanceof TemplateError) {
    return json(
      { error: error.code, message: error.message, details: error.details },
      error.code === "template_not_found" ? 404 : 400,
    );
  }
  return json({ error: "template_failed", message: (error as Error).message }, 400);
}

async function applyFromBody(body: unknown): Promise<Response> {
  const parsed = FromTemplateInput.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
  }
  try {
    const result = await applyTemplate(parsed.data.templateId, {
      name: parsed.data.name,
      workspacePath: parsed.data.workspacePath,
    });
    return json(result, 201);
  } catch (error) {
    return templateErrorResponse(error);
  }
}

export async function handleTemplatesRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const { pathname } = url;
  const method = req.method.toUpperCase();

  if (pathname === "/api/templates") {
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
    if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const { root, templates } = await listTemplates();
    return json({ root, templates });
  }

  if (pathname === "/api/projects/from-template") {
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return await applyFromBody(await readJson(req));
  }

  if (pathname === "/api/projects" && method === "POST") {
    // Hanya bodi dengan `templateId`. Request di-clone supaya router inti tetap
    // bisa membaca bodi yang sama saat tidak ada `templateId`.
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = await readJson(req.clone());
      body = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
    if (!body) return null;
    const templateId = typeof body.templateId === "string" ? body.templateId.trim() : "";
    if (!templateId) return null;
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
    return await applyFromBody(body);
  }

  return null;
}
