/**
 * Model + helper **scope & sumber git** untuk collection Menu API.
 *
 * Scope (di mana file collection hidup):
 * - `worktree`  → git **berbeda** dari project: worktree/folder di luar repo
 *   (branch `api/<slug>`), panel API punya tombol Commit/Push sendiri.
 * - `workspace` → git **sama** dengan project: file collection hidup di folder
 *   `api-collections/<slug>` di dalam repo project dan ikut commit/push project
 *   (panel API menyembunyikan Commit/Push/Repair).
 *
 * Sumber (bagaimana lokasi git diisi di wizard):
 * - `existing` → folder/worktree yang sudah ada (atau dibuat baru),
 * - `clone`    → `git clone` repository API dari remote (SSH/HTTPS); branch
 *   mengikuti hasil clone dan bisa diganti setelah setup.
 *
 * Modul ini dipakai server + test; helper URL memakai satu sumber kebenaran
 * `normalizeCloneUrl` dari `src/integrations/git.ts`.
 */
import { isPathInside } from "../../fs/paths-root.ts";
import { normalizeCloneUrl } from "../../integrations/git.ts";

export type ApiGitScope = "worktree" | "workspace";
export type ApiGitSource = "existing" | "clone";
export type ApiCloneProtocol = "ssh" | "https";

export const DEFAULT_GIT_SCOPE: ApiGitScope = "worktree";
export const DEFAULT_GIT_SOURCE: ApiGitSource = "existing";
export const DEFAULT_CLONE_PROTOCOL: ApiCloneProtocol = "https";

/** Folder default collection saat memakai git project (relatif ke workspace). */
export function defaultCollectionFolder(collectionSlug: string): string {
  return `api-collections/${collectionSlug}`;
}

export function normalizeGitScope(value: unknown): ApiGitScope {
  return value === "workspace" ? "workspace" : DEFAULT_GIT_SCOPE;
}

export function normalizeGitSource(value: unknown): ApiGitSource {
  return value === "clone" ? "clone" : DEFAULT_GIT_SOURCE;
}

export function normalizeCloneProtocol(value: unknown): ApiCloneProtocol {
  return value === "ssh" ? "ssh" : DEFAULT_CLONE_PROTOCOL;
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
    return {
      ok: false,
      exists: false,
      empty: false,
      adoptable: false,
      error: "Folder wajib diisi.",
    };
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

// ---------------------------------------------------------------------------
// Sumber clone (Setup Git → "clone dari git remote")
// ---------------------------------------------------------------------------

export interface CloneTargetCheck {
  ok: boolean;
  exists: boolean;
  empty: boolean;
  error?: string;
}

async function dirEntries(path: string): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(path)) {
    if (entry.name === ".DS_Store") continue;
    out.push(entry.name);
  }
  return out;
}

/**
 * Validasi folder tujuan `git clone`:
 * - di luar workspace project (jangan menanam repo di dalam repo project),
 * - belum ada atau kosong (`git clone` menolak folder berisi; adopsi tidak
 *   berlaku di sini karena isi folder akan ditimpa clone).
 */
export async function checkCloneTarget(
  workspacePath: string | null,
  targetPath: string,
): Promise<CloneTargetCheck> {
  const target = targetPath.trim().replace(/\/+$/, "");
  if (!target) {
    return { ok: false, exists: false, empty: false, error: "Folder tujuan clone wajib diisi." };
  }
  if (workspacePath && isPathInside(workspacePath, target)) {
    return {
      ok: false,
      exists: false,
      empty: false,
      error: "Folder clone tidak boleh di dalam workspace project. " +
        "Clone selalu memakai repo sendiri di luar repo project.",
    };
  }
  if (workspacePath && isPathInside(target, workspacePath)) {
    return {
      ok: false,
      exists: false,
      empty: false,
      error: "Folder clone tidak boleh menjadi parent workspace project.",
    };
  }

  const stat = await Deno.stat(target).catch(() => null);
  if (!stat) return { ok: true, exists: false, empty: true };
  if (!stat.isDirectory) {
    return {
      ok: false,
      exists: true,
      empty: false,
      error: `Folder tujuan clone bukan direktori: ${target}`,
    };
  }
  const entries = await dirEntries(target).catch(() => []);
  if (entries.length === 0) return { ok: true, exists: true, empty: true };
  return {
    ok: false,
    exists: true,
    empty: false,
    error: `Folder tujuan clone harus kosong (ada: ${entries.slice(0, 5).join(", ")}). ` +
      "Pilih folder lain.",
  };
}

/**
 * `true` bila URL memuat kredensial (`user:token@host`). Token tidak pernah
 * disimpan aplikasi, jadi lebih aman ditolak dengan pesan jelas daripada
 * di-strip diam-diam (clone lalu gagal auth tanpa sebab yang kelihatan).
 */
export function hasEmbeddedCredentials(url: string): boolean {
  const raw = url.trim();
  if (!/^(https?|git|ssh):\/\//i.test(raw)) return false;
  const authority = raw.slice(raw.indexOf("//") + 2).split("/")[0] ?? "";
  const at = authority.lastIndexOf("@");
  if (at < 0) return false;
  return authority.slice(0, at).includes(":");
}

export interface CloneUrlResult {
  ok: boolean;
  /** URL yang sudah dinormalisasi ke protokol terpilih (aman untuk `git clone`). */
  url: string;
  error?: string;
}

/**
 * Validasi + normalisasi URL clone ke protokol terpilih.
 *
 * Contoh: `org/repo` + `https` → `https://github.com/org/repo.git`,
 * `https://github.com/org/repo` + `ssh` → `git@github.com:org/repo.git`.
 */
export function resolveCloneUrl(value: string, protocol: unknown): CloneUrlResult {
  const raw = value.trim();
  const mode = normalizeCloneProtocol(protocol);
  if (!raw) return { ok: false, url: "", error: "URL clone wajib diisi." };
  if (hasEmbeddedCredentials(raw)) {
    return {
      ok: false,
      url: "",
      error: "Jangan menempelkan token/kredensial di URL. " +
        "Pakai git credential helper atau SSH key supaya kredensial tidak tersimpan.",
    };
  }
  try {
    const url = normalizeCloneUrl(raw, mode);
    return { ok: true, url };
  } catch (error) {
    return {
      ok: false,
      url: "",
      error: `${(error as Error).message} Contoh: ${
        mode === "ssh" ? "git@github.com:org/repo.git" : "https://github.com/org/repo.git"
      }`,
    };
  }
}

/** Protokol yang tersirat dari URL remote (dipakai saat repair/re-clone). */
export function protocolFromUrl(url: string): ApiCloneProtocol {
  return /^(git@|ssh:\/\/)/i.test(url.trim()) ? "ssh" : DEFAULT_CLONE_PROTOCOL;
}
