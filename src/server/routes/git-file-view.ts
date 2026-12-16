import { resolveWithin } from "../../fs/workspace.ts";
import { runGit } from "../../integrations/git.ts";
import { isAuthorized, json } from "../http.ts";
import { resolveGitCwd } from "./git-actions.ts";

/**
 * VSX-8 (LOCAL-EC43A3) — dua sisi isi file untuk diff editor Monaco.
 *
 * `GitTab` butuh *isi* file (bukan hanya patch unified) supaya
 * `monaco.editor.createDiffEditor` bisa menampilkan diff dua kolom dengan
 * syntax highlight, dan `MonacoViewer` butuh `git diff --unified=0` untuk
 * penanda gutter per baris. Keduanya satu round-trip:
 *
 * ```
 * GET /api/projects/:id/git/file-view?path=<rel>&staged=0|1&sides=0|1
 * -> { original, modified, unified0, binary, truncated, untracked }
 * ```
 *
 * - `original`/`modified`: isi file di HEAD↔index (staged) atau index↔disk
 *   (working tree). File untracked: `original` = "" dan `modified` = isi disk.
 * - `unified0`: `git diff --unified=0` (tanpa baris konteks) — dipakai
 *   `lib/git-hunks.changedLineRanges()` untuk rentang baris gutter. File
 *   untracked disintesis jadi diff `new file` supaya semua baris terhitung.
 * - `binary`: diff binary → klien jatuh ke tampilan patch teks (`GitDiffView`).
 * - `truncated`: salah satu sisi melebihi batas → klien juga jatuh ke patch teks.
 * - `sides=0`: lewati pembacaan isi (dipakai gutter; hanya butuh `unified0`).
 *
 * Sengaja **tidak** memakai `record()`: endpoint ini dipanggil setiap file
 * dibuka/di-refresh, jadi tidak boleh membanjiri timeline aktivitas.
 */
const FILE_VIEW_PATTERN = /^\/api\/projects\/([^/]+)\/git\/file-view$/;

/** Batas aman per sisi; di atas ini diff editor Monaco terlalu berat. */
const MAX_SIDE_CHARS = 300_000;
/** Batas baris untuk diff sintetis file untracked. */
const MAX_SYNTH_LINES = 20_000;

/** Isi file pada satu revisi git (`HEAD:path` atau `:path` = index). */
async function showAtRevision(cwd: string, spec: string): Promise<string> {
  const result = await runGit(cwd, ["show", spec]);
  return result.code === 0 ? result.stdout : "";
}

/** Diff `--unified=0` untuk satu file (kosong bila tidak ada perubahan). */
async function unifiedZeroDiff(cwd: string, path: string, staged: boolean): Promise<string> {
  const result = await runGit(cwd, [
    "diff",
    "--unified=0",
    "--no-color",
    ...(staged ? ["--cached"] : []),
    "--",
    path,
  ]);
  return result.code === 0 ? result.stdout : "";
}

/** Diff `new file` sintetis untuk file untracked (semua baris = added). */
export function newFileDiff(path: string, content: string): string {
  const body = content.endsWith("\n") ? content.slice(0, -1) : content;
  if (!body) return "";
  const lines = body.split(/\r?\n/);
  if (lines.length > MAX_SYNTH_LINES) return "";
  const added = lines.map((line) => `+${line}`).join("\n");
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    added,
    "",
  ].join("\n");
}

function clamp(text: string): { value: string; truncated: boolean } {
  if (text.length <= MAX_SIDE_CHARS) return { value: text, truncated: false };
  return { value: text.slice(0, MAX_SIDE_CHARS), truncated: true };
}

/**
 * Route dipasang di `main.ts` sebelum router inti (pola yang sama dengan
 * `git-actions.ts`), jadi `router.ts` tidak perlu diubah.
 * Mengembalikan `null` bila path bukan milik modul ini.
 */
export async function handleGitFileViewRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const match = FILE_VIEW_PATTERN.exec(url.pathname);
  if (!match) return null;

  if (req.method.toUpperCase() !== "GET") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  const projectId = decodeURIComponent(match[1]);
  const path = url.searchParams.get("path") ?? "";
  const staged = url.searchParams.get("staged") === "1";
  const wantSides = url.searchParams.get("sides") !== "0";

  try {
    const cwd = await resolveGitCwd(projectId);
    if (cwd instanceof Response) return cwd;
    if (!path.trim()) return json({ error: "path wajib diisi" }, 400);
    const abs = resolveWithin(cwd, path);
    if (!abs) return json({ error: "Path di luar workspace." }, 400);

    let unified0 = await unifiedZeroDiff(cwd, path, staged);
    const binary = /^Binary files /m.test(unified0);

    // `git ls-files` gagal = file belum pernah di-index (untracked).
    const tracked = await runGit(cwd, ["ls-files", "--error-unmatch", "--", path]);
    const untracked = tracked.code !== 0;

    // Isi disk hanya dibaca bila memang dipakai (sisi `modified` atau diff
    // sintetis file untracked).
    const needDisk = !staged && (wantSides || untracked);
    const diskContent = needDisk ? await Deno.readTextFile(abs).catch(() => "") : "";

    if (!staged && untracked && !unified0.trim() && diskContent) {
      unified0 = newFileDiff(path, diskContent);
    }

    if (!wantSides) {
      return json({
        original: "",
        modified: "",
        unified0,
        binary,
        truncated: false,
        untracked,
      });
    }

    let original: string;
    let modified: string;
    if (staged) {
      original = await showAtRevision(cwd, `HEAD:${path}`);
      modified = await showAtRevision(cwd, `:${path}`);
    } else {
      original = untracked
        ? ""
        : (await showAtRevision(cwd, `:${path}`)) || (await showAtRevision(cwd, `HEAD:${path}`));
      modified = diskContent;
    }

    const clampedOriginal = clamp(original);
    const clampedModified = clamp(modified);

    return json({
      original: clampedOriginal.value,
      modified: clampedModified.value,
      unified0,
      binary,
      truncated: clampedOriginal.truncated || clampedModified.truncated,
      untracked,
    });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
}
