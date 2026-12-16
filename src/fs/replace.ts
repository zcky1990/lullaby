/**
 * VSX-6 (LOCAL-D8B3E1): replace teks di seluruh workspace (Find panel).
 *
 * Alur:
 * 1. Kandidat file diambil dari `findInWorkspace` (batas 3000 file / 8 MB / 200 hasil).
 *    Bila hasilnya terpotong (`truncated`) replace **ditolak** — lebih baik gagal total
 *    daripada mengganti sebagian tanpa peringatan.
 * 2. Tiap kandidat di-guard lewat `resolveWithin`, dibaca penuh dari disk, lalu ditulis
 *    ulang memakai `writeWorkspaceFile` (juga lewat `resolveWithin`).
 * 3. File yang sedang dirty di tab editor dikirim klien lewat `skip` dan dilewati
 *    (dilaporkan di `skipped`) supaya edit user tidak tertimpa.
 */
import { findInWorkspace, resolveWithin, writeWorkspaceFile } from "./workspace.ts";

/** Batas panjang query, sama dengan `findInWorkspace`. */
const MAX_QUERY_LENGTH = 300;

export interface WorkspaceReplaceOptions {
  caseSensitive?: boolean;
  regex?: boolean;
  /** Batasi replace ke path relatif tertentu (mis. tombol "replace di file ini"). */
  paths?: string[];
  /** Path relatif yang harus dilewati (file dirty di tab editor). */
  skip?: string[];
}

export interface WorkspaceReplaceFileResult {
  path: string;
  replacements: number;
}

export interface WorkspaceReplaceResult {
  files: WorkspaceReplaceFileResult[];
  total: number;
  skipped: string[];
  truncated: boolean;
  error?: string;
}

function normalizeRel(rel: string): string {
  return rel.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex global untuk satu file; dibuat baru tiap file supaya `lastIndex` bersih. */
function buildRegExp(pattern: string, regexMode: boolean, caseSensitive: boolean): RegExp {
  const source = regexMode ? pattern : escapeRegExp(pattern);
  return new RegExp(source, caseSensitive ? "g" : "gi");
}

function emptyResult(skipped: string[] = [], truncated = false): WorkspaceReplaceResult {
  return { files: [], total: 0, skipped, truncated };
}

export async function replaceInWorkspace(
  root: string,
  query: string,
  replacement: string,
  options: WorkspaceReplaceOptions = {},
): Promise<WorkspaceReplaceResult> {
  const raw = query.trim();
  if (!raw) return { ...emptyResult(), error: "Query wajib diisi." };
  if (raw.length > MAX_QUERY_LENGTH) {
    return { ...emptyResult(), error: "Query terlalu panjang (maks 300)." };
  }

  const regexMode = Boolean(options.regex);
  const caseSensitive = Boolean(options.caseSensitive);

  if (regexMode) {
    try {
      new RegExp(raw, caseSensitive ? "" : "i");
    } catch (error) {
      return { ...emptyResult(), error: `Regex tidak valid: ${(error as Error).message}` };
    }
  }

  const found = await findInWorkspace(root, raw, { caseSensitive, regex: regexMode });
  if (found.error) return { ...emptyResult([], found.truncated), error: found.error };
  if (found.truncated) {
    // Jangan pernah replace sebagian tanpa peringatan: tolak seluruh operasi.
    return {
      ...emptyResult([], true),
      error:
        "Hasil pencarian terpotong (maks 200 hasil / 3000 file / 8 MB). Perbaiki query agar lebih spesifik; replace dibatalkan.",
    };
  }
  if (found.matches.length === 0) return emptyResult();

  const onlyPaths = options.paths?.length
    ? new Set(options.paths.map(normalizeRel).filter(Boolean))
    : null;
  const skipPaths = new Set((options.skip ?? []).map(normalizeRel).filter(Boolean));

  const candidates: string[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const match of found.matches) {
    const path = normalizeRel(match.path);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    if (onlyPaths && !onlyPaths.has(path)) continue;
    if (skipPaths.has(path)) {
      skipped.push(path);
      continue;
    }
    candidates.push(path);
  }

  // Guard path: setiap kandidat wajib tetap di dalam root workspace.
  for (const path of candidates) {
    if (!resolveWithin(root, path)) {
      return { ...emptyResult(skipped), error: `Path di luar workspace: ${path}` };
    }
  }

  const files: WorkspaceReplaceFileResult[] = [];
  let total = 0;

  for (const path of candidates) {
    const abs = resolveWithin(root, path);
    if (!abs) {
      return { ...emptyResult(skipped), error: `Path di luar workspace: ${path}` };
    }

    let content: string;
    try {
      content = await Deno.readTextFile(abs);
    } catch {
      continue;
    }
    if (content.includes("\u0000")) continue;

    const matches = content.match(buildRegExp(raw, regexMode, caseSensitive));
    if (!matches || matches.length === 0) continue;

    const next = regexMode
      ? content.replace(buildRegExp(raw, regexMode, caseSensitive), replacement)
      // Literal: pakai fungsi supaya `$&`/`$1` dari teks pengganti tidak ditafsirkan.
      : content.replace(buildRegExp(raw, regexMode, caseSensitive), () => replacement);
    if (next === content) continue;

    await writeWorkspaceFile(root, path, next);
    files.push({ path, replacements: matches.length });
    total += matches.length;
  }

  return { files, total, skipped, truncated: false };
}
