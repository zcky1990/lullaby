import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";

/**
 * Guard VSX-2 (LOCAL-7A4B5E) — panel Problems.
 *
 * Tiga hal yang dijaga:
 * 1. **Lazy** — implementasi panel tinggal di `components/problems/` dan hanya
 *    di-`import()` oleh wrapper tipis, jadi tidak menambah chunk utama
 *    (pola yang sama dengan `heavy-panels-lazy.test.ts`).
 * 2. **Tidak menyentuh transkrip** — data diagnostics dibaca lewat store
 *    eksternal (`lib/problems`). Hanya StatusBar + panel yang berlangganan;
 *    `ChatSidebar` tidak boleh mengimpor store itu, dan `problems.ts` tidak
 *    boleh menarik `monaco-editor` ke chunk utama.
 * 3. **Klik = buka file di baris terkait** — panel mengirim `requestOpenProblem`
 *    dan `useEditorTabs` (pemilik state tab) yang membuka tab `file:` dengan
 *    `line`.
 */
const wrapper = readFileSync(new URL("../components/ProblemsTab.tsx", import.meta.url), "utf8");
const impl = readFileSync(
  new URL("../components/problems/ProblemsTab.tsx", import.meta.url),
  "utf8",
);
const statusBar = readFileSync(new URL("../components/StatusBar.tsx", import.meta.url), "utf8");
const activityBar = readFileSync(new URL("../components/ActivityBar.tsx", import.meta.url), "utf8");
const chatSidebar = readFileSync(new URL("../components/ChatSidebar.tsx", import.meta.url), "utf8");
const monacoViewer = readFileSync(
  new URL("../components/MonacoViewer.tsx", import.meta.url),
  "utf8",
);
const problemsLib = readFileSync(new URL("./problems.ts", import.meta.url), "utf8");
const editorTabs = readFileSync(new URL("../hooks/useEditorTabs.ts", import.meta.url), "utf8");

const IMPL_PATH = "@/components/problems/ProblemsTab";

function staticValueImport(path: string): RegExp {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^import\\s+(?!type\\b)[^;]*from\\s+["']${escaped}["']`, "m");
}

describe("VSX-2: panel Problems dimuat lazy", () => {
  it("wrapper tipis: lazy + Suspense + Skeleton, tanpa import runtime ke implementasi", () => {
    expect(wrapper).toContain("export function ProblemsTab(");
    expect(wrapper).toContain(`import("${IMPL_PATH}")`);
    expect(wrapper).toContain("<Suspense");
    expect(wrapper).toContain("Skeleton");
    expect(wrapper).toContain("export type { ProblemsTabProps }");
    expect(wrapper).not.toMatch(staticValueImport(IMPL_PATH));
  });

  it("implementasi terpisah dan memang merender daftar diagnostics", () => {
    expect(impl).toContain("export function ProblemsTab(");
    expect(impl).toContain("export interface ProblemsTabProps");
    expect(impl).toContain("useProblems(");
    expect(impl).toContain("countProblems(");
    expect(impl).toContain("groupProblems(");
    // Klik item = buka file di baris masalah itu.
    expect(impl).toContain("onOpenFile(problem.path, problem.line)");
  });

  it("rail hanya mengimpor wrapper, panel dirender di ActivityBar (bukan shell)", () => {
    expect(activityBar).toContain('from "@/components/ProblemsTab"');
    expect(activityBar).not.toContain(IMPL_PATH);
    expect(activityBar).toContain("<ProblemsTab");
    expect(activityBar).toContain("requestOpenProblem(");
    // Menu Problems tidak lagi ada di rail kiri; panel dibuka dari status bar
    // dan pintasan VS Code (`Cmd/Ctrl+Shift+M`).
    expect(activityBar).not.toContain('labelKey: "nav.problems"');
    expect(activityBar).not.toContain('id: "problems"');
    // NEXT-13: `Cmd/Ctrl+Shift+M` pindah ke registry keybinding terpusat.
    expect(readFileSync(new URL("./keybindings.ts", import.meta.url), "utf8")).toContain(
      'defaultChord: "Mod+Shift+M"',
    );
  });

  it("status bar hanya memakai store, bukan komponen panel", () => {
    expect(statusBar).toContain('from "@/lib/problems"');
    expect(statusBar).toContain("useProblems(");
    expect(statusBar).toContain("toggleProblemsPanel()");
    expect(statusBar).not.toContain("ProblemsTab");
  });

  it("modul inti tidak menarik monaco-editor ke chunk utama", () => {
    expect(problemsLib).not.toMatch(/from\s+["']monaco-editor/);
    expect(problemsLib).not.toMatch(/import\(\s*["']monaco-editor/);
    // Sumber data marker dipasang dari editor yang sudah lazy.
    expect(problemsLib).toContain("onDidChangeMarkers");
    expect(problemsLib).toContain("getModelMarkers");
    expect(monacoViewer).toContain("ensureProblemMarkersSubscription(");
  });
});

describe("VSX-2: diagnostics tidak memicu render transkrip", () => {
  it("store eksternal: hanya komponen yang berlangganan yang dirender", () => {
    expect(problemsLib).toContain("useSyncExternalStore");
    expect(problemsLib).toContain("sameProblems(");
  });

  it("ChatSidebar tidak berlangganan daftar masalah", () => {
    expect(chatSidebar).not.toContain("@/lib/problems");
  });
});

describe("VSX-2: klik masalah membuka file di baris terkait", () => {
  it("useEditorTabs menangani permintaan dan meneruskan `line` ke tab", () => {
    expect(editorTabs).toContain("subscribeOpenProblem(");
    expect(editorTabs).toContain("openFileAtLine(");
    expect(editorTabs).toContain("kind: \"file\"");
    // `line` ikut di tab awal maupun saat patch isi file.
    expect(editorTabs).toMatch(/focusTab\(\{[\s\S]*?line,[\s\S]*?\}, true\)/);
    expect(editorTabs).toMatch(/patchTab\(id, \{[^}]*line[^}]*\}\)/);
  });
});

describe("VSX-2: label panel tersedia di en dan id", () => {
  it("kunci panel Problems ada di kedua kamus", () => {
    for (const key of ["nav.problems", "problems.title", "problems.empty", "problems.errors"]) {
      expect(messages.en[key], `en:${key}`).toBeTruthy();
      expect(messages.id[key], `id:${key}`).toBeTruthy();
    }
  });
});
