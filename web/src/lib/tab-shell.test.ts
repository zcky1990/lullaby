import { describe, expect, it } from "vitest";
import type { TabKind } from "@/components/TabsBar";
import { isFramedTabKind, tabContentClass, tabIcon } from "@/lib/tab-shell";

/**
 * Daftar lengkap `TabKind`. Test ini sengaja menduplikasi union di `TabsBar`
 * supaya penambahan jenis tab baru gagal di sini (ikon ikut didaftarkan) dan
 * tidak diam-diam memakai fallback.
 */
const ALL_KINDS: TabKind[] = [
  "workspace",
  "ticket",
  "settings",
  "global",
  "document",
  "file",
  "review",
  "git",
  "workflow",
  "workflow-docs",
  "cron",
  "cron-docs",
];

describe("ikon tab", () => {
  it("setiap jenis tab punya ikon sendiri", () => {
    for (const kind of ALL_KINDS) {
      expect(tabIcon(kind), kind).toBeTruthy();
    }
  });

  it("workspace dan file memakai ikon berbeda", () => {
    expect(tabIcon("workspace")).not.toBe(tabIcon("file"));
  });
});

describe("kelas konten tab", () => {
  it("hanya workspace yang di-scroll shell", () => {
    expect(isFramedTabKind("workspace")).toBe(false);
    expect(tabContentClass("workspace")).toContain("overflow-y-auto p-6");
  });

  it("semua jenis lain mengatur scroll sendiri", () => {
    for (const kind of ALL_KINDS.filter((item) => item !== "workspace")) {
      expect(isFramedTabKind(kind), kind).toBe(true);
      expect(tabContentClass(kind), kind).toContain("overflow-hidden");
      expect(tabContentClass(kind), kind).not.toContain("p-6");
    }
  });

  it("tanpa tab aktif tetap memakai scroll shell", () => {
    expect(isFramedTabKind(null)).toBe(false);
    expect(isFramedTabKind(undefined)).toBe(false);
    expect(tabContentClass(null)).toContain("overflow-y-auto p-6");
  });

  it("pane selalu fleksibel dan boleh menyusut", () => {
    for (const kind of ALL_KINDS) {
      expect(tabContentClass(kind), kind).toContain("min-w-0");
      expect(tabContentClass(kind), kind).toContain("min-h-0");
      expect(tabContentClass(kind), kind).toContain("flex-1");
    }
  });
});
