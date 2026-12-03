/**
 * Parser unified diff untuk partial staging (SourceTree-like).
 * Hanya bekerja pada diff satu file; membangun patch balik dari hunk terpilih
 * supaya bisa dikirim ke `POST /git/apply-patch` (`git apply --cached`).
 */

export interface UnifiedHunk {
  index: number;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface UnifiedDiff {
  header: string[];
  hunks: UnifiedHunk[];
  isNewFile: boolean;
  isDeletedFile: boolean;
  isBinary: boolean;
  /** Hunk bisa di-stage/unstage per bagian hanya untuk file biasa. */
  partialAllowed: boolean;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseUnifiedDiff(diff: string): UnifiedDiff {
  const raw = diff.endsWith("\n") ? diff.slice(0, -1) : diff;
  const header: string[] = [];
  const hunks: UnifiedHunk[] = [];
  let current: UnifiedHunk | null = null;

  for (const line of raw ? raw.split("\n") : []) {
    const match = HUNK_HEADER.exec(line);
    if (match) {
      current = {
        index: hunks.length,
        header: line,
        oldStart: Number(match[1]),
        oldLines: match[2] === undefined ? 1 : Number(match[2]),
        newStart: Number(match[3]),
        newLines: match[4] === undefined ? 1 : Number(match[4]),
        lines: [],
      };
      hunks.push(current);
      continue;
    }
    if (current) current.lines.push(line);
    else header.push(line);
  }

  const isNewFile = header.some((line) =>
    line.startsWith("--- /dev/null") || line.startsWith("new file mode")
  );
  const isDeletedFile = header.some((line) =>
    line.startsWith("+++ /dev/null") || line.startsWith("deleted file mode")
  );
  const isBinary = header.some((line) => line.startsWith("Binary files "));

  return {
    header,
    hunks,
    isNewFile,
    isDeletedFile,
    isBinary,
    partialAllowed: hunks.length > 0 && !isNewFile && !isDeletedFile && !isBinary,
  };
}

/** Patch unified diff berisi hanya hunk dengan `indexes` (urut seperti aslinya). */
export function buildHunkPatch(parsed: UnifiedDiff, indexes: number[]): string {
  const wanted = new Set(indexes);
  const chosen = parsed.hunks.filter((hunk) => wanted.has(hunk.index));
  if (chosen.length === 0 || parsed.header.length === 0) return "";
  const lines = [...parsed.header, ...chosen.flatMap((hunk) => [hunk.header, ...hunk.lines])];
  return `${lines.join("\n")}\n`;
}

/** Label singkat hunk untuk tooltip/aksi, mis. `@@ -12,7 +12,9 @@`. */
export function hunkLabel(hunk: UnifiedHunk): string {
  return hunk.header.replace(/\s+@@.*$/, " @@").trim();
}
