/**
 * NEXT-18: tool read-only Doc Studio ("Izinkan baca kode workspace").
 *
 * Sengaja TIDAK memakai katalog tool chat (`src/server/chat/tools.ts`) yang
 * berisi `write_file`/`edit_file`/`delete_file`/terminal: Doc Studio hanya
 * boleh membaca. Allowlist di bawah adalah satu-satunya pintu eksekusi, jadi
 * nama tool lain (termasuk tool tulis) selalu ditolak walau model memanggilnya.
 */
import { listDirectory, readWorkspaceFile } from "../../fs/workspace.ts";
import { searchFilesTool } from "../chat/file-tools.ts";
import type { ToolDef } from "../chat/types.ts";

/** Nama tool yang boleh dijalankan Doc Studio (read-only). */
export const DOC_STUDIO_TOOL_NAMES = ["list_files", "read_file", "search_files"] as const;

const ALLOWED: ReadonlySet<string> = new Set(DOC_STUDIO_TOOL_NAMES);

const MAX_TOOL_RESULT = 24_000;

export const DOC_STUDIO_READ_TOOLS: ToolDef[] = [
  {
    name: "list_files",
    description:
      "List files and directories at a path relative to the workspace root (read-only).",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Relative path (default root)." } },
    },
  },
  {
    name: "read_file",
    description: "Read a text file from the workspace (read-only).",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Relative file path." } },
      required: ["path"],
    },
  },
  {
    name: "search_files",
    description:
      "Search text inside workspace files. Returns path, line, column, and a preview per match " +
      "(read-only). Prefer this over reading whole files when looking for a symbol or string.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text or regex to search for." },
        regex: { type: "boolean", description: "Treat query as a regex (default false)." },
        caseSensitive: { type: "boolean", description: "Case-sensitive search (default false)." },
        path: { type: "string", description: "Optional relative path to limit the search." },
        limit: { type: "number", description: "Max matches (1–200, default 40)." },
      },
      required: ["query"],
    },
  },
];

/** Apakah tool boleh dijalankan Doc Studio? Hanya tiga tool baca di atas. */
export function isDocStudioReadTool(name: string): boolean {
  return ALLOWED.has(name.trim());
}

export function readOnlyToolError(name: string): string {
  return `Error: tool "${name}" tidak diizinkan. Doc Studio hanya boleh memakai ` +
    `${DOC_STUDIO_TOOL_NAMES.join(", ")} (read-only).`;
}

function asPath(args: Record<string, unknown>): string {
  return typeof args.path === "string" ? args.path.trim() : "";
}

/**
 * Jalankan satu tool baca. Nama di luar allowlist → pesan error (bukan throw),
 * jadi loop agent Doc Studio tidak pernah menulis file.
 */
export async function executeDocStudioTool(
  workspace: string | null,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  if (!isDocStudioReadTool(name)) return readOnlyToolError(name);
  if (!workspace) return "Error: workspace project belum diatur.";

  const tool = name.trim();
  if (tool === "list_files") {
    const listing = await listDirectory(workspace, asPath(args));
    return JSON.stringify(listing.entries).slice(0, MAX_TOOL_RESULT);
  }
  if (tool === "search_files") {
    return (await searchFilesTool(workspace, args)).slice(0, MAX_TOOL_RESULT);
  }
  const path = asPath(args);
  if (!path) return "Error: path wajib diisi.";
  const file = await readWorkspaceFile(workspace, path);
  if (file.binary) return "(binary file, not shown)";
  return `${file.content.slice(0, MAX_TOOL_RESULT)}${file.truncated ? "\n… (dipotong)" : ""}`;
}
