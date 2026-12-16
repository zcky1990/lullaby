/**
 * VSX-8 (LOCAL-EC43A3) — penanda gutter editor dari `git diff`.
 *
 * Modul murni (tanpa React / Monaco runtime) supaya bisa diuji unit:
 * - `mergeLineRanges` menggabungkan rentang yang berurutan/serumpun,
 * - `buildGutterDecorations` memetakan rentang → dekorasi Monaco
 *   (`linesDecorationsClassName` untuk bar garis di gutter + `className`
 *   untuk latar baris),
 * - `fetchGitLineRanges` mengambil `git diff --unified=0` dari server
 *   (`/git/file-view?sides=0`) lalu mem-parse-nya.
 *
 * CSS kelasnya ada di `web/src/index.css` (`.git-gutter-added`, dst).
 */
import { api } from "@/lib/api";
import { changedLineRanges, type GitLineChangeKind, type GitLineRange } from "@/lib/git-hunks";

/** Kelas CSS untuk bar di gutter (kolom dekorasi baris Monaco). */
export const GUTTER_CLASSES: Record<GitLineChangeKind, string> = {
  added: "git-gutter-added",
  modified: "git-gutter-modified",
  deleted: "git-gutter-deleted",
};

/** Kelas CSS latar baris — hanya untuk baris yang benar-benar ada di file. */
export const GUTTER_LINE_CLASSES: Record<"added" | "modified", string> = {
  added: "git-line-added",
  modified: "git-line-modified",
};

/** Bentuk `IRange` Monaco tanpa mengimpor runtime monaco. */
export interface GutterRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

/**
 * Bentuk `IModelDeltaDecoration` Monaco (subset yang dipakai). Sengaja hanya
 * memuat properti yang benar-benar diisi supaya hasilnya bisa langsung
 * dilempar ke `editor.createDecorationsCollection()` tanpa cast tipe.
 */
export interface GutterDecoration {
  range: GutterRange;
  options: {
    isWholeLine: boolean;
    linesDecorationsClassName: string;
    className?: string;
  };
}

/** Gabungkan rentang yang berurutan (atau tumpang tindih) dengan jenis sama. */
export function mergeLineRanges(ranges: readonly GitLineRange[]): GitLineRange[] {
  const sorted = [...ranges].sort((a, b) =>
    a.startLine - b.startLine || a.endLine - b.endLine
  );
  const merged: GitLineRange[] = [];
  for (const range of sorted) {
    if (!Number.isFinite(range.startLine) || !Number.isFinite(range.endLine)) continue;
    // Rentang terbalik / baris 0 dinormalkan ke baris 1-based.
    const start = Math.max(1, Math.min(range.startLine, range.endLine));
    const end = Math.max(start, Math.max(range.startLine, range.endLine));
    const last = merged[merged.length - 1];
    if (last && last.kind === range.kind && start <= last.endLine + 1) {
      last.endLine = Math.max(last.endLine, end);
      continue;
    }
    merged.push({ startLine: start, endLine: end, kind: range.kind });
  }
  return merged;
}

/**
 * Dekorasi Monaco untuk rentang baris yang berubah.
 *
 * `linesDecorationsClassName` menggambar bar 3px di gutter; `className`
 * memberi latar tipis pada baris. Baris "deleted" hanya dapat bar gutter
 * (barisnya sudah tidak ada di file).
 */
export function buildGutterDecorations(ranges: readonly GitLineRange[]): GutterDecoration[] {
  return mergeLineRanges(ranges).map((range) => ({
    range: {
      startLineNumber: range.startLine,
      startColumn: 1,
      endLineNumber: range.endLine,
      endColumn: 1,
    },
    options: {
      isWholeLine: true,
      linesDecorationsClassName: GUTTER_CLASSES[range.kind],
      ...(range.kind === "deleted" ? {} : { className: GUTTER_LINE_CLASSES[range.kind] }),
    },
  }));
}

/** Ringkasan kecil untuk tooltip tombol "buka diff". */
export function gutterSummary(ranges: readonly GitLineRange[]): {
  added: number;
  modified: number;
  deleted: number;
} {
  let added = 0;
  let modified = 0;
  let deleted = 0;
  for (const range of mergeLineRanges(ranges)) {
    const count = range.endLine - range.startLine + 1;
    if (range.kind === "added") added += count;
    else if (range.kind === "deleted") deleted += 1;
    else modified += count;
  }
  return { added, modified, deleted };
}

/**
 * Rentang baris berubah untuk satu file (diff working tree vs index).
 * Kegagalan (bukan repo, file di luar workspace, jaringan) → `[]`: gutter
 * hanya absen, tidak pernah mengganggu editing.
 */
export async function fetchGitLineRanges(
  projectId: string | null | undefined,
  path: string,
): Promise<GitLineRange[]> {
  if (!projectId || !path) return [];
  try {
    const result = await api.gitFileView(projectId, path, false, { sides: false });
    if (result.binary) return [];
    return mergeLineRanges(changedLineRanges(result.unified0));
  } catch {
    return [];
  }
}

/** Kunci gabungan project + path (dipakai untuk membandingkan cache gutter). */
export function gutterCacheKey(projectId: string | null | undefined, path: string): string {
  return `${projectId ?? ""}|${path}`;
}
