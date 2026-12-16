import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FORMAT_DOCUMENT_ACTION,
  findFormatTarget,
  hasFormatter,
  registerFormatTarget,
  resetFormatTargets,
  runFormatOnSave,
  SKIPPED_FORMAT_LANGUAGES,
  type FormatEditorLike,
  type FormatTarget,
} from "./format-on-save";
import { resetSaveNotice } from "./save-notice";

/**
 * Guard VSX-4 (LOCAL-ED2D61) — format on save.
 *
 * Yang dijaga:
 *   1. setelan off = perilaku lama (aksi Monaco tidak pernah dijalankan),
 *   2. aksi tidak tersedia → dibatalkan, konten disimpan apa adanya,
 *   3. aksi gagal → tidak melempar, konten apa adanya, notifikasi dipanggil,
 *   4. bahasa tanpa formatter (`*.md`, plaintext) dilewati tanpa error,
 *   5. registry editor per path (termasuk path absolut vs relatif),
 *   6. jalur simpan `App.tsx` memformat **sebelum** `api.writeFile`, dan
 *      toggle-nya ada di Global Settings → Editor.
 */
const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const read = (relativePath: string) => readFileSync(resolve(SRC_DIR, relativePath), "utf8");

const APP_SOURCE = read("../App.tsx");
const VIEWER_SOURCE = read("../components/MonacoViewer.tsx");
const SETTINGS_SOURCE = read("../components/GlobalSettingsView.tsx");

interface FakeEditorOptions {
  content: string;
  /** Isi model setelah aksi format dijalankan. */
  formatted?: string;
  /** `false` = aksi `editor.action.formatDocument` tidak tersedia. */
  hasAction?: boolean;
  /** Aksi melempar error. */
  fails?: boolean;
}

function fakeEditor(options: FakeEditorOptions) {
  let content = options.content;
  const run = vi.fn(async () => {
    if (options.fails) throw new Error("formatter crashed");
    if (options.formatted !== undefined) content = options.formatted;
  });
  const getAction = vi.fn((id: string) =>
    options.hasAction === false || id !== FORMAT_DOCUMENT_ACTION ? null : { run }
  );
  const editor: FormatEditorLike = {
    getAction,
    getModel: () => ({ getValue: () => content }),
  };
  return { editor, run, getAction };
}

function targetOf(
  editor: FormatEditorLike,
  language: string,
  lspActive = false,
): FormatTarget {
  return { editor, language, lspActive };
}

beforeEach(() => {
  resetFormatTargets();
  resetSaveNotice();
});

describe("format on save: guard setelan", () => {
  it("setelan off → aksi format tidak pernah dijalankan", async () => {
    const { editor, run, getAction } = fakeEditor({
      content: "const a=1",
      formatted: "const a = 1;\n",
    });
    const outcome = await runFormatOnSave("src/a.ts", "const a=1", {
      enabled: () => false,
      target: () => targetOf(editor, "typescript"),
    });

    expect(outcome).toEqual({ content: "const a=1", status: "skipped", reason: "disabled" });
    expect(run).not.toHaveBeenCalled();
    expect(getAction).not.toHaveBeenCalled();
  });

  it("setelan on → konten terformat yang dipakai untuk menyimpan", async () => {
    const { editor, run } = fakeEditor({
      content: "const a=1",
      formatted: "const a = 1;\n",
    });
    const outcome = await runFormatOnSave("src/a.ts", "const a=1", {
      enabled: () => true,
      target: () => targetOf(editor, "typescript"),
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ content: "const a = 1;\n", status: "formatted" });
  });

  it("isi tidak berubah setelah format → status unchanged", async () => {
    const { editor, run } = fakeEditor({ content: "const a = 1;\n" });
    const outcome = await runFormatOnSave("src/a.ts", "const a = 1;\n", {
      enabled: () => true,
      target: () => targetOf(editor, "typescript"),
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ content: "const a = 1;\n", status: "unchanged" });
  });
});

describe("format on save: aksi tidak tersedia / gagal", () => {
  it("aksi tidak tersedia → dibatalkan, konten apa adanya, tanpa notifikasi", async () => {
    const onFailure = vi.fn();
    const { editor } = fakeEditor({ content: "a", hasAction: false });
    const outcome = await runFormatOnSave("src/a.ts", "a", {
      enabled: () => true,
      target: () => targetOf(editor, "typescript"),
      onFailure,
    });

    expect(outcome).toEqual({ content: "a", status: "skipped", reason: "no-action" });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("tidak ada editor hidup untuk file itu → dilewati", async () => {
    const outcome = await runFormatOnSave("src/a.ts", "a", {
      enabled: () => true,
      target: () => null,
    });
    expect(outcome).toEqual({ content: "a", status: "skipped", reason: "no-target" });
  });

  it("aksi melempar → simpan tetap jalan (konten apa adanya) + notifikasi", async () => {
    const onFailure = vi.fn();
    const { editor, run } = fakeEditor({ content: "a=1", fails: true });
    const outcome = await runFormatOnSave("src/a.ts", "a=1", {
      enabled: () => true,
      target: () => targetOf(editor, "typescript"),
      onFailure,
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ content: "a=1", status: "failed", reason: "action-error" });
    expect(onFailure).toHaveBeenCalledWith("action-error", expect.any(Error));
  });
});

describe("format on save: bahasa tanpa formatter", () => {
  it("markdown dilewati tanpa error", async () => {
    expect(SKIPPED_FORMAT_LANGUAGES.has("markdown")).toBe(true);
    const { editor, run, getAction } = fakeEditor({ content: "# T", formatted: "# T\n" });
    const outcome = await runFormatOnSave("docs/readme.md", "# T", {
      enabled: () => true,
      target: () => targetOf(editor, "markdown"),
    });

    expect(outcome).toEqual({
      content: "# T",
      status: "skipped",
      reason: "unsupported-language",
    });
    expect(run).not.toHaveBeenCalled();
    expect(getAction).not.toHaveBeenCalled();
  });

  it("plaintext & makefile dilewati", async () => {
    for (const language of ["plaintext", "makefile"]) {
      const { editor, run } = fakeEditor({ content: "x", formatted: "y" });
      const outcome = await runFormatOnSave("catatan", "x", {
        enabled: () => true,
        target: () => targetOf(editor, language),
      });
      expect(outcome.status).toBe("skipped");
      expect(run).not.toHaveBeenCalled();
    }
  });

  it("bahasa lain tetap diformat bila LSP-nya aktif", async () => {
    const { editor, run } = fakeEditor({ content: "x=1", formatted: "x = 1\n" });
    const outcome = await runFormatOnSave("main.py", "x=1", {
      enabled: () => true,
      target: () => targetOf(editor, "python", true),
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome.content).toBe("x = 1\n");
  });

  it("hasFormatter: bawaan Monaco vs LSP vs tanpa formatter", () => {
    expect(hasFormatter("css", false)).toBe(true);
    expect(hasFormatter("typescript", false)).toBe(true);
    expect(hasFormatter("python", false)).toBe(false);
    expect(hasFormatter("python", true)).toBe(true);
    expect(hasFormatter("markdown", true)).toBe(false);
    expect(hasFormatter("", true)).toBe(false);
  });
});

describe("registry editor hidup per path", () => {
  it("mendaftarkan dan melepas target", () => {
    const { editor } = fakeEditor({ content: "a" });
    const dispose = registerFormatTarget("src/a.ts", () => targetOf(editor, "typescript"));
    expect(findFormatTarget("src/a.ts")?.editor).toBe(editor);

    dispose();
    expect(findFormatTarget("src/a.ts")).toBeNull();
  });

  it("path absolut cocok dengan pendaftaran relatif (dan sebaliknya)", () => {
    const { editor } = fakeEditor({ content: "a" });
    registerFormatTarget("src/a.ts", () => targetOf(editor, "typescript"));

    expect(findFormatTarget("/repo/app/src/a.ts")?.editor).toBe(editor);
    expect(findFormatTarget("web/src/a.ts")).toBeNull();
  });

  it("pendaftaran lama tidak menghapus pendaftaran baru untuk path sama", () => {
    const first = fakeEditor({ content: "a" });
    const second = fakeEditor({ content: "b" });
    const disposeFirst = registerFormatTarget("src/a.ts", () => targetOf(first.editor, "ts"));
    registerFormatTarget("src/a.ts", () => targetOf(second.editor, "typescript"));

    disposeFirst();
    expect(findFormatTarget("src/a.ts")?.editor).toBe(second.editor);
  });
});

describe("format on save: wiring di shell", () => {
  it("App.tsx memformat sebelum menulis file", () => {
    const save = APP_SOURCE.slice(APP_SOURCE.indexOf("const saveFile = useCallback("));
    const formatAt = save.indexOf("formatContentForSave(path, content)");
    const writeAt = save.indexOf("api.writeFile(currentId, path, next)");
    expect(formatAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(formatAt);
    expect(APP_SOURCE).toContain('from "@/lib/format-on-save"');
  });

  it("MonacoViewer mendaftarkan editornya sebagai target format", () => {
    expect(VIEWER_SOURCE).toContain("registerFormatTarget(path,");
    expect(VIEWER_SOURCE).toContain("lspActive: lspActiveRef.current");
  });

  it("toggle ada di Global Settings → Editor dan membaca setelan server", () => {
    expect(SETTINGS_SOURCE).toContain('id="editor-format-on-save"');
    expect(SETTINGS_SOURCE).toContain("useEditorSaveSettings()");
    expect(SETTINGS_SOURCE).toContain("setEditorFormatOnSave(checked)");
    expect(SETTINGS_SOURCE).toContain("loadEditorSaveSettings()");
  });
});
