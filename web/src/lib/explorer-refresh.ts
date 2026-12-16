/**
 * Helper murni untuk auto-refresh Explorer.
 *
 * Backend (`src/server/fs-watch.ts`) mem-publish event SSE `workspace.fs` berisi
 * `{ projectId, dirs, paths }` — daftar direktori + file relatif yang berubah.
 * Explorer hanya perlu me-refresh dir yang memang sedang dimuat (`""` = root +
 * folder yang pernah dibuka), jadi expand state, fokus, dan input rename tidak
 * hilang. `paths` dipakai tab editor untuk auto-reload isi file (VSX-3, lihat
 * `lib/file-reload.ts`).
 */

/** Tipe event SSE dari `Deno.watchFs` workspace. */
export const WORKSPACE_FS_EVENT = "workspace.fs";

/** Jeda gabung beberapa event beruntun (mis. `git checkout`, `npm install`). */
export const WORKSPACE_FS_DEBOUNCE_MS = 180;

export interface WorkspaceFsChange {
  dirs: string[];
  /** File relatif yang berubah (VSX-3); bisa kosong bila hanya dir yang berubah. */
  paths: string[];
}

/** Root workspace selalu ada di daftar dir yang dimuat. */
export function loadedDirs(children: Record<string, unknown>): Set<string> {
  const dirs = new Set<string>([""]);
  for (const dir of Object.keys(children)) dirs.add(dir);
  return dirs;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * Ambil `dirs` + `paths` dari event `workspace.fs` milik project aktif. Menerima
 * payload berbentuk `{ projectId, dirs, paths }` maupun objek event penuh
 * (`{ type, payload }`). `null` = event milik project lain / payload rusak
 * (abaikan).
 */
export function parseWorkspaceFsEvent(
  event: unknown,
  projectId: string | null | undefined,
): WorkspaceFsChange | null {
  if (!projectId || !event || typeof event !== "object") return null;
  const raw = (event as { payload?: unknown }).payload ?? event;
  if (!raw || typeof raw !== "object") return null;
  const source = raw as { projectId?: unknown; dirs?: unknown; paths?: unknown };
  if (source.projectId !== projectId) return null;
  const dirs = stringList(source.dirs);
  const paths = stringList(source.paths);
  if (dirs.length === 0 && paths.length === 0) return null;
  return { dirs, paths };
}

/** Dir yang perlu di-refresh = irisan dir berubah dengan dir yang sedang dimuat. */
export function pickLoadedDirs(
  dirs: Iterable<string>,
  loaded: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const dir of dirs) {
    if (loaded.has(dir)) out.push(dir);
  }
  return out;
}
