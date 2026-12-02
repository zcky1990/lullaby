/**
 * Helper FS generik ber-root — dipakai fitur Menu API (LOCAL-A96517).
 *
 * `src/fs/workspace.ts` hanya bisa menulis di dalam `workspace_path` project.
 * Collection mode git menyimpan file di **worktree terpisah** di luar repo
 * (`{appDataDir}/worktrees/<project>/<collection>`), jadi butuh helper yang sama
 * kuatnya tetapi menerima root arbitrer.
 *
 * Aturan keamanan (sama seperti `resolveWithin`):
 * - path relatif tidak boleh keluar dari root (`..` ditolak),
 * - symlink yang menunjuk keluar root ditolak (dicek lewat `realPath` komponen
 *   terdekat yang ada),
 * - file dibatasi `MAX_WITHIN_BYTES` (512 KB) saat baca.
 */
import { dirname, resolve, sep } from "node:path";

export const MAX_WITHIN_BYTES = 512 * 1024;

/** Resolve `rel` di dalam `root`; `null` bila escape / root tidak ada. */
export function resolveWithinRoot(root: string, rel: string): string | null {
  const rootAbs = resolve(root);
  let realRoot: string;
  try {
    realRoot = Deno.realPathSync(rootAbs);
  } catch {
    return null;
  }

  const target = resolve(rootAbs, rel && rel.length > 0 ? rel : ".");
  if (target !== rootAbs && !target.startsWith(rootAbs + sep)) return null;

  let probe = target;
  while (true) {
    try {
      const realProbe = Deno.realPathSync(probe);
      if (realProbe === realRoot || realProbe.startsWith(realRoot + sep)) return target;
      return null;
    } catch {
      const parent = dirname(probe);
      if (parent === probe) return null;
      probe = parent;
    }
  }
}

export interface WithinFile {
  content: string;
  size: number;
  truncated: boolean;
}

/** Baca file di dalam root (cap 512 KB, tidak melewati symlink keluar root). */
export async function readWithinRoot(root: string, rel: string): Promise<WithinFile> {
  const file = resolveWithinRoot(root, rel);
  if (!file) throw new Error(`Path di luar root: ${rel}`);
  const stat = await Deno.stat(file).catch(() => null);
  if (!stat?.isFile) throw new Error(`File tidak ditemukan: ${rel}`);
  const bytes = await Deno.readFile(file);
  const truncated = bytes.length > MAX_WITHIN_BYTES;
  return {
    content: new TextDecoder().decode(bytes.subarray(0, MAX_WITHIN_BYTES)),
    size: stat.size,
    truncated,
  };
}

/** Tulis file di dalam root (folder parent dibuat otomatis, ukuran dibatasi). */
export async function writeWithinRoot(
  root: string,
  rel: string,
  content: string,
): Promise<void> {
  const file = resolveWithinRoot(root, rel);
  if (!file) throw new Error(`Path di luar root: ${rel}`);
  const bytes = new TextEncoder().encode(content);
  if (bytes.byteLength > MAX_WITHIN_BYTES) {
    throw new Error(`File terlalu besar (maks ${MAX_WITHIN_BYTES} byte): ${rel}`);
  }
  await Deno.mkdir(dirname(file), { recursive: true });
  await Deno.writeTextFile(file, content);
}

/** Hapus file di dalam root; `false` bila file tidak ada. */
export async function removeWithinRoot(root: string, rel: string): Promise<boolean> {
  const file = resolveWithinRoot(root, rel);
  if (!file) throw new Error(`Path di luar root: ${rel}`);
  const stat = await Deno.stat(file).catch(() => null);
  if (!stat) return false;
  if (!stat.isFile) throw new Error(`Bukan file: ${rel}`);
  await Deno.remove(file);
  return true;
}

/** `true` bila path ada di dalam root. */
export async function existsWithinRoot(root: string, rel: string): Promise<boolean> {
  const file = resolveWithinRoot(root, rel);
  if (!file) return false;
  return await Deno.stat(file).then(() => true).catch(() => false);
}

/**
 * Daftar file (relatif) di dalam root, rekursif, melewati `.git` dan symlink.
 * Dipakai loader defect-tolerant store-git.
 */
export async function listFilesWithinRoot(
  root: string,
  options: { maxFiles?: number; maxDepth?: number } = {},
): Promise<string[]> {
  const maxFiles = options.maxFiles ?? 5000;
  const maxDepth = options.maxDepth ?? 12;
  const files: string[] = [];

  const walk = async (rel: string, depth: number): Promise<void> => {
    if (depth > maxDepth || files.length >= maxFiles) return;
    const dir = resolveWithinRoot(root, rel);
    if (!dir) return;
    const entries: Deno.DirEntry[] = [];
    try {
      for await (const entry of Deno.readDir(dir)) entries.push(entry);
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.isSymlink) continue;
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory) await walk(child, depth + 1);
      else if (entry.isFile) files.push(child);
    }
  };

  await walk("", 0);
  return files;
}

/** Normalisasi path relatif ke bentuk `a/b/c` tanpa leading/trailing slash. */
export function normalizeRelPath(rel: string): string {
  return rel.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/** Validasi path relatif: tanpa `..`, tanpa segmen kosong ganda, tanpa kontrol. */
export function isSafeRelPath(rel: string): boolean {
  const value = normalizeRelPath(rel);
  if (value.length > 900) return false;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32) return false;
  }
  const parts = value.split("/");
  return parts.every((part) => part !== ".." && part !== ".");
}

/** `true` bila `child` berada di dalam `parent` (path absolut, sudah dinormalisasi). */
export function isPathInside(parent: string, child: string): boolean {
  const base = resolve(parent);
  const target = resolve(child);
  return target === base || target.startsWith(base + sep);
}
