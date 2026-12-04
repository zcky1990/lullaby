/**
 * Rotasi file backup di `<data dir>/backups` (DATA-3).
 *
 * `GET /api/backup/global?save=1` sudah menyimpan file; modul ini menambah
 * daftar file + pemangkasan "simpan N terakhir" supaya folder tidak tumbuh
 * tanpa batas bila backup dijadwalkan.
 */
import { join } from "node:path";
import { appDataDir } from "../core/paths.ts";

export interface BackupFileInfo {
  name: string;
  bytes: number;
  /** ISO-8601 (mtime file). */
  modifiedAt: string;
}

export const DEFAULT_BACKUP_KEEP = 7;
export const MIN_BACKUP_KEEP = 1;
export const MAX_BACKUP_KEEP = 100;

export function backupsDir(): string {
  return join(appDataDir(), "backups");
}

/** `keep` dari body/query: non-angka → default, dibatasi 1..100. */
export function clampBackupKeep(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_BACKUP_KEEP;
  return Math.min(MAX_BACKUP_KEEP, Math.max(MIN_BACKUP_KEEP, Math.trunc(parsed)));
}

/** Folder `backups/` milik aplikasi, jadi semua `.json` di dalamnya adalah backup. */
export function isBackupFileName(name: string): boolean {
  return name.toLowerCase().endsWith(".json");
}

/** File backup, terbaru lebih dulu. Folder yang belum ada → daftar kosong. */
export async function listBackupFiles(dir: string = backupsDir()): Promise<BackupFileInfo[]> {
  const files: BackupFileInfo[] = [];
  try {
    for await (const entry of Deno.readDir(dir)) {
      if (!entry.isFile || !isBackupFileName(entry.name)) continue;
      try {
        const info = await Deno.stat(join(dir, entry.name));
        files.push({
          name: entry.name,
          bytes: info.size,
          modifiedAt: (info.mtime ?? new Date(0)).toISOString(),
        });
      } catch {
        // File bisa hilang di antara readDir dan stat — lewati saja.
      }
    }
  } catch {
    return [];
  }
  files.sort((a, b) =>
    a.modifiedAt === b.modifiedAt
      ? b.name.localeCompare(a.name)
      : b.modifiedAt.localeCompare(a.modifiedAt)
  );
  return files;
}

/** Hapus file backup terlama, sisakan `keep` terbaru. Mengembalikan nama yang dihapus. */
export async function pruneBackupFiles(dir: string, keep: number): Promise<string[]> {
  const limit = clampBackupKeep(keep);
  const files = await listBackupFiles(dir);
  const removed: string[] = [];
  for (const file of files.slice(limit)) {
    try {
      await Deno.remove(join(dir, file.name));
      removed.push(file.name);
    } catch {
      // Sudah hilang / tidak punya izin — biarkan, jangan gagalkan backup.
    }
  }
  return removed;
}

export async function saveBackupFile(
  dir: string,
  name: string,
  text: string,
): Promise<{ path: string; bytes: number }> {
  await Deno.mkdir(dir, { recursive: true });
  const path = join(dir, name);
  await Deno.writeTextFile(path, text);
  return { path, bytes: new TextEncoder().encode(text).byteLength };
}
