import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";

/**
 * Guard NEXT-14 (LOCAL-94755A) — panel Tests / Test Explorer.
 *
 * Yang dijaga:
 * 1. **Lazy** — implementasi tinggal di `components/tests/` dan hanya
 *    di-`import()` wrapper tipis (pola `ProblemsTab`/PERF-9), jadi tidak
 *    menambah chunk utama.
 * 2. **Wiring tab** — `TabKind` punya `"tests"`, menu rail + shell membukanya
 *    sebagai singleton tab.
 * 3. **Fix with AI** — memakai jalur Build chat yang sudah ada
 *    (`requestChatOpen` + `dispatchAutoBuild`) dan menyertakan konteks
 *    kegagalan (file test + file sumber + pesan).
 * 4. **Streaming SSE** — output diikuti lewat event `tests.output` /
 *    `tests.finished` dari satu koneksi `/api/events` (`useEventSubscription`),
 *    bukan `EventSource` baru.
 */
const wrapper = readFileSync(new URL("../components/TestsPanel.tsx", import.meta.url), "utf8");
const impl = readFileSync(
  new URL("../components/tests/TestsPanel.tsx", import.meta.url),
  "utf8",
);
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const activityBar = readFileSync(new URL("../components/ActivityBar.tsx", import.meta.url), "utf8");
const tabTypes = readFileSync(new URL("./tab-types.ts", import.meta.url), "utf8");
const editorTabs = readFileSync(new URL("../hooks/useEditorTabs.ts", import.meta.url), "utf8");
const parser = readFileSync(new URL("./tests-parse.ts", import.meta.url), "utf8");

const IMPL_PATH = "@/components/tests/TestsPanel";

function staticValueImport(path: string): RegExp {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^import\\s+(?!type\\b)[^;]*from\\s+["']${escaped}["']`, "m");
}

describe("NEXT-14: panel Tests dimuat lazy", () => {
  it("wrapper tipis: lazy + Suspense + Skeleton, tanpa import runtime ke implementasi", () => {
    expect(wrapper).toContain("export function TestsPanel(");
    expect(wrapper).toContain(`import("${IMPL_PATH}")`);
    expect(wrapper).toContain("<Suspense");
    expect(wrapper).toContain("Skeleton");
    expect(wrapper).toContain("export type { TestsPanelProps }");
    expect(wrapper).not.toMatch(staticValueImport(IMPL_PATH));
  });

  it("shell hanya mengimpor wrapper, bukan implementasi", () => {
    expect(app).not.toContain(IMPL_PATH);
    expect(app).toContain('from "@/components/TestsPanel"');
    expect(app).toContain("<TestsPanel");
  });

  it("parser output tetap modul murni (tanpa React/DOM)", () => {
    expect(parser).not.toMatch(/from\s+["']react["']/);
    expect(parser).not.toMatch(/from\s+["']@\/components/);
    expect(parser).toContain("export function parseTestOutput(");
  });
});

describe("NEXT-14: wiring tab + menu", () => {
  it("TabKind + PANEL_FOR_KIND punya `tests`", () => {
    expect(tabTypes).toContain('"tests"');
    expect(editorTabs).toMatch(/tests:\s*"tests"/);
  });

  it("rail punya menu `tests` dan shell membuka tab singleton", () => {
    expect(activityBar).toContain('labelKey: "nav.tests"');
    expect(activityBar).toContain('id: "tests"');
    expect(app).toContain('openSingleton("tests", "Tests")');
    expect(app).toMatch(/case "tests":/);
  });
});

describe("NEXT-14: streaming + Fix with AI", () => {
  it("output diikuti lewat SSE yang sudah ada + tombol stop", () => {
    expect(impl).toContain('useEventSubscription("tests.output"');
    expect(impl).toContain('useEventSubscription("tests.finished"');
    expect(impl).not.toContain("new EventSource");
    expect(impl).toContain("api.cancelTests(");
    expect(impl).toContain("api.runTests(");
  });

  it("Fix with AI membuka Build chat dengan konteks kegagalan", () => {
    expect(impl).toContain("requestChatOpen()");
    expect(impl).toContain("dispatchAutoBuild(");
    expect(impl).toContain("buildFixTestPrompt(");
    expect(impl).toContain("buildFixAllTestsPrompt(");
    // Klik file/failure membuka file di baris terkait (mekanisme tab `file:`).
    expect(impl).toContain("requestOpenProblem(");
  });

  it("label panel tersedia di en dan id", () => {
    for (
      const key of [
        "nav.tests",
        "tests.title",
        "tests.runAll",
        "tests.stop",
        "tests.fixAi",
        "tests.idle",
        "tests.noRunner",
      ]
    ) {
      expect(messages.en[key], `en:${key}`).toBeTruthy();
      expect(messages.id[key], `id:${key}`).toBeTruthy();
    }
  });
});
