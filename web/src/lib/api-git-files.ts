/**
 * Helper tampilan status git Menu API (dipakai dialog commit full screen).
 *
 * `GET …/git-status` mengembalikan `files: string[]` dari `git status`. Bentuk
 * tiap entri bisa berupa path saja (`users/get-user.json`) atau baris porcelain
 * (`M users/get-user.json`, `?? environments/dev.local.json`), tergantung scope
 * (`worktree`/`clone` relatif ke folder collection, `workspace` difilter ke
 * prefix folder). Helper ini **toleran terhadap dua bentuk** itu supaya UI tidak
 * perlu tahu detail server, dan menormalkan daftar:
 * - satu file bisa muncul dua kali (staged + unstaged) → di-dedupe,
 * - urutan diacak git → diurutkan supaya tampilan stabil,
 * - entri kosong dibuang.
 *
 * Modul murni tanpa React supaya bisa dipakai dialog yang di-`lazy()` dan
 * diuji unit (`api-git-files.test.ts`).
 */

export interface GitFileEntry {
  /** Kode porcelain (`M`, `A`, `D`, `R`, `??`, …) atau `""` bila entri hanya path. */
  code: string;
  path: string;
}

/**
 * Varian `Badge` shadcn untuk kode status. Semantik (token tema), bukan warna
 * hardcoded, supaya ikut berubah di light/dark dan semua color preset.
 */
export type GitFileBadgeVariant = "outline" | "secondary" | "destructive" | "success";

/** `XY path` (porcelain) — spasi/tab sebagai pemisah, kode maksimal 2 huruf. */
const CODE_PATTERN = /^([ MADRCU?!]{1,2})[ \t]+(.+)$/;

export function splitGitFileEntry(entry: string): GitFileEntry {
  const value = entry.trim();
  if (!value) return { code: "", path: "" };
  const match = CODE_PATTERN.exec(value);
  if (!match) return { code: "", path: value };
  return { code: match[1].trim(), path: match[2].trim() };
}

/**
 * Normalisasi + dedupe + urutkan daftar file. Bila satu path muncul dengan dan
 * tanpa kode status, entri yang punya kode dipakai (lebih informatif).
 */
export function collectGitFiles(entries: string[]): GitFileEntry[] {
  const byPath = new Map<string, GitFileEntry>();
  for (const entry of entries) {
    const parsed = splitGitFileEntry(entry);
    if (!parsed.path) continue;
    const existing = byPath.get(parsed.path);
    if (!existing || (!existing.code && parsed.code)) byPath.set(parsed.path, parsed);
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Varian `Badge` untuk kode status: `A` hijau (success), `M` netral (secondary),
 * `D` merah (destructive), sisanya outline. Dipakai menggantikan kelas warna
 * manual (`gitFileTone`) di komponen shadcn.
 */
export function gitFileBadgeVariant(code: string): GitFileBadgeVariant {
  switch (code.trim().toUpperCase()) {
    case "A":
      return "success";
    case "M":
    case "R":
      return "secondary";
    case "D":
      return "destructive";
    default:
      return "outline";
  }
}

/**
 * Kelas warna teks untuk kode status.
 *
 * @deprecated tampilan kode status sekarang memakai `Badge` +
 * `gitFileBadgeVariant()`; fungsi ini disisakan untuk pemakaian teks biasa.
 */
export function gitFileTone(code: string): string {
  switch (code.toUpperCase()) {
    case "A":
      return "text-emerald-600 dark:text-emerald-400";
    case "M":
      return "text-amber-600 dark:text-amber-400";
    case "D":
      return "text-destructive";
    case "R":
      return "text-sky-600 dark:text-sky-400";
    case "??":
    case "?":
      return "text-muted-foreground";
    default:
      return "text-muted-foreground";
  }
}
