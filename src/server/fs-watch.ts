import { log } from "../core/logger.ts";
import { listProjects } from "../db/db.ts";
import { publish } from "./bus.ts";

/**
 * Watcher filesystem workspace → event SSE `workspace.fs`.
 *
 * Explorer dulu hanya berubah setelah tombol Refresh ditekan. Sekarang
 * `Deno.watchFs` memantau tiap `projects.workspace_path` (recursive), menggabung
 * perubahan dalam jendela debounce, lalu mem-publish daftar **direktori relatif**
 * yang terdampak; `FileTreePanel` me-refresh dir yang sedang terbuka saja
 * (expand state, fokus, dan input rename tidak hilang).
 *
 * VSX-3 (LOCAL-E5D7FC): payload juga membawa `paths` — file relatif (maks 20)
 * yang berubah — supaya tab editor yang terbuka bisa memuat ulang isinya tanpa
 * menebak dari `dirs`. File yang sedang disimpan oleh aplikasi sendiri
 * (`PUT /files/content` → `suppressWorkspacePath`) dibuang **sekali** dari
 * `paths`, jadi tidak memicu reload/konflik palsu.
 *
 * Event ini **tidak** masuk tabel `events` (tidak di-`record`), jadi tidak
 * membanjiri timeline/sleep report — hanya lewat bus SSE.
 */
export const WORKSPACE_FS_EVENT = "workspace.fs";

/** Sama dengan folder yang diabaikan index file (`src/fs/workspace.ts`). */
const IGNORED_SEGMENTS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".nuxt",
  ".svelte-kit",
  "dist",
  "build",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".turbo",
  ".parcel-cache",
]);

const DEBOUNCE_MS = 300;
const MAX_DIRS = 40;
/** Batas file yang dilaporkan per event (`git checkout` bisa menyentuh ratusan file). */
const MAX_PATHS = 20;
/** Umur penanda "file ini disimpan sendiri" sebelum dianggap kadaluarsa. */
const SUPPRESS_TTL_MS = 3_000;
const RESTART_DELAY_MS = 3_000;
const RECONCILE_MS = 15_000;

export interface WorkspaceFsPayload {
  projectId: string;
  /** Direktori relatif terhadap root workspace; `""` = root. */
  dirs: string[];
  /** File relatif (ternormalisasi) yang berubah; maks `MAX_PATHS`. */
  paths: string[];
}

export interface WorkspaceWatchHandle {
  stop(): void;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeWorkspaceRoot(path: string | null | undefined): string {
  return (path ?? "").trim().replace(/\\/g, "/").replace(/\/+$/g, "");
}

/**
 * Root "asli" untuk membandingkan path.
 *
 * Di macOS `Deno.watchFs` melaporkan `/private/var/...` sementara
 * `projects.workspace_path` sering `/var/...` (symlink): tanpa `realPath`
 * semua path dianggap di luar root dan event tidak pernah terkirim.
 * Workspace yang belum ada di disk memakai path apa adanya.
 */
function resolveWatchRoot(root: string): string {
  const normalized = normalizeWorkspaceRoot(root);
  if (!normalized) return "";
  try {
    return normalizeWorkspaceRoot(Deno.realPathSync(normalized));
  } catch {
    return normalized;
  }
}

export function isIgnoredWorkspacePath(rel: string): boolean {
  return rel.split("/").some((segment) => IGNORED_SEGMENTS.has(segment));
}

/**
 * Path absolut dari watcher → path relatif terhadap root workspace.
 * `null` = path di luar root, kosong, atau di folder yang diabaikan.
 */
export function toRelativeWorkspacePath(
  root: string,
  rawPath: string,
): string | null {
  if (typeof rawPath !== "string" || rawPath.length === 0) return null;
  const normalizedRoot = normalizeWorkspaceRoot(root);
  const path = rawPath.replace(/\\/g, "/");
  const rel = normalizedRoot
    ? (path.startsWith(`${normalizedRoot}/`)
      ? path.slice(normalizedRoot.length + 1)
      : "")
    : path.replace(/^\/+/, "");
  if (!rel || isIgnoredWorkspacePath(rel)) return null;
  return rel;
}

/**
 * Path absolut dari watcher → direktori relatif yang perlu di-refresh.
 * Path di luar root dan path di folder terabaikan dibuang; hasil di-dedupe.
 */
export function toRelativeDirs(root: string, paths: Iterable<string>): string[] {
  const dirs = new Set<string>();
  for (const rawPath of paths) {
    const rel = toRelativeWorkspacePath(root, rawPath);
    if (!rel) continue;
    const index = rel.lastIndexOf("/");
    dirs.add(index <= 0 ? "" : rel.slice(0, index));
    if (dirs.size >= MAX_DIRS) break;
  }
  return [...dirs];
}

/**
 * Path absolut dari watcher → daftar file relatif (VSX-3). Dipakai klien untuk
 * memutuskan tab mana yang perlu di-reload; di-dedupe dan dibatasi `MAX_PATHS`.
 */
export function toRelativePaths(root: string, paths: Iterable<string>): string[] {
  const files = new Set<string>();
  for (const rawPath of paths) {
    const rel = toRelativeWorkspacePath(root, rawPath);
    if (!rel) continue;
    files.add(rel);
    if (files.size >= MAX_PATHS) break;
  }
  return [...files];
}

/* ------------------------------------------------------------------ *
 * Penanda "disimpan oleh aplikasi sendiri"
 * ------------------------------------------------------------------ */

/**
 * root → (file relatif → kedaluwarsa). Diisi `writeFileHandler`
 * (`PUT /files/content`) supaya event `workspace.fs` akibat simpan dari
 * aplikasi tidak memicu reload / banner konflik di klien.
 */
const suppressed = new Map<string, Map<string, number>>();

function normalizeRelativePath(path: string | null | undefined): string {
  return String(path ?? "")
    .replace(/\\/g, "/")
    .replace(/^(\.\/)+/, "")
    .replace(/^\/+/, "")
    .trim();
}

/** Tandai satu file sebagai "baru saja disimpan aplikasi" (dibuang sekali). */
export function suppressWorkspacePath(root: string, relPath: string): void {
  const normalizedRoot = resolveWatchRoot(root);
  const rel = normalizeRelativePath(relPath);
  if (!normalizedRoot || !rel) return;
  const now = Date.now();
  let map = suppressed.get(normalizedRoot);
  if (!map) {
    map = new Map();
    suppressed.set(normalizedRoot, map);
  }
  for (const [key, expiry] of [...map]) {
    if (expiry <= now) map.delete(key);
  }
  map.set(rel, now + SUPPRESS_TTL_MS);
}

/**
 * `true` bila file ini disimpan sendiri dan penandanya sudah dipakai (sekali).
 * Dipakai `flush` + test.
 */
export function consumeSuppressedWorkspacePath(root: string, rel: string): boolean {
  const map = suppressed.get(root);
  if (!map) return false;
  const expiry = map.get(rel);
  if (expiry === undefined) return false;
  map.delete(rel);
  if (map.size === 0) suppressed.delete(root);
  return expiry > Date.now();
}

/** Hanya untuk test / diagnosa: jumlah penanda aktif. */
export function suppressedWorkspacePathCount(): number {
  let total = 0;
  for (const map of suppressed.values()) total += map.size;
  return total;
}

/** Hanya untuk test: bersihkan penanda. */
export function clearSuppressedWorkspacePaths(): void {
  suppressed.clear();
}

/**
 * Pantau satu root workspace. Mengembalikan handle untuk menghentikan watcher
 * (dipakai saat project dihapus / workspace path diganti, dan oleh test).
 */
export function watchWorkspaceRoot(projectId: string, root: string): WorkspaceWatchHandle {
  const normalizedRoot = resolveWatchRoot(root);
  let closed = false;
  let watcher: Deno.FsWatcher | null = null;
  // `ReturnType` supaya tetap benar saat type-check Deno ikut menarik tipe Node
  // (test memakai `node:path`, sehingga `setTimeout` bisa bertipe `Timeout`).
  let timer: ReturnType<typeof setTimeout> | null = null;
  let warned = false;
  const pending = new Set<string>();

  const flush = () => {
    timer = null;
    if (closed || pending.size === 0) return;
    const raw = [...pending];
    pending.clear();
    const dirs = toRelativeDirs(normalizedRoot, raw);
    // File yang sedang disimpan aplikasi sendiri dibuang sekali (VSX-3).
    const paths = toRelativePaths(normalizedRoot, raw).filter((rel) =>
      !consumeSuppressedWorkspacePath(normalizedRoot, rel)
    );
    if (dirs.length === 0 && paths.length === 0) return;
    const payload: WorkspaceFsPayload = { projectId, dirs, paths };
    publish({ type: WORKSPACE_FS_EVENT, payload });
  };

  const enqueue = (paths: string[]) => {
    for (const path of paths) pending.add(path);
    if (timer !== null) return;
    timer = setTimeout(flush, DEBOUNCE_MS);
  };

  const loop = async (): Promise<void> => {
    while (!closed) {
      try {
        watcher = Deno.watchFs(normalizedRoot, { recursive: true });
      } catch (error) {
        if (!warned) {
          warned = true;
          log.warn("workspace watcher unavailable", {
            root: normalizedRoot,
            error: String(error),
          });
        }
        await delay(RESTART_DELAY_MS);
        continue;
      }
      try {
        for await (const event of watcher) {
          if (closed) break;
          enqueue(event.paths);
        }
      } catch (error) {
        if (!closed && !warned) {
          warned = true;
          log.warn("workspace watcher stopped", {
            root: normalizedRoot,
            error: String(error),
          });
        }
      } finally {
        try {
          watcher?.close();
        } catch {
          // sudah tertutup
        }
        watcher = null;
      }
      if (!closed) await delay(RESTART_DELAY_MS);
    }
  };

  void loop();

  return {
    stop() {
      closed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending.clear();
      try {
        watcher?.close();
      } catch {
        // ignore
      }
    },
  };
}

interface Entry {
  root: string;
  handle: WorkspaceWatchHandle;
}

const active = new Map<string, Entry>();
let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;

/** Root yang sedang dipantau (untuk test / diagnosa). */
export function watchedWorkspaceRoots(): string[] {
  return [...active.values()].map((entry) => entry.root);
}

/**
 * Samakan watcher aktif dengan daftar project di DB: project baru / workspace
 * path yang berubah ikut dipantau, project yang hilang dihentikan.
 */
export async function syncWorkspaceWatchers(): Promise<void> {
  let projects: Awaited<ReturnType<typeof listProjects>>;
  try {
    projects = await listProjects();
  } catch (error) {
    log.warn("workspace watcher sync skipped", { error: String(error) });
    return;
  }

  const wanted = new Map<string, string>();
  for (const project of projects) {
    const root = normalizeWorkspaceRoot(project.workspace_path);
    if (root) wanted.set(project.id, root);
  }

  for (const [projectId, entry] of [...active]) {
    if (wanted.get(projectId) === entry.root) continue;
    entry.handle.stop();
    active.delete(projectId);
  }

  for (const [projectId, root] of wanted) {
    if (active.has(projectId)) continue;
    const stat = await Deno.stat(root).catch(() => null);
    if (!stat?.isDirectory) continue;
    active.set(projectId, { root, handle: watchWorkspaceRoot(projectId, root) });
  }
}

export function startWorkspaceWatchers(reconcileMs = RECONCILE_MS): void {
  if (started) return;
  started = true;
  void syncWorkspaceWatchers();
  if (reconcileMs <= 0) return;
  reconcileTimer = setInterval(() => void syncWorkspaceWatchers(), reconcileMs);
  try {
    Deno.unrefTimer(reconcileTimer as unknown as number);
  } catch {
    // timer tetap jalan; hanya tidak di-unref
  }
}

export function stopWorkspaceWatchers(): void {
  started = false;
  if (reconcileTimer !== null) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
  for (const entry of active.values()) entry.handle.stop();
  active.clear();
}
