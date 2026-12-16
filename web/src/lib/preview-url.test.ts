import { describe, expect, it } from "vitest";
import {
  encodePreviewPath,
  fileExtension,
  isPreviewableHtml,
  isPreviewableImage,
  isPreviewablePath,
  isPreviewablePdf,
  isPreviewableSvg,
  PREVIEW_ROUTE_PREFIX,
  previewKindForPath,
  previewSandbox,
  previewUrl,
} from "./preview-url";

describe("preview-url", () => {
  it("mendeteksi file html/htm memakai peta bahasa Monaco", () => {
    expect(isPreviewableHtml("index.html")).toBe(true);
    expect(isPreviewableHtml("pages/about.htm")).toBe(true);
    expect(isPreviewableHtml("PAGES/ABOUT.HTML")).toBe(true);
    expect(isPreviewableHtml("src/app.ts")).toBe(false);
    expect(isPreviewableHtml("README.md")).toBe(false);
    expect(isPreviewableHtml("Makefile")).toBe(false);
    expect(isPreviewableHtml("")).toBe(false);
  });

  it("mengambil ekstensi tanpa peduli dot di direktori", () => {
    expect(fileExtension("a.b/index.html")).toBe("html");
    expect(fileExtension(".env")).toBe("");
    expect(fileExtension("Makefile")).toBe("");
  });

  it("meng-encode tiap segmen path", () => {
    expect(encodePreviewPath("index.html")).toBe("index.html");
    expect(encodePreviewPath("/dist/index.html")).toBe("dist/index.html");
    expect(encodePreviewPath("a b/c d.html")).toBe("a%20b/c%20d.html");
    expect(encodePreviewPath("harga#1.html")).toBe("harga%231.html");
    expect(encodePreviewPath("tanya?.html")).toBe("tanya%3F.html");
    expect(encodePreviewPath("100% done.html")).toBe("100%25%20done.html");
    expect(encodePreviewPath("sub\\win.html")).toBe("sub/win.html");
  });

  it("menyusun URL preview", () => {
    expect(previewUrl("p1", "index.html")).toBe(`${PREVIEW_ROUTE_PREFIX}/p1/index.html`);
    expect(previewUrl("p 1", "src/a b.css")).toBe(`${PREVIEW_ROUTE_PREFIX}/p%201/src/a%20b.css`);
  });

  it("sandbox tidak pernah memberi allow-same-origin", () => {
    expect(previewSandbox()).not.toContain("allow-same-origin");
    expect(previewSandbox({ scripts: true })).not.toContain("allow-same-origin");
  });

  it("sandbox hanya mengizinkan script bila diminta", () => {
    expect(previewSandbox()).not.toContain("allow-scripts");
    expect(previewSandbox({ scripts: false })).not.toContain("allow-scripts");
    expect(previewSandbox({ scripts: true })).toContain("allow-scripts");
    expect(previewSandbox({ scripts: true })).toContain("allow-forms");
  });
});

describe("preview non-HTML (PREVIEW-09)", () => {
  it("mengklasifikasikan gambar, SVG, dan PDF", () => {
    expect(previewKindForPath("logo.png")).toBe("image");
    expect(previewKindForPath("docs/photo.JPEG")).toBe("image");
    expect(previewKindForPath("icon.svg")).toBe("svg");
    expect(previewKindForPath("laporan.pdf")).toBe("pdf");
    expect(previewKindForPath("index.html")).toBe("html");
  });

  it("SVG tidak dianggap gambar raster (jalur render berbeda)", () => {
    expect(isPreviewableSvg("icon.svg")).toBe(true);
    expect(isPreviewableImage("icon.svg")).toBe(false);
    expect(isPreviewableImage("photo.webp")).toBe(true);
    expect(isPreviewablePdf("laporan.pdf")).toBe(true);
  });

  it("file lain tidak dipreview", () => {
    for (const path of ["src/app.ts", "README.md", "data.json", "Makefile", ""]) {
      expect(previewKindForPath(path), path).toBeNull();
      expect(isPreviewablePath(path), path).toBe(false);
    }
  });

  it("isPreviewablePath mencakup semua jenis yang didukung", () => {
    for (const path of ["index.html", "a.png", "b.svg", "c.pdf"]) {
      expect(isPreviewablePath(path), path).toBe(true);
    }
  });
});
