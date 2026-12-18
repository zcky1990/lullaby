/**
 * NEXT-1 (LOCAL-435FC7): tool file lanjutan untuk agent chat.
 *
 * Dengan hanya `list_files` / `read_file` / `write_file`, agent boros token
 * (setiap perubahan menulis ulang seluruh file) dan tidak bisa mencari apa pun.
 * Modul ini menambah:
 * - `find_files(glob)`  → daftar path dari indeks workspace (`listWorkspaceFiles`),
 * - `search_files(...)` → cari teks/regex dengan filter path + limit,
 * - `edit_file`         → patch parsial (`old_string` → `new_string`),
 * - `delete_file`       → hapus file.
 *
 * `edit_file` dan `delete_file` tidak menulis langsung: keduanya hanya
 * **merencanakan** perubahan (`planFileMutation`) supaya `review.ts` bisa
 * menyusun hunk diff dan menampilkannya di tab Review sebelum diterapkan.
 */
import {
  listWorkspaceFiles,
  readWorkspaceFile,
  removeWorkspaceFile,
  writeWorkspaceFile,
} from "../../fs/workspace.ts";

const DEFAULT_FIND_LIMIT = 100;
const MAX_FIND_LIMIT = 1000;
const DEFAULT_SEARCH_LIMIT = 40;
const MAX_SEARCH_LIMIT = 200;
const MAX_INDEX_FILES = 3000;
const MAX_SEARCH_BYTES = 8_000_000;
const MAX_QUERY_LENGTH = 300;
const MAX_PREVIEW = 240;

/** Nama tool yang mengubah isi file (dipakai untuk pesan hasil). */
export type FileMutationTool = "write_file" | "edit_file" | "delete_file";

export interface FileMutationPlan {
  tool: FileMutationTool;
  path: string;
  action: "create" | "update" | "delete";
  before: string;
  after: string;
}

export type FileMutationResult = { plan: FileMutationPlan } | { error: string };

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

function escapeRegExp(value: string): string {
  return value.replace(REGEX_SPECIALS, "\\$&");
}

/**
 * Ubah glob sederhana menjadi RegExp: `*` (satu folder), `**` (lintas folder),
 * `?` (satu karakter), `{a,b}` (pilihan). Glob tanpa `/` dicocokkan ke nama file
 * di kedalaman mana pun, jadi `*.ts` = `**\/*.ts`.
 */
export function globToRegExp(glob: string): RegExp {
  let pattern = glob.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  if (!pattern) pattern = "**/*";
  if (!pattern.includes("/")) pattern = `**/${pattern}`;

  let source = "";
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") {
          index += 1;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
        continue;
      }
      source += "[^/]*";
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    if (char === "{") {
      const close = pattern.indexOf("}", index);
      if (close > index) {
        const options = pattern.slice(index + 1, close)
          .split(",")
          .map((item) => escapeRegExp(item.trim()));
        source += `(?:${options.join("|")})`;
        index = close;
        continue;
      }
    }
    source += char.replace(REGEX_SPECIALS, "\\$&");
  }

  try {
    return new RegExp(`^${source}$`);
  } catch {
    // Glob tidak valid → tidak ada yang cocok (lebih aman dari pada `.*`).
    return /^$/;
  }
}

function normalizeRel(rel: string): string {
  return rel.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function clampLimit(raw: unknown, fallback: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(Math.trunc(value), max);
}

function noWorkspace(): string {
  return "Error: workspace belum diatur untuk project ini.";
}

export async function findFilesTool(
  workspace: string | null,
  args: Record<string, unknown>,
): Promise<string> {
  if (!workspace) return noWorkspace();
  const glob = typeof args.glob === "string" ? args.glob.trim() : "";
  const effective = glob || "**/*";
  const limit = clampLimit(args.limit, DEFAULT_FIND_LIMIT, MAX_FIND_LIMIT);

  const index = await listWorkspaceFiles(workspace);
  const matcher = globToRegExp(effective);
  const matched = index.files.filter((file) => matcher.test(file));
  const files = matched.slice(0, limit);

  return JSON.stringify(
    {
      glob: effective,
      total: matched.length,
      returned: files.length,
      truncated: index.truncated || matched.length > files.length,
      files,
      ...(matched.length > files.length
        ? { hint: "Persempit glob atau naikkan limit agar daftar lebih tepat." }
        : {}),
    },
    null,
    2,
  );
}

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
}

export interface SearchFilesResult {
  matches: SearchMatch[];
  scanned: number;
  truncated: boolean;
  error?: string;
}

function matchesPathPrefix(prefix: string, path: string): boolean {
  if (!prefix) return true;
  return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * Cari teks/regex di workspace dengan filter path + batas hasil, memakai indeks
 * dan pembaca file dari `src/fs/workspace.ts`.
 */
export async function searchFilesInWorkspace(
  root: string,
  query: string,
  options: {
    regex?: boolean;
    caseSensitive?: boolean;
    path?: string;
    limit?: number;
  } = {},
): Promise<SearchFilesResult> {
  const raw = query.trim();
  if (!raw) return { matches: [], scanned: 0, truncated: false, error: "query wajib diisi." };
  if (raw.length > MAX_QUERY_LENGTH) {
    return {
      matches: [],
      scanned: 0,
      truncated: false,
      error: `Query terlalu panjang (maks ${MAX_QUERY_LENGTH}).`,
    };
  }

  const caseSensitive = Boolean(options.caseSensitive);
  const limit = clampLimit(options.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);

  let regex: RegExp | null = null;
  if (options.regex) {
    try {
      regex = new RegExp(raw, caseSensitive ? "" : "i");
    } catch (error) {
      return {
        matches: [],
        scanned: 0,
        truncated: false,
        error: `Regex tidak valid: ${(error as Error).message}`,
      };
    }
  }

  const index = await listWorkspaceFiles(root, MAX_INDEX_FILES);
  const prefix = normalizeRel(options.path ?? "");
  const files = index.files.filter((file) => matchesPathPrefix(prefix, file));

  const matches: SearchMatch[] = [];
  let scanned = 0;
  let scannedBytes = 0;
  let truncated = index.truncated;

  for (const path of files) {
    if (scanned >= MAX_INDEX_FILES) {
      truncated = true;
      break;
    }
    let file;
    try {
      file = await readWorkspaceFile(root, path);
    } catch {
      continue;
    }
    scanned += 1;
    scannedBytes += file.size;
    if (file.binary || !file.content) {
      if (scannedBytes >= MAX_SEARCH_BYTES) {
        truncated = true;
        break;
      }
      continue;
    }
    const lines = file.content.split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      let column = -1;
      if (regex) {
        const match = regex.exec(line);
        if (match) column = match.index;
      } else {
        const haystack = caseSensitive ? line : line.toLowerCase();
        const needle = caseSensitive ? raw : raw.toLowerCase();
        column = haystack.indexOf(needle);
      }
      if (column < 0) continue;
      matches.push({
        path,
        line: lineIndex + 1,
        column: column + 1,
        preview: line.trim().slice(0, MAX_PREVIEW),
      });
      if (matches.length >= limit) {
        return { matches, scanned, truncated: true };
      }
    }
    if (scannedBytes >= MAX_SEARCH_BYTES) {
      truncated = true;
      break;
    }
  }

  return { matches, scanned, truncated };
}

export async function searchFilesTool(
  workspace: string | null,
  args: Record<string, unknown>,
): Promise<string> {
  if (!workspace) return noWorkspace();
  const query = typeof args.query === "string" ? args.query : "";
  if (!query.trim()) return "Error: query wajib diisi.";
  const path = typeof args.path === "string" ? args.path.trim() : "";
  const limit = clampLimit(args.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);

  const result = await searchFilesInWorkspace(workspace, query, {
    regex: args.regex === true,
    caseSensitive: args.caseSensitive === true,
    ...(path ? { path } : {}),
    limit,
  });
  if (result.error) return `Error: ${result.error}`;

  return JSON.stringify(
    {
      query,
      regex: args.regex === true,
      path: path || ".",
      total: result.matches.length,
      scanned: result.scanned,
      truncated: result.truncated,
      matches: result.matches,
    },
    null,
    2,
  );
}

export interface EditArgs {
  path: string;
  oldString: string;
  newString: string;
  replaceAll: boolean;
}

export function parseEditArgs(
  args: Record<string, unknown>,
): { ok: true; value: EditArgs } | { ok: false; error: string } {
  const path = typeof args.path === "string" ? args.path.trim() : "";
  if (!path) return { ok: false, error: "path wajib diisi." };
  const oldString = typeof args.old_string === "string" ? args.old_string : "";
  if (!oldString) {
    return {
      ok: false,
      error: "old_string wajib diisi (string kosong akan cocok di semua tempat).",
    };
  }
  const newString = typeof args.new_string === "string" ? args.new_string : "";
  return {
    ok: true,
    value: { path, oldString, newString, replaceAll: args.replace_all === true },
  };
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

export type EditContentResult =
  | { ok: true; content: string; replacements: number }
  | { ok: false; error: string };

/**
 * Patch teks literal (bukan regex). Gagal dengan pesan jelas bila `old_string`
 * tidak ditemukan atau tidak unik (butuh `replaceAll` eksplisit).
 */
export function applyEditToContent(
  before: string,
  oldString: string,
  newString: string,
  replaceAll = false,
): EditContentResult {
  if (!oldString) return { ok: false, error: "old_string wajib diisi." };

  const total = countOccurrences(before, oldString);
  if (total === 0) {
    return {
      ok: false,
      error: "old_string tidak ditemukan. Baca ulang file (read_file) lalu salin teksnya persis.",
    };
  }
  if (total > 1 && !replaceAll) {
    return {
      ok: false,
      error: `old_string muncul ${total}x di file ini; tambahkan konteks agar unik, ` +
        "atau set replace_all: true untuk mengganti semuanya.",
    };
  }

  if (replaceAll) {
    return {
      ok: true,
      content: before.split(oldString).join(newString),
      replacements: total,
    };
  }

  const index = before.indexOf(oldString);
  const content = before.slice(0, index) + newString + before.slice(index + oldString.length);
  return { ok: true, content, replacements: 1 };
}

async function readExisting(
  workspace: string,
  path: string,
): Promise<{ exists: boolean; content: string; binary: boolean }> {
  try {
    const file = await readWorkspaceFile(workspace, path);
    return { exists: true, content: file.binary ? "" : file.content, binary: file.binary };
  } catch {
    return { exists: false, content: "", binary: false };
  }
}

/** Rencanakan perubahan isi file (belum menulis apa pun ke disk). */
export async function planFileMutation(
  workspace: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<FileMutationResult> {
  const rawPath = typeof args.path === "string" ? args.path.trim() : "";
  if (!rawPath) return { error: "path wajib diisi." };
  const path = normalizeRel(rawPath).replace(/^(\.\/)+/, "");

  if (toolName === "edit_file") {
    const parsed = parseEditArgs(args);
    if (!parsed.ok) return { error: parsed.error };
    const current = await readExisting(workspace, path);
    if (!current.exists) return { error: `File tidak ditemukan: ${path}.` };
    if (current.binary) {
      return { error: `${path} adalah file biner; edit_file tidak didukung.` };
    }
    const edited = applyEditToContent(
      current.content,
      parsed.value.oldString,
      parsed.value.newString,
      parsed.value.replaceAll,
    );
    if (!edited.ok) return { error: edited.error };
    return {
      plan: {
        tool: "edit_file",
        path,
        action: "update",
        before: current.content,
        after: edited.content,
      },
    };
  }

  if (toolName === "delete_file") {
    const current = await readExisting(workspace, path);
    if (!current.exists) return { error: `File tidak ditemukan: ${path}.` };
    return {
      plan: { tool: "delete_file", path, action: "delete", before: current.content, after: "" },
    };
  }

  const content = String(args.content ?? "");
  const current = await readExisting(workspace, path);
  return {
    plan: {
      tool: "write_file",
      path,
      action: current.exists ? "update" : "create",
      before: current.content,
      after: content,
    },
  };
}

/** Terapkan rencana perubahan ke disk. */
export async function applyFileMutation(
  workspace: string,
  plan: FileMutationPlan,
): Promise<string> {
  if (plan.action === "delete") {
    await removeWorkspaceFile(workspace, plan.path);
    return `Deleted ${plan.path}.`;
  }
  await writeWorkspaceFile(workspace, plan.path, plan.after);
  if (plan.tool === "edit_file") {
    return `Edited ${plan.path} (${plan.after.length} chars).`;
  }
  return `Wrote ${plan.path} (${plan.after.length} chars).`;
}
