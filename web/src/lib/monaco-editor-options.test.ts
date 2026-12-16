import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MONACO_EDITOR_OPTIONS,
  MONACO_RENDER_WHITESPACE_OPTIONS,
  MONACO_TAB_SIZE_OPTIONS,
  MONACO_WORD_WRAP_OPTIONS,
  optionalEditorFeatures,
  readMonacoEditorOptions,
  setMonacoEditorOption,
  subscribeMonacoSettings,
  toMonacoEditorOptions,
} from "./monaco-settings";

/**
 * Guard VSX-5 (LOCAL-676612) - opsi editor.
 *
 * Opsi ini dibaca `lib/monaco` dan `MonacoViewer` sebelum/di dalam editor,
 * jadi sumbernya localStorage (bukan ui_preferences). Test ini menjaga:
 *
 *   1. default = perilaku editor sebelum VSX-5 (tidak ada perubahan diam-diam),
 *   2. opsi tersimpan, tervalidasi, dan memberi tahu subscriber,
 *   3. petanya ke opsi Monaco benar (word wrap, minimap, sticky scroll,
 *      inlay hints, tab size, insert spaces, render whitespace, ligatures),
 *   4. MonacoViewer tidak lagi meng-hardcode opsi tersebut dan menerapkannya
 *      lewat updateOptions,
 *   5. modul fitur opsional hanya dimuat lewat dynamic import (chunk utama
 *      tidak bertambah).
 */
const OPTIONS_KEY = "rnd.monacoEditorOptions:v1";

const MONACO_SOURCE = readFileSync(new URL("./monaco.ts", import.meta.url), "utf8");
const VIEWER_SOURCE = readFileSync(
  new URL("../components/MonacoViewer.tsx", import.meta.url),
  "utf8",
);
const SETTINGS_SOURCE = readFileSync(
  new URL("../components/GlobalSettingsView.tsx", import.meta.url),
  "utf8",
);

/** Petakan opsi Monaco ke record supaya field-nya bisa diperiksa per nama. */
function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

beforeEach(() => {
  localStorage.clear();
});

describe("opsi editor Monaco: default dan validasi", () => {
  it("default menjaga perilaku editor sebelum VSX-5", () => {
    expect(DEFAULT_MONACO_EDITOR_OPTIONS).toEqual({
      wordWrap: "off",
      tabSize: 4,
      insertSpaces: true,
      minimap: false,
      stickyScroll: false,
      inlayHints: false,
      renderWhitespace: "selection",
      fontLigatures: false,
    });
  });

  it("hanya menawarkan nilai yang diizinkan tiket", () => {
    expect([...MONACO_WORD_WRAP_OPTIONS]).toEqual(["off", "on"]);
    expect([...MONACO_TAB_SIZE_OPTIONS]).toEqual([2, 4, 8]);
    expect([...MONACO_RENDER_WHITESPACE_OPTIONS]).toEqual(["none", "selection", "all"]);
  });

  it("localStorage kosong = default", () => {
    expect(readMonacoEditorOptions()).toEqual(DEFAULT_MONACO_EDITOR_OPTIONS);
  });

  it("setiap field bisa diubah dan tersimpan", () => {
    setMonacoEditorOption("wordWrap", "on");
    setMonacoEditorOption("tabSize", 2);
    setMonacoEditorOption("insertSpaces", false);
    setMonacoEditorOption("minimap", true);
    setMonacoEditorOption("stickyScroll", true);
    setMonacoEditorOption("inlayHints", true);
    setMonacoEditorOption("renderWhitespace", "all");
    setMonacoEditorOption("fontLigatures", true);

    expect(readMonacoEditorOptions()).toEqual({
      wordWrap: "on",
      tabSize: 2,
      insertSpaces: false,
      minimap: true,
      stickyScroll: true,
      inlayHints: true,
      renderWhitespace: "all",
      fontLigatures: true,
    });
    expect(JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}")).toMatchObject({
      wordWrap: "on",
      tabSize: 2,
      minimap: true,
    });
  });

  it("nilai tersimpan yang rusak jatuh ke default per field", () => {
    localStorage.setItem(
      OPTIONS_KEY,
      JSON.stringify({ tabSize: 3, wordWrap: "yes", minimap: "true", fontLigatures: true }),
    );
    const options = readMonacoEditorOptions();
    expect(options.tabSize).toBe(4);
    expect(options.wordWrap).toBe("off");
    expect(options.minimap).toBe(false);
    expect(options.fontLigatures).toBe(true);
  });

  it("JSON tidak valid = default", () => {
    localStorage.setItem(OPTIONS_KEY, "{bukan json");
    expect(readMonacoEditorOptions()).toEqual(DEFAULT_MONACO_EDITOR_OPTIONS);
  });

  it("snapshot stabil selama isi localStorage tidak berubah", () => {
    const first = readMonacoEditorOptions();
    expect(readMonacoEditorOptions()).toBe(first);
    setMonacoEditorOption("minimap", true);
    const next = readMonacoEditorOptions();
    expect(next).not.toBe(first);
    expect(readMonacoEditorOptions()).toBe(next);
  });

  it("memberi tahu subscriber saat nilai berubah, tidak saat sama", () => {
    let calls = 0;
    const unsubscribe = subscribeMonacoSettings(() => {
      calls += 1;
    });
    setMonacoEditorOption("minimap", true);
    setMonacoEditorOption("minimap", true); // nilai sama -> tidak ada notifikasi
    unsubscribe();
    setMonacoEditorOption("minimap", false);
    expect(calls).toBe(1);
  });
});

describe("opsi editor Monaco: pemetaan", () => {
  it("memetakan seluruh opsi ke opsi Monaco", () => {
    const mapped = asRecord(toMonacoEditorOptions({
      wordWrap: "on",
      tabSize: 8,
      insertSpaces: false,
      minimap: true,
      stickyScroll: true,
      inlayHints: true,
      renderWhitespace: "all",
      fontLigatures: true,
    }));

    expect(mapped.wordWrap).toBe("on");
    expect(mapped.renderWhitespace).toBe("all");
    expect(mapped.tabSize).toBe(8);
    expect(mapped.indentSize).toBe(8);
    expect(mapped.insertSpaces).toBe(false);
    // Tanpa ini Monaco menimpa tabSize pilihan user dengan hasil deteksi file.
    expect(mapped.detectIndentation).toBe(false);
    expect(mapped.minimap).toEqual({ enabled: true });
    expect(mapped.stickyScroll).toEqual({ enabled: true });
    expect(mapped.inlayHints).toEqual({ enabled: "on" });
    expect(mapped.fontLigatures).toBe(true);
  });

  it("opsi mati dipetakan ke nilai mati", () => {
    const mapped = asRecord(toMonacoEditorOptions(DEFAULT_MONACO_EDITOR_OPTIONS));
    expect(mapped.minimap).toEqual({ enabled: false });
    expect(mapped.stickyScroll).toEqual({ enabled: false });
    expect(mapped.inlayHints).toEqual({ enabled: "off" });
  });

  it("hanya fitur opsional yang aktif yang diminta", () => {
    expect(optionalEditorFeatures(DEFAULT_MONACO_EDITOR_OPTIONS)).toEqual([]);
    expect(
      optionalEditorFeatures({ ...DEFAULT_MONACO_EDITOR_OPTIONS, stickyScroll: true }),
    ).toEqual(["stickyScroll"]);
    expect(
      optionalEditorFeatures({
        ...DEFAULT_MONACO_EDITOR_OPTIONS,
        stickyScroll: true,
        inlayHints: true,
      }),
    ).toEqual(["stickyScroll", "inlayHints"]);
  });
});

describe("opsi editor Monaco: fitur opsional tetap lazy", () => {
  const CONDITIONAL = [
    "monaco-editor/features/stickyScroll/register",
    "monaco-editor/features/inlayHints/register",
  ];

  it("tidak diimpor statis (chunk utama tidak bertambah)", () => {
    const offenders = CONDITIONAL.filter((specifier) =>
      MONACO_SOURCE.includes('import "' + specifier + '"')
    );
    expect(offenders).toEqual([]);
  });

  it("dimuat lewat dynamic import di lib/monaco", () => {
    const missing = CONDITIONAL.filter(
      (specifier) => !MONACO_SOURCE.includes('import("' + specifier + '")'),
    );
    expect(missing).toEqual([]);
    expect(MONACO_SOURCE).toContain("export function ensureMonacoFeature");
    expect(MONACO_SOURCE).toContain("ensureMonacoFeature(feature)");
  });

  it("jalur impor fitur opsional menunjuk modul yang ada", () => {
    const monacoEsm = new URL("../../node_modules/monaco-editor/esm/vs/", import.meta.url);
    if (!existsSync(monacoEsm)) return;
    const broken = CONDITIONAL.filter(
      (specifier) =>
        !existsSync(new URL(specifier.replace(/^monaco-editor\//, "") + ".js", monacoEsm)),
    );
    expect(broken).toEqual([]);
  });
});

describe("opsi editor Monaco: UI dan penerapan", () => {
  it("MonacoViewer tidak lagi meng-hardcode opsi VSX-5", () => {
    expect(VIEWER_SOURCE).not.toContain("minimap: { enabled: false }");
    expect(VIEWER_SOURCE).not.toContain('wordWrap: "off"');
    expect(VIEWER_SOURCE).not.toContain('renderWhitespace: "selection"');
  });

  it("MonacoViewer membaca opsi dan menerapkannya lewat updateOptions", () => {
    expect(VIEWER_SOURCE).toContain("useMonacoEditorOptions");
    expect(VIEWER_SOURCE).toContain("toMonacoEditorOptions(editorOptions)");
    expect(VIEWER_SOURCE).toContain("editor.updateOptions(");
    expect(VIEWER_SOURCE).toContain("getModel()?.updateOptions(");
  });

  it("Global Settings -> Editor memuat seluruh opsi", () => {
    const ids = [
      "monaco-word-wrap",
      "monaco-insert-spaces",
      "monaco-minimap",
      "monaco-sticky-scroll",
      "monaco-inlay-hints",
      "monaco-font-ligatures",
    ];
    const missing = ids.filter((id) => !SETTINGS_SOURCE.includes('id="' + id + '"'));
    expect(missing).toEqual([]);
    expect(SETTINGS_SOURCE).toContain('setMonacoEditorOption("tabSize"');
    expect(SETTINGS_SOURCE).toContain('setMonacoEditorOption("renderWhitespace"');
  });
});
