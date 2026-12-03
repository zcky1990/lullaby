import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard **layer (stacking) & bentuk dialog shell/fullscreen**.
 *
 * Commit Menu API memakai bentuk `shell`: overlay mengisi area kerja saja
 * supaya title bar, activity bar, aside, chat sidebar, dan status bar tetap
 * terlihat. `#root { isolation: isolate }` tetap diperlukan agar portal body
 * menang tumpukan terhadap chrome di dalam root.
 */
const CANDIDATES = [join(process.cwd(), "src"), join(process.cwd(), "web", "src")];
const SRC = CANDIDATES.find((dir) => existsSync(join(dir, "App.tsx"))) ?? CANDIDATES[0];
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const layers = read("layers.css");
const mainTsx = read("main.tsx");
const dialogTsx = read("components/ui/dialog.tsx");
const commitDialog = read("components/api/ApiCommitDialog.tsx");

describe("layers.css: chrome tidak boleh menutupi overlay portal", () => {
  it("diimpor main.tsx setelah index.css", () => {
    expect(mainTsx).toContain('import "@/layers.css";');
    expect(mainTsx.indexOf('import "@/index.css";')).toBeLessThan(
      mainTsx.indexOf('import "@/layers.css";'),
    );
  });

  it("#root menjadi satu stacking context (isolation)", () => {
    expect(layers).toMatch(/#root \{\s*isolation: isolate;/);
  });

  it("dialog shell memakai --shell-inset-*", () => {
    const block =
      /\[data-slot="dialog-overlay"\]\[data-shell="true"\],\s*\[data-slot="dialog-content"\]\[data-shell="true"\]\s*\{([^}]*)\}/
        .exec(layers)?.[1] ?? "";
    expect(block, "layers.css: rule shell").not.toBe("");
    expect(block).toContain("position: fixed");
    expect(block).toContain("--shell-inset-top");
    expect(block).toContain("--shell-inset-right");
    expect(block).toContain("--shell-inset-bottom");
    expect(block).toContain("--shell-inset-left");
    expect(block).toContain("transform: none");
  });

  it("dialog fullscreen tetap tersedia (inset: 0)", () => {
    const block =
      /\[data-slot="dialog-content"\]\[data-fullscreen="true"\]\s*\{([^}]*)\}/.exec(layers)?.[1] ??
        "";
    expect(block).toContain("inset: 0");
    expect(block).toContain("transform: none");
  });
});

describe("primitif dialog: shell untuk commit, fullscreen tetap ada", () => {
  it("DialogContent punya prop shell + data-shell", () => {
    expect(dialogTsx).toContain("shell?: boolean");
    expect(dialogTsx).toContain('data-shell={layout === "shell" ? "true" : undefined}');
    expect(dialogTsx).toContain("SHELL_CLASSES");
  });

  it("dialog commit memakai shell, bukan fullscreen", () => {
    expect(commitDialog).toContain("\n        shell\n");
    expect(commitDialog).not.toContain("\n        fullscreen\n");
    expect(commitDialog).not.toContain("h-dvh");
    expect(mainTsx).toContain("installShellInsetObserver");
  });
});
