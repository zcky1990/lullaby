/**
 * Resolusi path preview tanpa menyentuh DB (PREVIEW-01).
 *
 * Dipisah dari `routes/preview.ts` supaya bisa diuji tanpa menyiapkan database
 * (`routes/preview.ts` mengimpor `db.ts` untuk mengambil `workspace_path`).
 *
 * Aturan keamanan tetap satu pintu:
 * - `parsePreviewPath()` (di `preview-mime.ts`) menolak traversal / dotfile,
 * - `resolveWithinRoot()` (di `fs/paths-root.ts`) menolak symlink keluar root.
 */
import { resolveWithinRoot } from "../fs/paths-root.ts";
import { parsePreviewPath } from "./preview-mime.ts";

export const PREVIEW_PREFIX = "/preview/";

/** Batas ukuran file yang boleh disajikan (video di workspace bisa besar). */
export const MAX_PREVIEW_BYTES = 25 * 1024 * 1024;

export interface PreviewRoute {
  projectId: string;
  /** Path mentah (belum di-decode) sesudah `/preview/<projectId>/`. */
  rawPath: string;
}

/**
 * Cocokkan `pathname` dengan route preview. `null` = bukan route preview
 * (lanjut ke handler lain / SPA fallback).
 */
export function matchPreviewRoute(pathname: string): PreviewRoute | null {
  if (!pathname.startsWith(PREVIEW_PREFIX)) return null;
  const rest = pathname.slice(PREVIEW_PREFIX.length);
  const slash = rest.indexOf("/");
  const projectId = (slash < 0 ? rest : rest.slice(0, slash)).trim();
  if (!projectId) return null;
  const rawPath = slash < 0 ? "" : rest.slice(slash + 1);
  return { projectId, rawPath };
}

export type PreviewFileResult =
  | { ok: true; filePath: string; path: string; size: number }
  | { ok: false; status: number; reason: string };

/** Respons teks polos untuk error preview (tidak pernah HTML). */
export function plainText(body: string, status: number, extra?: Record<string, string>): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

/**
 * Resolve path **yang sudah lolos `parsePreviewPath()`** ke file di dalam root.
 *
 * Direktori (termasuk root) dilayani sebagai `index.html` supaya membuka
 * `/preview/<id>/dist/` tetap menampilkan halamannya.
 */
export async function resolvePreviewPath(
  root: string,
  decodedPath: string,
): Promise<PreviewFileResult> {
  const target = resolveWithinRoot(root, decodedPath || ".");
  if (!target) return { ok: false, status: 403, reason: "path_out_of_root" };

  let filePath = target;
  let relPath = decodedPath;
  let stat = await Deno.stat(target).catch(() => null);

  if (stat?.isDirectory) {
    relPath = decodedPath ? `${decodedPath}/index.html` : "index.html";
    const indexPath = resolveWithinRoot(root, relPath);
    if (!indexPath) return { ok: false, status: 403, reason: "path_out_of_root" };
    filePath = indexPath;
    stat = await Deno.stat(filePath).catch(() => null);
  }

  if (!stat?.isFile) return { ok: false, status: 404, reason: "not_found" };
  if (stat.size > MAX_PREVIEW_BYTES) return { ok: false, status: 413, reason: "too_large" };
  return { ok: true, filePath, path: relPath, size: stat.size };
}

/** Varian yang menerima path mentah dari URL (decode + validasi + resolve). */
export async function resolvePreviewFile(
  root: string,
  rawPath: string,
): Promise<PreviewFileResult> {
  const parsed = parsePreviewPath(rawPath);
  if (!parsed.ok) return { ok: false, status: parsed.status, reason: parsed.reason };
  return await resolvePreviewPath(root, parsed.path);
}
