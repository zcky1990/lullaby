/**
 * Parser unified diff untuk partial staging (SourceTree-like).
 * Hanya bekerja pada diff satu file; membangun patch balik dari hunk terpilih
 * supaya bisa dikirim ke `POST /git/apply-patch` (`git apply --cached`).
 *
 * VSX-8: modul ini juga mengubah hunk → **rentang baris file baru** untuk
 * penanda gutter editor (`changedLineRanges`) dan dipakai diff editor Git.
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

// ---------------------------------------------------------------------------
// VSX-8 (LOCAL-EC43A3) — hunk → rentang baris file baru.
// ---------------------------------------------------------------------------

/** Jenis perubahan satu blok baris. `deleted` = baris dihapus (tak ada baris baru). */
export type GitLineChangeKind = "added" | "modified" | "deleted";

/** Rentang baris file **baru** (1-based, inklusif) yang berubah. */
export interface GitLineRange {
  startLine: number;
  endLine: number;
  kind: GitLineChangeKind;
}

/**
 * Rentang baris file baru untuk penanda gutter editor.
 *
 * Bekerja untuk diff apa pun (dengan atau tanpa konteks): baris konteks
 * memisahkan dua blok perubahan, `+` menambah baris baru, `-` menandai
 * penghapusan. Untuk hunk tanpa baris baru (`@@ -5,2 +4,0 @@`, hasil
 * `git diff --unified=0`) penanda diletakkan di baris `newStart` — baris
 * terakhir sebelum potongan yang dihapus, seperti gutter VS Code.
 */
export function changedLineRanges(diff: string | UnifiedDiff): GitLineRange[] {
  const parsed = typeof diff === "string" ? parseUnifiedDiff(diff) : diff;
  const ranges: GitLineRange[] = [];

  for (const hunk of parsed.hunks) {
    let newLine = hunk.newStart;
    let start: number | null = null;
    let adds = 0;
    let dels = 0;

    const flush = () => {
      if (start === null) return;
      if (adds === 0) {
        // Hanya penghapusan: tidak ada baris baru yang bisa ditandai, jadi
        // penanda menempel di baris sebelum potongan yang hilang.
        const line = Math.max(1, start);
        ranges.push({ startLine: line, endLine: line, kind: "deleted" });
      } else {
        ranges.push({
          startLine: start,
          endLine: Math.max(start, newLine - 1),
          kind: dels > 0 ? "modified" : "added",
        });
      }
      start = null;
      adds = 0;
      dels = 0;
    };

    for (const line of hunk.lines) {
      // "\ No newline at end of file" bukan baris isi.
      if (line.startsWith("\\")) continue;
      const marker = line[0];
      if (marker === "+") {
        if (start === null) start = newLine;
        adds += 1;
        newLine += 1;
        continue;
      }
      if (marker === "-") {
        if (start === null) start = newLine;
        dels += 1;
        continue;
      }
      // Baris konteks: tutup blok perubahan yang sedang berjalan.
      flush();
      newLine += 1;
    }
    flush();
  }

  return ranges;
}

/** Jumlah baris `+` / `-` pada seluruh hunk (untuk ringkasan diff). */
export function diffLineCounts(diff: string | UnifiedDiff): { added: number; removed: number } {
  const parsed = typeof diff === "string" ? parseUnifiedDiff(diff) : diff;
  let added = 0;
  let removed = 0;
  for (const hunk of parsed.hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("+")) added += 1;
      else if (line.startsWith("-")) removed += 1;
    }
  }
  return { added, removed };
}
