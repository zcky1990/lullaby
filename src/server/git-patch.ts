/**
 * Helper patch untuk partial staging git (SourceTree-like).
 * Pure (tanpa I/O) supaya bisa diuji tanpa repo/DB.
 */

const PREFIX = {
  diff: "diff --git ",
  old: "--- ",
  new: "+++ ",
  renameFrom: "rename from ",
  renameTo: "rename to ",
} as const;

const QUOTED = /^"((?:[^"\\]|\\.)*)"\s+"((?:[^"\\]|\\.)*)"$/;

function unescapeQuoted(value: string): string {
  return value.replace(/\\(.)/g, "$1");
}

function unquotePatchPath(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length > 1) {
    return unescapeQuoted(trimmed.slice(1, -1));
  }
  return trimmed;
}

function stripDiffPrefix(path: string): string {
  if (path === "/dev/null") return path;
  if (path.startsWith("a/") || path.startsWith("b/")) return path.slice(2);
  return path;
}

function diffGitPaths(rest: string): string[] {
  const value = rest.trim();
  const quoted = QUOTED.exec(value);
  if (quoted) {
    return [
      stripDiffPrefix(unescapeQuoted(quoted[1])),
      stripDiffPrefix(unescapeQuoted(quoted[2])),
    ];
  }
  const split = value.lastIndexOf(" b/");
  if (split <= 0) return [stripDiffPrefix(unquotePatchPath(value))];
  return [
    stripDiffPrefix(unquotePatchPath(value.slice(0, split))),
    stripDiffPrefix(unquotePatchPath(value.slice(split + 1))),
  ];
}

/** Semua path yang disebut header patch unified diff (tanpa prefix `a/`/`b/`). */
export function patchPaths(patch: string): string[] {
  const paths: string[] = [];
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith(PREFIX.diff)) {
      paths.push(...diffGitPaths(line.slice(PREFIX.diff.length)));
      continue;
    }
    if (line.startsWith(PREFIX.old)) {
      paths.push(stripDiffPrefix(unquotePatchPath(line.slice(PREFIX.old.length))));
      continue;
    }
    if (line.startsWith(PREFIX.new)) {
      paths.push(stripDiffPrefix(unquotePatchPath(line.slice(PREFIX.new.length))));
      continue;
    }
    if (line.startsWith(PREFIX.renameFrom) || line.startsWith(PREFIX.renameTo)) {
      const rest = line.startsWith(PREFIX.renameFrom)
        ? line.slice(PREFIX.renameFrom.length)
        : line.slice(PREFIX.renameTo.length);
      paths.push(unquotePatchPath(rest));
    }
  }
  return paths;
}

/**
 * Guard partial staging: patch hanya boleh menyentuh satu file (`path`) dan
 * harus memuat minimal satu hunk. Rename/multi-file ditolak supaya endpoint
 * `apply-patch` tidak bisa dipakai menulis file lain di workspace.
 */
export function patchScopeError(patch: string, path: string): string | null {
  const expected = path.trim().replace(/^\.\/+/, "").replace(/\\/g, "/");
  if (!expected) return "Path wajib diisi.";
  if (!/^@@ -/m.test(patch)) return "Patch tidak memuat hunk.";
  const paths = patchPaths(patch).filter((item) => item !== "/dev/null" && item !== "");
  if (paths.length === 0) return "Patch tidak valid.";
  const others = [...new Set(paths)].filter((item) => item !== expected);
  if (others.length > 0) {
    return `Patch menyentuh file lain: ${others.slice(0, 3).join(", ")}`;
  }
  return null;
}
