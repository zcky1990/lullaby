/**
 * Model + helper **scope git** untuk collection Menu API.
 *
 * Ada dua pilihan saat Setup Git:
 * - `worktree`  → git **berbeda** dari project: worktree terpisah di luar repo
 *   (branch `api/<slug>`), panel API punya tombol Commit/Push sendiri.
 * - `workspace` → git **sama** dengan project: file collection hidup di folder
 *   `api-collections/<slug>` di dalam repo project dan ikut commit/push project
 *   (panel API menyembunyikan Commit/Push/Repair).
 *
 * Modul ini murni (tanpa Deno/React) supaya dipakai di server dan di test.
 */
import { isPathInside } from "../../fs/paths-root.ts";

export type ApiGitScope = "worktree" | "workspace";

export const DEFAULT_GIT_SCOPE: ApiGitScope = "worktree";

/** Folder default collection saat memakai git project (relatif ke workspace). */
export function defaultCollectionFolder(collectionSlug: string): string {
  return `api-collections/${collectionSlug}`;
}

export function normalizeGitScope(value: unknown): ApiGitScope {
  return value === "workspace" ? "workspace" : DEFAULT_GIT_SCOPE;
}

export interface SharedTargetCheck {
  ok: boolean;
  exists: boolean;
  empty: boolean;
  adoptable: boolean;
  error?: string;
}

function normalizeRel(folder: string): string {
  return folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/**
 * Validasi folder collection **di dalam repo project** (scope `workspace`).
 *
 * Berbeda dari `checkWorktreeTarget` (yang justru menolak folder di dalam
 * workspace), di sini folder **wajib** berada di dalam workspace dan tidak boleh
 * sama dengan root repo — supaya scaffold tidak menimpa file project.
 */
export async function checkSharedTarget(
  workspacePath: string,
  folder: string,
): Promise<SharedTargetCheck> {
  const rel = normalizeRel(folder);
  if (!rel) {
    return { ok: false, exists: false, empty: false, adoptable: false, error: "Folder wajib diisi." };
  }
  const target = `${workspacePath.replace(/\/+$/, "")}/${rel}`;
  if (!isPathInside(workspacePath, target)) {
    return {
      ok: false,
      exists: false,
      empty: false,
      adoptable: false,
      error: `Folder harus di dalam workspace project (${rel}).`,
    };
  }

  const stat = await Deno.stat(target).catch(() => null);
  if (!stat) return { ok: true, exists: false, empty: true, adoptable: false };
  if (!stat.isDirectory) {
    return {
      ok: false,
      exists: true,
      empty: false,
      adoptable: false,
      error: `Folder bukan direktori: ${rel}`,
    };
  }

  let count = 0;
  for await (const entry of Deno.readDir(target)) {
    if (entry.name === ".DS_Store") continue;
    count += 1;
    if (count > 0) break;
  }
  if (count === 0) return { ok: true, exists: true, empty: true, adoptable: false };

  const meta = await Deno.readTextFile(`${target}/api-collection.json`).catch(() => null);
  if (meta === null) {
    return {
      ok: false,
      exists: true,
      empty: false,
      adoptable: false,
      error: `Folder ${rel} tidak kosong dan tidak berisi api-collection.json.`,
    };
  }
  try {
    const parsed = JSON.parse(meta) as Record<string, unknown>;
    if (typeof parsed.name !== "string" || !parsed.name.trim()) {
      return {
        ok: false,
        exists: true,
        empty: false,
        adoptable: false,
        error: "api-collection.json tidak valid: field `name` wajib diisi.",
      };
    }
  } catch {
    return {
      ok: false,
      exists: true,
      empty: false,
      adoptable: false,
      error: "api-collection.json tidak valid (JSON rusak).",
    };
  }
  return { ok: true, exists: true, empty: false, adoptable: true };
}

/** `true` bila folder ini aman dihapus sebagai collection milik aplikasi. */
export function isDiscardableSharedFolder(
  workspacePath: string | null,
  folderPath: string | null,
): boolean {
  if (!workspacePath || !folderPath) return false;
  const workspace = workspacePath.replace(/\/+$/, "");
  const folder = folderPath.replace(/\/+$/, "");
  if (workspace === folder) return false;
  return isPathInside(workspace, folder);
}
