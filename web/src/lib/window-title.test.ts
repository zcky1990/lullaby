import { describe, expect, it } from "vitest";
import { APP_NAME, compactPath, documentTitle, titleText } from "@/lib/window-title";

/**
 * Logika judul jendela (LOCAL-C7E1A4).
 *
 * Dipakai bersama oleh title bar (`web/src/components/TitleBar.tsx`) dan judul
 * window native (`document.title` + binding `setWindowTitle`), jadi helper ini
 * sengaja murni dan tidak menyentuh DOM.
 *
 * Catatan penulisan berkas: semua string di sini ASCII, dan ellipsis ditulis
 * sebagai escape `"\u2026"` supaya tidak ada karakter non-ASCII yang bisa
 * merusak lexer TypeScript (kasus yang pernah terjadi di repo ini).
 */
describe("titleText", () => {
  it("memakai nama project apa adanya (spasi dipangkas)", () => {
    expect(titleText("Lullaby App")).toBe("Lullaby App");
    expect(titleText("  Deno App  ")).toBe("Deno App");
  });

  it("jatuh ke nama aplikasi bila project belum ada / kosong", () => {
    expect(titleText(undefined)).toBe(APP_NAME);
    expect(titleText(null)).toBe(APP_NAME);
    expect(titleText("")).toBe(APP_NAME);
    expect(titleText("   ")).toBe(APP_NAME);
  });
});

describe("documentTitle", () => {
  it("menggabungkan nama project + nama aplikasi", () => {
    expect(documentTitle("Deno App")).toBe("Deno App - Lullaby");
  });

  it("tanpa project hanya nama aplikasi (tanpa pemisah menggantung)", () => {
    expect(documentTitle(undefined)).toBe("Lullaby");
    expect(documentTitle("  ")).toBe("Lullaby");
  });
});

describe("compactPath", () => {
  const ellipsis = "\u2026";

  it("menyisakan dua segmen terakhir untuk path panjang", () => {
    expect(compactPath("/Users/me/Documents/personal-project/deno-app")).toBe(
      `${ellipsis}/personal-project/deno-app`,
    );
  });

  it("mendukung pemisah Windows", () => {
    expect(compactPath("C:\\Users\\me\\projects\\deno-app")).toBe(
      `${ellipsis}/projects/deno-app`,
    );
  });

  it("path pendek dibiarkan utuh", () => {
    expect(compactPath("/a/b")).toBe("/a/b");
    expect(compactPath("deno-app")).toBe("deno-app");
  });

  it("jumlah segmen bisa diatur", () => {
    expect(compactPath("/a/b/c/d", 1)).toBe(`${ellipsis}/d`);
    expect(compactPath("/a/b/c/d", 4)).toBe("/a/b/c/d");
    // Nilai tidak wajar jatuh ke default, bukan hasil aneh.
    expect(compactPath("/a/b/c/d", 0)).toBe(`${ellipsis}/c/d`);
    expect(compactPath("/a/b/c/d", Number.NaN)).toBe(`${ellipsis}/c/d`);
  });

  it("path kosong menghasilkan string kosong (tidak dirender)", () => {
    expect(compactPath(undefined)).toBe("");
    expect(compactPath(null)).toBe("");
    expect(compactPath("   ")).toBe("");
  });
});
