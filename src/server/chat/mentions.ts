/**
 * NEXT-3 (LOCAL-6EBB0E) — resolver `@ Context Mention` untuk chat.
 *
 * Composer mengirim daftar mention (`{ kind, value, source }`) bersama pesan;
 * modul ini mengubahnya menjadi blok teks konteks yang dilampirkan ke turn
 * user (`ChatAttachment`), jadi model menerima isi file/dokumen/tiket/diff
 * tanpa perlu memanggil tool satu per satu.
 *
 * Aturan penting:
 * 1. **Semua** mention di-resolve di server saat pesan dikirim (klien hanya
 *    menyimpan chip + nilai mentah). Satu mention gagal → seluruh kirim gagal
 *    dengan pesan jelas (`MentionResolveError`), bukan crash 500.
 * 2. `@api` tidak pernah menuliskan kredensial: header/query bertanda `secret`
 *    atau bernama sensitif (`authorization`, `cookie`, `x-api-key`, …), blok
 *    `auth`, dan nilai `Bearer …` di body diganti `***`.
 * 3. `@problems` hanya memakai field yang di-whitelist (path, baris, kolom,
 *    severity, pesan, sumber) — payload diagnostics datang dari webview
 *    (marker Monaco tidak ada di server), jadi field lain dibuang.
 */

import { readWithinRoot } from "../../fs/paths-root.ts";
import { getDiff, getStatus } from "../../integrations/git.ts";
import * as localApiStore from "../api-client/store-local.ts";
import * as gitApiStore from "../api-client/store-git.ts";
import type { ApiCollection, ApiRequestRecord } from "../api-client/types.ts";
import { getDocumentTool } from "./document-tools.ts";
import { getTicketTool } from "./ticket-tools.ts";

export type MentionKind = "file" | "doc" | "ticket" | "git" | "problems" | "api";

export interface MentionProblem {
  path: string;
  line: number;
  column: number;
  severity: string;
  message: string;
  source?: string;
}

export interface MentionRef {
  kind: MentionKind;
  value?: string;
  /** Asal dokumen (`local|docmost|notion|confluence`) atau tiket (`jira|clickup|linear`). */
  source?: string;
  problems?: MentionProblem[];
}

export interface ResolvedMention {
  /** Judul blok konteks di prompt (`--- <name> ---`). */
  name: string;
  text: string;
}

/** Satu mention gagal di-resolve; `message` siap ditampilkan ke user. */
export class MentionResolveError extends Error {
  readonly failures: string[];
  constructor(message: string, failures: string[] = [message]) {
    super(message);
    this.name = "MentionResolveError";
    this.failures = failures;
  }
}

const MAX_MENTION_CHARS = 160_000;
const MAX_GIT_FILES = 12;
const MAX_PROBLEMS = 200;

function clip(text: string, max = MAX_MENTION_CHARS): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n…(dipotong karena terlalu panjang)`;
}

function label(kind: MentionKind, value: string): string {
  const suffix = value ? ` ${value}` : "";
  return `@${kind}${suffix}`;
}

// ---------------------------------------------------------------------------
// @file
// ---------------------------------------------------------------------------
async function resolveFile(workspace: string | null, value: string): Promise<ResolvedMention> {
  const rel = value.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  const name = label("file", rel);
  if (!workspace) {
    throw new MentionResolveError(`${name}: workspace project belum diatur.`);
  }
  if (!rel) {
    throw new MentionResolveError(`${name}: path file kosong.`);
  }
  let content: string;
  try {
    const file = await readWithinRoot(workspace, rel);
    content = file.content;
  } catch (error) {
    const message = (error as Error).message ?? "";
    if (/tidak ditemukan/i.test(message)) {
      throw new MentionResolveError(`${name}: file tidak ditemukan di workspace.`);
    }
    throw new MentionResolveError(
      `${name}: ${message || "file tidak bisa dibaca."}`,
    );
  }
  if (content.includes("\u0000")) {
    throw new MentionResolveError(`${name}: file biner tidak bisa dilampirkan.`);
  }
  const lines = content.split(/\r?\n/).length;
  const text = [
    `# File: ${rel}`,
    "",
    `- Path: ${rel}`,
    `- Baris: ${lines}`,
    "",
    "---",
    "",
    content,
  ].join("\n");
  return { name: `File ${rel}`, text: clip(text) };
}

// ---------------------------------------------------------------------------
// @doc
// ---------------------------------------------------------------------------
const DOC_SOURCES = new Set(["local", "docmost", "notion", "confluence"]);

function parseToolJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function resolveDoc(
  projectId: string,
  value: string,
  source?: string,
): Promise<ResolvedMention> {
  const name = label("doc", value);
  const id = value.trim();
  if (!id) throw new MentionResolveError(`${name}: path/page id dokumen kosong.`);
  const src = source && DOC_SOURCES.has(source) ? source : "local";
  const args = src === "local" ? { source: "local", path: id } : { source: src, pageId: id };
  const raw = await getDocumentTool(projectId, args);
  if (raw.startsWith("Error:")) {
    throw new MentionResolveError(`${name}: ${raw.slice(6).trim()}`);
  }
  const parsed = parseToolJson(raw);
  const document = parsed?.document as Record<string, unknown> | undefined;
  if (!document) {
    throw new MentionResolveError(`${name}: dokumen tidak ditemukan.`);
  }
  const title = String(document.title ?? id);
  const content = String(document.content ?? "").trim();
  const meta = [`- Sumber: ${src}`];
  if (document.path) meta.push(`- Path: ${String(document.path)}`);
  if (document.id) meta.push(`- Page ID: ${String(document.id)}`);
  const text = [
    `# Dokumen: ${title}`,
    "",
    ...meta,
    "",
    "---",
    "",
    content || "_Dokumen kosong._",
  ].join("\n");
  return { name: `Dokumen ${title}`, text: clip(text) };
}

// ---------------------------------------------------------------------------
// @ticket
// ---------------------------------------------------------------------------
function ticketText(ticket: Record<string, unknown>, fallbackKey: string): string {
  const key = String(ticket.key ?? fallbackKey);
  const meta: string[] = [];
  const add = (name: string, field: unknown) => {
    const text = field === undefined || field === null ? "" : String(field).trim();
    if (text) meta.push(`- ${name}: ${text}`);
  };
  add("Status", ticket.status);
  add("Prioritas", ticket.priority);
  add("Tipe", ticket.type);
  add("Assignee", ticket.assignee);
  add("Reporter", ticket.reporter);
  const labels = Array.isArray(ticket.labels) ? ticket.labels.map(String) : [];
  if (labels.length) meta.push(`- Label: ${labels.join(", ")}`);
  add("Update", ticket.updated);
  add("Link", ticket.url);
  add("Sumber", ticket.source);
  const description = String(ticket.description ?? "").trim();
  const lines = [`# Tiket ${key}: ${String(ticket.summary ?? "")}`.trim(), ""];
  if (meta.length) lines.push(...meta, "");
  lines.push("## Deskripsi", description || "_Tidak ada deskripsi._");
  return lines.join("\n");
}

async function resolveTicket(
  projectId: string,
  value: string,
  source?: string,
): Promise<ResolvedMention> {
  const name = label("ticket", value);
  const idOrKey = value.trim();
  if (!idOrKey) throw new MentionResolveError(`${name}: key/id tiket kosong.`);
  const raw = await getTicketTool(projectId, { id: idOrKey, source });
  if (raw.startsWith("Error:")) {
    throw new MentionResolveError(`${name}: ${raw.slice(6).trim()}`);
  }
  const parsed = parseToolJson(raw);
  const ticket = parsed?.ticket as Record<string, unknown> | undefined;
  if (!ticket) {
    // Output tool dipotong (`clip`) sehingga JSON tidak lagi valid: pakai apa adanya.
    return { name: `Tiket ${idOrKey}`, text: clip(raw) };
  }
  return {
    name: `Tiket ${String(ticket.key ?? idOrKey)}`,
    text: clip(ticketText(ticket, idOrKey)),
  };
}

// ---------------------------------------------------------------------------
// @git
// ---------------------------------------------------------------------------
async function resolveGit(workspace: string | null, value: string): Promise<ResolvedMention> {
  const mode = value.trim().toLowerCase() || "diff";
  const name = label("git", mode);
  if (!workspace) throw new MentionResolveError(`${name}: workspace project belum diatur.`);
  if (mode !== "diff" && mode !== "branch") {
    throw new MentionResolveError(`${name}: pilih "@git diff" atau "@git branch".`);
  }
  let status;
  try {
    status = await getStatus(workspace);
  } catch (error) {
    throw new MentionResolveError(`${name}: ${(error as Error).message}`);
  }
  const files = [...status.staged, ...status.unstaged, ...status.untracked];
  const lines = [
    `# Git: ${mode === "diff" ? "diff belum di-commit" : "branch aktif"}`,
    "",
    `- Branch: ${status.branch}`,
    `- Ahead/Behind: ${status.ahead}/${status.behind}`,
    `- File berubah: ${files.length} (${status.staged.length} staged, ${status.unstaged.length} unstaged, ${status.untracked.length} untracked)`,
    "",
    "## File",
    ...(files.length
      ? files.map((file) =>
        `- ${file.path} (${file.untracked ? "untracked" : file.staged ? "staged" : "unstaged"})`
      )
      : ["_Tidak ada perubahan._"]),
  ];
  if (mode === "branch" || files.length === 0) {
    return { name: `Git ${mode}`, text: clip(lines.join("\n")) };
  }
  const chunks: string[] = [];
  for (const file of files.slice(0, MAX_GIT_FILES)) {
    try {
      const diff = await getDiff(workspace, file.path, file.staged && !file.untracked);
      if (diff.trim()) chunks.push(`### ${file.path}\n${diff.trim()}`);
    } catch (error) {
      chunks.push(`### ${file.path}\n(gagal membaca diff: ${(error as Error).message})`);
    }
  }
  if (files.length > MAX_GIT_FILES) {
    chunks.push(`…(${files.length - MAX_GIT_FILES} file lain tidak disertakan)`);
  }
  const text = [...lines, "", "## Diff", "", ...chunks].join("\n");
  return { name: "Git diff", text: clip(text) };
}

// ---------------------------------------------------------------------------
// @problems
// ---------------------------------------------------------------------------
const SEVERITY_WEIGHT: Record<string, number> = { error: 0, warning: 1, info: 2, hint: 3 };

/**
 * Format diagnostics jadi teks. Hanya field yang di-whitelist yang dipakai —
 * payload dari webview bisa membawa properti lain (mis. data internal Monaco)
 * dan itu tidak boleh ikut masuk prompt.
 */
export function formatProblemsContext(problems: MentionProblem[]): string {
  const clean: MentionProblem[] = [];
  for (const problem of problems) {
    const path = String(problem?.path ?? "").trim();
    const message = String(problem?.message ?? "").trim();
    if (!path || !message) continue;
    clean.push({
      path,
      line: Math.max(1, Number(problem.line) || 1),
      column: Math.max(1, Number(problem.column) || 1),
      severity: String(problem.severity ?? "error").toLowerCase(),
      message,
      ...(problem.source ? { source: String(problem.source) } : {}),
    });
  }
  clean.sort((a, b) =>
    (SEVERITY_WEIGHT[a.severity] ?? 9) - (SEVERITY_WEIGHT[b.severity] ?? 9) ||
    a.path.localeCompare(b.path) ||
    a.line - b.line
  );
  const shown = clean.slice(0, MAX_PROBLEMS);
  const errors = clean.filter((item) => item.severity === "error").length;
  const warnings = clean.filter((item) => item.severity === "warning").length;
  const lines = [
    "# Problems (diagnostics editor)",
    "",
    `- Error: ${errors}`,
    `- Warning: ${warnings}`,
    `- Total ditampilkan: ${shown.length}${
      clean.length > shown.length ? ` dari ${clean.length}` : ""
    }`,
    "",
    "## Daftar",
    ...shown.map((item) =>
      `- ${item.path}:${item.line}:${item.column} [${item.severity}] ${item.message}${
        item.source ? ` (${item.source})` : ""
      }`
    ),
  ];
  return clip(lines.join("\n"));
}

function resolveProblems(value: string, problems?: MentionProblem[]): ResolvedMention {
  const name = label("problems", value);
  if (!problems?.length) {
    throw new MentionResolveError(
      `${name}: tidak ada diagnostics error/warning untuk dilampirkan.`,
    );
  }
  return { name: "@problems", text: formatProblemsContext(problems) };
}

// ---------------------------------------------------------------------------
// @api
// ---------------------------------------------------------------------------
const SENSITIVE_KEY =
  /(authorization|proxy-authorization|cookie|set-cookie|api[-_]?key|x-api-key|access[-_]?token|refresh[-_]?token|token|secret|password|passwd|credential|session)/i;
const REDACTED = "***";

export function isSensitiveKey(name: string): boolean {
  return SENSITIVE_KEY.test(name ?? "");
}

/** Ganti nilai kredensial yang tertulis di teks bebas (`Bearer abc`, `Basic abc`). */
export function redactSecretsInText(text: string): string {
  return text
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{4,}/gi, `$1 ${REDACTED}`)
    .replace(/\b(sk|pk|ghp|gho|xox[bp])[-_][A-Za-z0-9_-]{8,}/gi, REDACTED);
}

function redactJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactJsonValue(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) ? REDACTED : redactJsonValue(item);
    }
    return out;
  }
  if (typeof value === "string") return redactSecretsInText(value);
  return value;
}

/** Body request: JSON di-redaksi per key, teks lain lewat pola kredensial. */
export function redactApiBody(body: ApiRequestRecord["body"]): string {
  const mode = body?.mode ?? "none";
  const raw = String(body?.raw ?? "");
  if (mode === "none" || !raw.trim()) return "";
  if (mode === "json") {
    try {
      return JSON.stringify(redactJsonValue(JSON.parse(raw)), null, 2);
    } catch {
      return redactSecretsInText(raw);
    }
  }
  return redactSecretsInText(raw);
}

function keyValueLines(rows: ApiRequestRecord["headers"] | undefined, title: string): string[] {
  const list = (rows ?? []).filter((row) => (row.key ?? "").trim());
  if (!list.length) return [];
  const lines = [`## ${title}`];
  for (const row of list) {
    const value = row.secret || isSensitiveKey(row.key) ? REDACTED : redactSecretsInText(row.value);
    const flag = row.enabled === false ? " (nonaktif)" : "";
    lines.push(`- ${row.key}: ${value}${flag}`);
  }
  return [...lines, ""];
}

function authLine(auth: ApiRequestRecord["auth"]): string | null {
  const type = auth?.type ?? "none";
  if (type === "none") return null;
  const where = auth?.in === "query" ? "query" : "header";
  const keyName = type === "apiKey" && auth?.key ? ` ${auth.key}` : "";
  return `- Auth: ${type}${keyName} di ${where} (kredensial disembunyikan)`;
}

/**
 * Ringkasan satu request Menu API untuk prompt. **Tidak pernah** memuat
 * token/password/secret: header & query sensitif atau bertanda `secret`
 * diredaksi, blok `auth` hanya disebut tipenya, body JSON diredaksi per key.
 */
export function formatApiRequestContext(
  collection: Pick<ApiCollection, "name" | "slug">,
  request: ApiRequestRecord,
): string {
  const lines = [
    `# Request API: ${request.name}`,
    "",
    `- Koleksi: ${collection.name} (${collection.slug})`,
    `- Method: ${(request.method || "GET").toUpperCase()}`,
    `- URL: ${redactSecretsInText(request.url ?? "")}`,
  ];
  if (request.folder) lines.push(`- Folder: ${request.folder}`);
  const auth = authLine(request.auth);
  if (auth) lines.push(auth);
  lines.push("");
  const headers = keyValueLines(request.headers, "Header");
  const query = keyValueLines(request.query, "Query");
  if (headers.length) lines.push(...headers);
  if (query.length) lines.push(...query);
  const body = redactApiBody(request.body);
  if (body) lines.push("## Body", "", body, "");
  const docs = String(request.docs ?? "").trim();
  if (docs) lines.push("## Catatan", "", redactSecretsInText(docs), "");
  return clip(lines.join("\n").trimEnd());
}

function pickRequest(
  collections: ApiCollection[],
  requestsByCollection: Map<string, ApiRequestRecord[]>,
  value: string,
): { collection: ApiCollection; request: ApiRequestRecord } | null {
  const raw = value.trim().replace(/^\/+/, "");
  if (!raw) return null;
  const [collectionPart, ...rest] = raw.split("/");
  const requestSlug = rest.join("/");
  const target = collectionPart.toLowerCase();
  const collection = collections.find((item) =>
    item.slug.toLowerCase() === target || item.name.toLowerCase() === target
  );
  if (!collection) return null;
  const requests = requestsByCollection.get(collection.id) ?? [];
  const request = requestSlug
    ? requests.find((item) => item.slug.toLowerCase() === requestSlug.toLowerCase())
    : requests.length === 1
    ? requests[0]
    : undefined;
  if (!request) return null;
  return { collection, request };
}

async function resolveApi(projectId: string, value: string): Promise<ResolvedMention> {
  const name = label("api", value);
  if (!value.trim()) {
    throw new MentionResolveError(`${name}: pilih request dari koleksi Menu API.`);
  }
  let collections: ApiCollection[];
  try {
    collections = await localApiStore.listCollections(projectId);
  } catch (error) {
    throw new MentionResolveError(`${name}: ${(error as Error).message}`);
  }
  const requestsByCollection = new Map<string, ApiRequestRecord[]>();
  for (const collection of collections) {
    try {
      const requests = collection.storage === "git"
        ? await gitApiStore.listRequests(collection).catch(() => [])
        : await localApiStore.listRequests(collection.id);
      requestsByCollection.set(collection.id, requests);
    } catch {
      requestsByCollection.set(collection.id, []);
    }
  }
  const found = pickRequest(collections, requestsByCollection, value);
  if (!found) {
    throw new MentionResolveError(
      `${name}: request tidak ditemukan di koleksi Menu API.`,
    );
  }
  return {
    name: `API ${found.collection.slug}/${found.request.slug}`,
    text: formatApiRequestContext(found.collection, found.request),
  };
}

// ---------------------------------------------------------------------------
// Orkestrasi
// ---------------------------------------------------------------------------
async function resolveOne(
  projectId: string,
  workspace: string | null,
  mention: MentionRef,
): Promise<ResolvedMention> {
  const value = String(mention.value ?? "");
  switch (mention.kind) {
    case "file":
      return await resolveFile(workspace, value);
    case "doc":
      return await resolveDoc(projectId, value, mention.source);
    case "ticket":
      return await resolveTicket(projectId, value, mention.source);
    case "git":
      return await resolveGit(workspace, value);
    case "problems":
      return resolveProblems(value, mention.problems);
    case "api":
      return await resolveApi(projectId, value);
    default:
      throw new MentionResolveError(`@${String(mention.kind)}: kategori mention tidak dikenal.`);
  }
}

/**
 * Resolve semua mention untuk satu pesan.
 *
 * Melempar `MentionResolveError` berisi **semua** mention yang gagal (satu
 * pesan jelas ke user) — pemanggil meneruskannya sebagai HTTP 400.
 */
export async function resolveMentions(
  projectId: string,
  workspace: string | null,
  mentions: MentionRef[],
): Promise<ResolvedMention[]> {
  const resolved: ResolvedMention[] = [];
  const failures: string[] = [];
  const seen = new Set<string>();
  for (const mention of mentions) {
    const key = `${mention.kind}:${String(mention.value ?? "")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      resolved.push(await resolveOne(projectId, workspace, mention));
    } catch (error) {
      if (error instanceof MentionResolveError) {
        failures.push(error.message);
        continue;
      }
      failures.push(
        `${label(mention.kind, String(mention.value ?? ""))}: ${(error as Error).message}`,
      );
    }
  }
  if (failures.length) {
    throw new MentionResolveError(
      `Context mention gagal di-resolve: ${failures.join(" · ")}`,
      failures,
    );
  }
  return resolved;
}
