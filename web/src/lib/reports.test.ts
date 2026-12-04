import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "./i18n/messages/en/reports";
import { id } from "./i18n/messages/id/reports";
import {
  eventNamespace,
  formatBytes,
  formatClock,
  todayIso,
} from "./reports";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("reports: format", () => {
  it("formatBytes memakai satuan biner singkat", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(-1)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
  });

  it("formatClock memberi HH:MM atau placeholder", () => {
    expect(formatClock("bukan tanggal")).toBe("--:--");
    expect(formatClock("2025-01-31T08:05:00.000Z")).toMatch(/^\d{2}:\d{2}$/);
  });

  it("todayIso memakai hari UTC seperti server", () => {
    expect(todayIso(new Date("2025-07-04T23:30:00Z"))).toBe("2025-07-04");
    expect(todayIso(new Date("2025-07-05T00:30:00Z"))).toBe("2025-07-05");
  });

  it("eventNamespace mengambil awalan tipe", () => {
    expect(eventNamespace("ticket.transitioned")).toBe("ticket");
    expect(eventNamespace("backup")).toBe("backup");
  });
});

describe("reports: i18n", () => {
  it("kamus en/id punya set key identik dan tidak kosong", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(id).sort());
    for (const value of [...Object.values(en), ...Object.values(id)]) {
      expect(value.trim().length).toBeGreaterThan(0);
    }
  });

  it("key yang dipakai dialog tersedia di kedua kamus", () => {
    const source = read("../components/ReportsDialog.tsx");
    const used = [...source.matchAll(/t\("(reports\.[^"]+)"/g)].map((match) => match[1]);
    expect(used.length).toBeGreaterThan(5);
    for (const key of used) {
      expect(en[key], `en: ${key}`).toBeTruthy();
      expect(id[key], `id: ${key}`).toBeTruthy();
    }
  });
});

describe("reports: guard UI", () => {
  it("StatusBar memuat dialog laporan secara lazy", () => {
    const source = read("../components/StatusBar.tsx");
    expect(source).toContain('import("@/components/ReportsDialog")');
    expect(source).toContain("lazy(");
    expect(source).toContain("Suspense");
    // Tidak boleh ada import statis (dialog harus di chunk terpisah).
    expect(source).not.toMatch(/^import .*ReportsDialog/m);
  });

  it("dialog tidak memanggil fetch langsung (semua lewat lib/reports)", () => {
    const source = read("../components/ReportsDialog.tsx");
    expect(source).not.toContain("fetch(");
    expect(source).toContain('from "@/lib/reports"');
  });

  it("status bar tetap menandai dirinya untuk shell insets", () => {
    expect(read("../components/StatusBar.tsx")).toContain("data-status-bar");
  });
});
