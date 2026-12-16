import { describe, expect, it } from "vitest";
import {
  parsePreviewTabKey,
  previewBasename,
  previewSourcePath,
  previewTabFor,
  previewTabKey,
  previewTabTitle,
} from "@/lib/preview-tab";
import { previewKindForPath } from "@/lib/preview-url";

/**
 * PREVIEW-09: tab preview mandiri (`TabKind: "preview"`).
 *
 * Yang dijaga test ini:
 * - kunci tab stabil per (project, path) sehingga satu file = satu tab preview,
 * - `previewTabFor` menolak file yang tidak bisa dipreview (jangan buka tab
 *   kosong yang tidak bisa menampilkan apa-apa),
 * - `previewPath` selalu terisi supaya renderer tahu file mana yang dibingkai,
 *   termasuk saat split view menampilkan source + browser berdampingan.
 */
describe("kunci tab preview", () => {
  it("menyusun kunci dari project + path", () => {
    expect(previewTabKey("p1", "index.html")).toBe("preview:p1:index.html");
    expect(previewTabKey("p1", "src/pages/index.html")).toBe("preview:p1:src/pages/index.html");
  });

  it("bisa dibaca kembali (path boleh mengandung titik dua)", () => {
    expect(parsePreviewTabKey("preview:p1:index.html")).toEqual({
      projectId: "p1",
      path: "index.html",
    });
    expect(parsePreviewTabKey("preview:p1:a/b:c.html")).toEqual({
      projectId: "p1",
      path: "a/b:c.html",
    });
  });

  it("menolak kunci yang bukan tab preview", () => {
    expect(parsePreviewTabKey("file:p1:index.html")).toBeNull();
    expect(parsePreviewTabKey("preview:p1")).toBeNull();
    expect(parsePreviewTabKey("preview::index.html")).toBeNull();
    expect(parsePreviewTabKey("")).toBeNull();
  });

  it("kunci sama untuk file yang sama → tidak ada tab preview ganda", () => {
    expect(previewTabKey("p1", "logo.png")).toBe(previewTabKey("p1", "logo.png"));
    expect(previewTabKey("p1", "logo.png")).not.toBe(previewTabKey("p2", "logo.png"));
  });
});

describe("tab preview siap pakai", () => {
  it("membawa kind preview + previewPath", () => {
    const tab = previewTabFor("p1", "src/index.html");
    expect(tab).not.toBeNull();
    expect(tab?.kind).toBe("preview");
    expect(tab?.id).toBe("preview:p1:src/index.html");
    expect(tab?.ref).toBe("src/index.html");
    expect(tab?.previewPath).toBe("src/index.html");
    expect(tab?.title).toBe("Preview: index.html");
  });

  it("menolak file yang tidak bisa dipreview", () => {
    expect(previewTabFor("p1", "src/app.ts")).toBeNull();
    expect(previewTabFor("p1", "README.md")).toBeNull();
    expect(previewTabFor("", "index.html")).toBeNull();
    expect(previewTabFor("p1", "   ")).toBeNull();
  });

  it("memangkas spasi di ujung path", () => {
    const tab = previewTabFor("p1", "  logo.png  ");
    expect(tab?.previewPath).toBe("logo.png");
    expect(tab?.id).toBe("preview:p1:logo.png");
  });

  it("mendukung gambar, SVG, dan PDF — bukan hanya HTML", () => {
    for (const path of ["logo.png", "icon.svg", "laporan.pdf"]) {
      expect(previewTabFor("p1", path), path).not.toBeNull();
    }
  });
});

describe("path yang ditampilkan", () => {
  it("memakai previewPath bila ada", () => {
    expect(previewSourcePath({ id: "x", kind: "preview", title: "Preview", previewPath: "a.html" }))
      .toBe("a.html");
  });

  it("jatuh ke ref lalu title untuk tab tanpa previewPath", () => {
    expect(previewSourcePath({ id: "x", kind: "file", title: "a.html", ref: "src/a.html" }))
      .toBe("src/a.html");
    expect(previewSourcePath({ id: "x", kind: "file", title: "a.html" })).toBe("a.html");
  });
});

describe("judul & basename", () => {
  it("basename tidak peduli pemisah Windows", () => {
    expect(previewBasename("src\\pages\\index.html")).toBe("index.html");
    expect(previewBasename("index.html")).toBe("index.html");
  });

  it("judul tetap pendek untuk path dalam", () => {
    expect(previewTabTitle("a/b/c/d/report.pdf")).toBe("Preview: report.pdf");
  });
});

describe("sinkron dengan aturan preview", () => {
  it("semua jenis preview menghasilkan tab; jenis lain tidak", () => {
    const samples = ["index.html", "logo.png", "icon.svg", "laporan.pdf", "app.ts", "a.md"];
    for (const path of samples) {
      const previewable = previewKindForPath(path) !== null;
      expect(previewTabFor("p1", path) !== null, path).toBe(previewable);
    }
  });
});
