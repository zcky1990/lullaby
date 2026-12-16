import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Guard A1 (LOCAL-528B09, diperkeras di LOCAL-9490E9) - audit registrasi fitur
// Monaco.
//
// web/src/lib/monaco.ts tidak lagi menyalin features/register.all: hanya fitur
// yang benar-benar dipakai editor Lullaby yang didaftarkan. Test ini menjaga
// tiga hal:
//
//   1. Fitur yang dibutuhkan editor + LSP tetap terdaftar (jangan hilang saat
//      merapikan daftar).
//   2. Fitur yang sudah diputuskan dibuang tidak kembali terdaftar tanpa
//      sengaja.
//   3. Setiap jalur impor menunjuk modul yang benar-benar ada di monaco-editor
//      (salah tulis path = fitur hilang tanpa error saat build).
//
// VSX-5 (LOCAL-676612) memindahkan stickyScroll dan inlayHints dari daftar
// "dibuang" ke daftar fitur KONDISIONAL: opsinya ada di Global Settings ->
// Editor, jadi modulnya tidak boleh ikut chunk utama dan hanya di-import()
// saat opsinya on (ensureMonacoFeature). Keduanya tetap tidak boleh muncul
// sebagai import statis.
//
// ATURAN BERKAS INI: ASCII murni dan TANPA backtick (template literal), juga
// di dalam komentar. Dua versi sebelumnya gagal parse di tsc dengan
// TS1109/TS1443/TS1160 karena karakter grave accent mirip backtick (U+02CB)
// ikut tertulis ke disk; lexer tidak mengenalinya sebagai pembuka template
// literal sehingga sinkronisasi token rusak sampai akhir berkas. Semua
// penggabungan string di sini memakai operator +, dan test terakhir
// ("berkas sumber ASCII murni") gagal lebih awal bila aturan itu dilanggar.

const SOURCE = readFileSync(new URL("./monaco.ts", import.meta.url), "utf8");
const SELF = readFileSync(new URL("./monaco-features.test.ts", import.meta.url), "utf8");
const MONACO_ESM = new URL("../../node_modules/monaco-editor/esm/vs/", import.meta.url);

// Import statis (side-effect import) saja.
//
// - Awalan baris wajib import + spasi + tanda kutip, sehingga import * as,
//   import { ... } from ..., dan (await import("...?worker")) tidak ikut.
// - Komentar di belakang import (import "..."; // alasan) tetap tertangkap.
//   Versi lama memakai jangkar dolar sehingga baris berkomentar justru
//   terlewat dan fitur seperti codicon/codeEditor dianggap hilang.
const STATIC_IMPORT = /^[ \t]*import[ \t]+"([^"]+)"/gm;

const REGISTERED: string[] = [...SOURCE.matchAll(STATIC_IMPORT)].map((match) => match[1]);

// Fitur editor yang dipakai produk - jangan dibuang (lihat komentar monaco.ts).
const REQUIRED_FEATURES = [
  "codicon", // ikon widget (find/suggest/peek)
  "codeEditor", // widget editor itu sendiri
  "find", // Cmd/Ctrl+F di dalam file
  "gotoError", // next/previous problem
  "gotoSymbol", // ctrl/cmd+klik definisi
  "referenceSearch", // find all references (LSP)
  "codeAction", // quick fix (LSP)
  "documentSymbols", // outline (LSP)
  "format", // format dokumen/range (LSP + JSON/CSS)
  "hover", // hover info (LSP)
  "links", // ctrl/cmd+klik URL
  "parameterHints", // signature help (LSP)
  "rename", // rename symbol (LSP)
  "snippet", // insert snippet dari completion
  "suggest", // completion widget
  "wordHighlighter", // highlight kemunculan kata
  "bracketMatching",
  "clipboard",
  "comment",
  "contextmenu",
  "cursorUndo",
  "folding",
  "inPlaceReplace",
  "indentation",
  "insertFinalNewLine",
  "linesOperations",
  "longLinesHelper",
  "multicursor",
  "readOnlyMessage",
  "wordOperations",
  "wordPartOperations",
];

// Kontribusi yang belum punya wrapper features/*/register di monaco 0.57.
const REQUIRED_CONTRIBUTIONS = [
  "monaco-editor/editor/browser/coreCommands",
  "monaco-editor/editor/common/standaloneStrings",
  "monaco-editor/editor/contrib/caretOperations/browser/caretOperations",
  "monaco-editor/editor/contrib/gotoError/browser/markerSelectionStatus",
  "monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands",
  "monaco-editor/editor/contrib/suggest/browser/suggestController",
];

// Fitur yang diputuskan dibuang pada A1 beserta alasannya.
const DROPPED: { id: string; reason: string }[] = [
  { id: "codelens", reason: "tidak ada provider codeLens (capability LSP tidak memintanya)" },
  { id: "linkedEditing", reason: "tidak ada provider linkedEditingRange" },
  { id: "semanticTokens", reason: "LSP tidak meminta semanticTokens; tsMode tanpa provider" },
  { id: "colorPicker", reason: "swatch warna CSS - trade-off diterima" },
  { id: "smartSelect", reason: "expand/shrink selection tidak dipakai UI" },
  { id: "unicodeHighlighter", reason: "hanya banner peringatan" },
  { id: "unusualLineTerminators", reason: "hanya prompt" },
  { id: "dropOrPasteInto", reason: "menu paste-as; paste biasa tetap lewat clipboard" },
  { id: "documentSemanticTokens", reason: "pendamping semanticTokens (lihat di atas)" },
  { id: "copyPasteContribution", reason: "pendamping dropOrPasteInto (lihat di atas)" },
];

// Fitur yang didaftarkan KONDISIONAL (VSX-5): opsinya bisa dinyalakan user di
// Global Settings -> Editor, jadi modulnya hanya boleh muncul sebagai dynamic
// import di dalam ensureMonacoFeature - bukan import statis.
const CONDITIONAL: { id: string; option: string }[] = [
  { id: "stickyScroll", option: "stickyScroll.enabled" },
  { id: "inlayHints", option: "inlayHints.enabled" },
];

// Cocokkan id sebagai segmen path utuh (.../codelens/...), bukan substring:
// semanticTokensExtended tidak boleh dianggap semanticTokens.
//
// Tanpa RegExp dan tanpa template literal agar tidak bergantung pada escaping.
function matchesSegment(specifier: string, id: string): boolean {
  return specifier.split("/").includes(id);
}

function featureImportPath(feature: string): string {
  return "monaco-editor/features/" + feature + "/register";
}

describe("A1: audit registrasi fitur Monaco", () => {
  it("membaca seluruh import statis monaco.ts", () => {
    expect(REGISTERED.length).toBeGreaterThan(50);
    expect(REGISTERED.every((specifier) => specifier.startsWith("monaco-editor/"))).toBe(true);
  });

  it("mendaftarkan seluruh fitur yang dipakai produk", () => {
    const missing = REQUIRED_FEATURES.filter(
      (feature) => !REGISTERED.includes(featureImportPath(feature)),
    );
    expect(missing).toEqual([]);
  });

  it("mempertahankan kontribusi yang dibutuhkan LSP dan editing inti", () => {
    const missing = REQUIRED_CONTRIBUTIONS.filter((specifier) => !REGISTERED.includes(specifier));
    expect(missing).toEqual([]);
  });

  it("tidak mendaftarkan lagi fitur yang sudah dibuang", () => {
    const offenders = DROPPED.filter((entry) =>
      REGISTERED.some((specifier) => matchesSegment(specifier, entry.id))
    ).map((entry) => entry.id + " (" + entry.reason + ")");
    expect(offenders).toEqual([]);
  });

  it("fitur kondisional tidak pernah diimpor statis", () => {
    const offenders = CONDITIONAL.filter((entry) =>
      REGISTERED.some((specifier) => matchesSegment(specifier, entry.id))
    ).map((entry) => entry.id + " (" + entry.option + ")");
    expect(offenders).toEqual([]);
  });

  it("fitur kondisional dimuat lewat dynamic import di monaco.ts", () => {
    const missing = CONDITIONAL.map((entry) => featureImportPath(entry.id))
      .filter((specifier) => !SOURCE.includes('import("' + specifier + '")'));
    expect(missing).toEqual([]);
    expect(SOURCE).toContain("export function ensureMonacoFeature");
  });

  it("mencocokkan segmen path secara utuh, bukan substring", () => {
    expect(matchesSegment("monaco-editor/editor/contrib/codelens/browser/codelens", "codelens"))
      .toBe(true);
    expect(matchesSegment("monaco-editor/features/semanticTokensExtra/register", "semanticTokens"))
      .toBe(false);
    expect(matchesSegment("monaco-editor/features/suggest/register", "suggest")).toBe(true);
    expect(matchesSegment("monaco-editor/features/suggestWidget/register", "suggest")).toBe(false);
  });

  it("tidak kembali menyalin features/register.all", () => {
    expect(REGISTERED.filter((specifier) => specifier.includes("register.all"))).toEqual([]);
  });

  it("setiap jalur impor menunjuk modul yang ada di monaco-editor", () => {
    // node_modules belum terpasang (checkout bersih) atau layout paket berbeda
    // - tidak ada yang bisa dicek.
    if (!existsSync(MONACO_ESM)) return;

    const broken = REGISTERED.map((specifier) => specifier.replace(/^monaco-editor\//, "")).filter(
      (relative) => !existsSync(new URL(relative + ".js", MONACO_ESM)),
    );
    expect(broken).toEqual([]);
  });

  it("berkas sumber ASCII murni dan tanpa backtick", () => {
    // Jaring pengaman: kalau ada karakter grave accent mirip backtick yang
    // tertulis ke disk lagi, test ini gagal dengan pesan jelas sebelum tsc
    // melempar TS1109/TS1443/TS1160 yang membingungkan.
    const hasBacktick = /\u0060/.test(SELF);
    const outsideAscii = SELF.split("").filter((char) => char.charCodeAt(0) > 0x7f);
    const codepoints = [...new Set(outsideAscii)].map((char) =>
      "U+" + char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")
    );
    expect({ hasBacktick, codepoints }).toEqual({ hasBacktick: false, codepoints: [] });
  });
});
