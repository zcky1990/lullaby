import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard VSX-8 (LOCAL-EC43A3) — diff editor Monaco + gutter git.
 *
 * Aturan yang dijaga:
 *
 * 1. Tab Git (`GitDiffPane`) memuat `MonacoDiffEditor` lewat `lazy()` dan tetap
 *    punya `GitDiffView` sebagai fallback bila Monaco gagal dimuat.
 * 2. Diff editor ikut chunk `MonacoViewer` yang sudah lazy: `MonacoViewer`
 *    mengimpor `GitFileDiffDialog` (yang memakai `MonacoDiffEditor`), dan
 *    `MonacoDiffEditor` mengimpor `@/lib/monaco` sebagai nilai supaya loader +
 *    registrasi fitur berjalan.
 * 3. Chunk utama (`App.tsx`) tidak boleh menyentuh Monaco diff editor maupun
 *    modul gutter — kalau tidak, ukurannya melonjak.
 * 4. Kontribusi diff editor Monaco didaftarkan lewat `import()` (lazy), bukan
 *    import statis di `lib/monaco.ts`.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const gitDiffPane = read("../components/git/GitDiffPane.tsx");
const gitTab = read("../components/git/GitTab.tsx");
const monacoViewer = read("../components/MonacoViewer.tsx");
const monacoDiffEditor = read("../components/MonacoDiffEditor.tsx");
const gitFileDiffDialog = read("../components/GitFileDiffDialog.tsx");
const monacoLib = read("./monaco.ts");
const appShell = read("../App.tsx");
const gitDiffView = read("../components/git/GitDiffView.tsx");

/** Import runtime (bukan `import type`) dari sebuah modul. */
function staticValueImport(source: string, specifier: string): RegExp {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^import\\s+(?!type\\b)[^;]*from\\s+["']${escaped}["']`, "m");
}

describe("VSX-8: diff editor Monaco dimuat lazy", () => {
  it("tab Git memakai lazy + Suspense dan menyisakan fallback teks", () => {
    expect(gitDiffPane).toContain('lazy(() => import("@/components/MonacoDiffEditor"))');
    expect(gitDiffPane).not.toMatch(staticValueImport(gitDiffPane, "@/components/MonacoDiffEditor"));
    // Fallback patch teks (dengan tombol hunk) tetap ada.
    expect(gitDiffPane).toContain("<GitDiffView");
    expect(gitDiffPane).toContain("<Suspense");
    // Jaring pengaman bila chunk/Monaco gagal: error boundary.
    expect(gitDiffPane).toContain("getDerivedStateFromError");
    expect(gitDiffView).toContain("export function GitDiffView(");
  });

  it("GitTab tidak mengimpor Monaco secara statis", () => {
    expect(gitTab).not.toContain("@monaco-editor/react");
    expect(gitTab).not.toContain('from "monaco-editor"');
    expect(gitTab).not.toContain("monaco-editor/");
    // Aksi hunk (apply-patch) tetap lewat GitDiffPane.
    expect(gitTab).toContain("<GitDiffPane");
  });
});

describe("VSX-8: diff editor ikut chunk MonacoViewer (lazy)", () => {
  it("MonacoViewer memuat dialog diff secara statis (satu chunk)", () => {
    expect(monacoViewer).toContain('from "@/components/GitFileDiffDialog"');
    expect(gitFileDiffDialog).toContain('from "@/components/MonacoDiffEditor"');
    // Loader Monaco dikonfigurasi di modul yang sama dengan editor biasa.
    expect(monacoDiffEditor).toMatch(staticValueImport(monacoDiffEditor, "@/lib/monaco"));
    expect(monacoDiffEditor).toContain("@monaco-editor/react");
  });

  it("chunk utama (App.tsx) tidak menyentuh diff editor maupun gutter", () => {
    expect(appShell).not.toContain("@monaco-editor/react");
    expect(appShell).not.toContain("MonacoDiffEditor");
    expect(appShell).not.toContain("GitFileDiffDialog");
    expect(appShell).not.toContain("git-gutter");
    expect(appShell).not.toContain('from "monaco-editor"');
  });

  it("kontribusi diff editor Monaco didaftarkan lewat dynamic import", () => {
    expect(monacoLib).toContain('import("monaco-editor/features/diffEditor/register")');
    expect(monacoLib).toContain("export function ensureMonacoDiffEditor");
    // Tidak boleh jadi import statis (menambah beban semua pengguna editor).
    expect(monacoLib).not.toMatch(/^[ \t]*import[ \t]+"monaco-editor\/features\/diffEditor/m);
  });
});

describe("VSX-8: gutter editor", () => {
  it("MonacoViewer memasang dekorasi lewat koleksi dekorasi + refresh saat simpan", () => {
    expect(monacoViewer).toContain("createDecorationsCollection");
    expect(monacoViewer).toContain("buildGutterDecorations");
    expect(monacoViewer).toContain("fetchGitLineRanges");
    // Refresh setelah simpan: bergantung pada status dirty.
    expect(monacoViewer).toContain("useDirtyPaths");
    expect(monacoViewer).toContain("isDirtyPath");
    // Tombol kecil untuk membuka diff.
    expect(monacoViewer).toContain('t("git.gutter.openDiff"');
  });

  it("kelas CSS gutter didefinisikan di index.css", () => {
    const css = read("../index.css");
    for (const name of ["git-gutter-added", "git-gutter-modified", "git-gutter-deleted"]) {
      expect(css).toContain(`.monaco-editor .${name}`);
    }
    expect(css).toContain(".monaco-editor .git-line-added");
  });
});
