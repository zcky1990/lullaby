import { join } from "node:path";
import {
  applyGlobalBackup,
  applyProjectBackup,
  backupFilename,
  type BackupMode,
  buildGlobalBackup,
  buildProjectBackup,
  validateBackupBundle,
} from "../backup.ts";
import {
  backupsDir,
  clampBackupKeep,
  listBackupFiles,
  pruneBackupFiles,
  saveBackupFile,
} from "../backup-rotation.ts";
import { ensureAppDataDir } from "../../core/paths.ts";
import { HttpError, isAuthorized, json, readJson, record } from "../http.ts";

const GLOBAL_BACKUP_PATH = "/api/backup/global";
const PROJECT_BACKUP_PATTERN = /^\/api\/projects\/([^/]+)\/backup$/;
/** Daftar file backup yang sudah tersimpan di `<data dir>/backups`. */
const BACKUP_FILES_PATH = "/api/backup/files";
/** Simpan backup global + rotasi "sisakan N terakhir" (DATA-3). */
const GLOBAL_ROTATE_PATH = "/api/backup/global/rotate";

/** `?secrets=1` menyertakan nilai rahasia (api key, token, webhook) di file backup. */
function wantsSecrets(url: URL): boolean {
  const raw = url.searchParams.get("secrets");
  return raw === "1" || raw === "true";
}

/** `?save=1` menulis file ke `<data dir>/backups` dan mengembalikan path-nya. */
function wantsSave(url: URL): boolean {
  const raw = url.searchParams.get("save");
  return raw === "1" || raw === "true";
}

function parseMode(value: unknown): BackupMode {
  return value === "replace" ? "replace" : "merge";
}

function truthy(value: unknown): boolean {
  return value === true || value === "1" || value === "true";
}

/**
 * Route backup/restore + rotasi. Mengembalikan `null` bila path bukan milik
 * modul ini, sehingga `handleRequest` di router tetap menangani route lain.
 */
export async function handleBackupRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const { pathname } = url;
  const method = req.method.toUpperCase();

  if (pathname === BACKUP_FILES_PATH) {
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
    if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const dir = backupsDir();
    return json({ dir, files: await listBackupFiles(dir) });
  }

  if (pathname === GLOBAL_ROTATE_PATH) {
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return await rotateGlobalBackup(req);
  }

  const isGlobal = pathname === GLOBAL_BACKUP_PATH;
  const projectMatch = PROJECT_BACKUP_PATTERN.exec(pathname);
  if (!isGlobal && !projectMatch) return null;

  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const scope = isGlobal ? "global" : "project";
  const projectId = projectMatch ? decodeURIComponent(projectMatch[1]) : null;

  if (method === "GET") {
    try {
      const includeSecrets = wantsSecrets(url);
      const bundle = isGlobal
        ? await buildGlobalBackup({ includeSecrets })
        : await buildProjectBackup(projectId!, { includeSecrets });
      const filename = backupFilename(scope, projectId);

      if (wantsSave(url)) {
        const dir = join(backupsDir());
        await ensureAppDataDir();
        await Deno.mkdir(dir, { recursive: true });
        const path = join(dir, filename);
        const text = JSON.stringify(bundle, null, 2);
        await Deno.writeTextFile(path, text);
        await record("backup.exported", { scope, includeSecrets, path });
        return json({ ok: true, path, bytes: new TextEncoder().encode(text).byteLength });
      }

      await record("backup.exported", { scope, includeSecrets });
      return new Response(JSON.stringify(bundle, null, 2), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="${filename}"`,
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      const message = (error as Error).message;
      return json({ error: message }, message === "project_not_found" ? 404 : 500);
    }
  }

  if (method === "POST" || method === "PUT") {
    let body: unknown;
    try {
      body = await readJson(req);
    } catch (error) {
      if (error instanceof HttpError) return json(error.body, error.status);
      return json({ error: "invalid_json" }, 400);
    }
    const payload = (body ?? {}) as { bundle?: unknown; mode?: unknown };
    const parsed = validateBackupBundle(payload.bundle, scope);
    if (!parsed.ok) {
      return json({ error: "invalid_backup", message: parsed.error }, 400);
    }
    const mode = parseMode(payload.mode);
    try {
      const result = isGlobal
        ? await applyGlobalBackup(parsed.bundle, mode)
        : await applyProjectBackup(projectId!, parsed.bundle, mode);
      await record("backup.imported", { scope, mode, imported: result.imported });
      return json(result);
    } catch (error) {
      const message = (error as Error).message;
      return json({ error: message }, message === "project_not_found" ? 404 : 500);
    }
  }

  return json({ error: "method_not_allowed" }, 405);
}

/**
 * Simpan backup global lalu pangkas folder ke `keep` file terbaru.
 *
 * Body: `{ keep?: number, includeSecrets?: boolean }` — `keep` dibatasi 1..100
 * (default 7). Dipakai tombol "Backup + rotasi" di UI dan workflow terjadwal.
 */
async function rotateGlobalBackup(req: Request): Promise<Response> {
  let body: unknown = {};
  try {
    body = await readJson(req);
  } catch (error) {
    if (error instanceof HttpError) return json(error.body, error.status);
    return json({ error: "invalid_json" }, 400);
  }
  const payload = (body ?? {}) as { keep?: unknown; includeSecrets?: unknown; secrets?: unknown };
  const keep = clampBackupKeep(payload.keep);
  const includeSecrets = truthy(payload.includeSecrets) || truthy(payload.secrets);

  try {
    const bundle = await buildGlobalBackup({ includeSecrets });
    const dir = backupsDir();
    const name = backupFilename("global", null);
    const saved = await saveBackupFile(dir, name, JSON.stringify(bundle, null, 2));
    const pruned = await pruneBackupFiles(dir, keep);
    await record("backup.rotated", {
      scope: "global",
      includeSecrets,
      keep,
      path: saved.path,
      bytes: saved.bytes,
      pruned: pruned.length,
    });
    return json({
      ok: true,
      dir,
      keep,
      saved: { name, path: saved.path, bytes: saved.bytes },
      pruned,
      files: await listBackupFiles(dir),
    });
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
