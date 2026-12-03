import { describe, expect, it } from "vitest";
import {
  collectGitFiles,
  gitFileBadgeVariant,
  gitFileTone,
  splitGitFileEntry,
} from "./api-git-files";

/**
 * Helper status git dipakai dialog commit full screen: entri `git status` harus
 * ditampilkan rapi apa pun bentuknya (path saja atau baris porcelain), tanpa
 * duplikat, dengan urutan stabil.
 */
describe("splitGitFileEntry", () => {
  it("menerima path tanpa kode status", () => {
    expect(splitGitFileEntry("users/get-user.json")).toEqual({
      code: "",
      path: "users/get-user.json",
    });
  });

  it("menerima baris porcelain dengan spasi maupun tab", () => {
    expect(splitGitFileEntry("M users/get-user.json")).toEqual({
      code: "M",
      path: "users/get-user.json",
    });
    expect(splitGitFileEntry("??\tenvironments/dev.local.json")).toEqual({
      code: "??",
      path: "environments/dev.local.json",
    });
    expect(splitGitFileEntry(" M api-collection.json")).toEqual({
      code: "M",
      path: "api-collection.json",
    });
  });

  it("membuang spasi di tepi dan menangani entri kosong", () => {
    expect(splitGitFileEntry("  A  baru.json  ")).toEqual({ code: "A", path: "baru.json" });
    expect(splitGitFileEntry("   ")).toEqual({ code: "", path: "" });
  });

  it("tidak salah menganggap path berawalan huruf sebagai kode", () => {
    // Tanpa pemisah spasi/tab, seluruh teks adalah path.
    expect(splitGitFileEntry("Readme.json")).toEqual({ code: "", path: "Readme.json" });
  });
});

describe("collectGitFiles", () => {
  it("mendedupe file yang muncul dua kali dan mengurutkan path", () => {
    const files = collectGitFiles([
      "M users/get-user.json",
      "?? environments/dev.local.json",
      "users/get-user.json",
      "A api-collection.json",
      "",
    ]);
    expect(files).toEqual([
      { code: "A", path: "api-collection.json" },
      { code: "??", path: "environments/dev.local.json" },
      { code: "M", path: "users/get-user.json" },
    ]);
  });

  it("mempertahankan kode status bila entri duplikat tidak punya kode", () => {
    const files = collectGitFiles(["users/get-user.json", "M users/get-user.json"]);
    expect(files).toEqual([{ code: "M", path: "users/get-user.json" }]);
  });

  it("daftar kosong tetap kosong", () => {
    expect(collectGitFiles([])).toEqual([]);
  });
});

describe("gitFileBadgeVariant", () => {
  it("memetakan kode status ke varian Badge semantik", () => {
    expect(gitFileBadgeVariant("A")).toBe("success");
    expect(gitFileBadgeVariant("D")).toBe("destructive");
    expect(gitFileBadgeVariant("M")).toBe("secondary");
    expect(gitFileBadgeVariant("R")).toBe("secondary");
    expect(gitFileBadgeVariant("??")).toBe("outline");
    expect(gitFileBadgeVariant("")).toBe("outline");
  });

  it("tahan terhadap spasi dan huruf kecil", () => {
    expect(gitFileBadgeVariant(" a ")).toBe("success");
    expect(gitFileBadgeVariant("d")).toBe("destructive");
  });
});

describe("gitFileTone", () => {
  it("memberi warna berbeda untuk tambah/ubah/hapus dan netral untuk lainnya", () => {
    expect(gitFileTone("A")).toContain("emerald");
    expect(gitFileTone("M")).toContain("amber");
    expect(gitFileTone("D")).toBe("text-destructive");
    expect(gitFileTone("??")).toBe("text-muted-foreground");
    expect(gitFileTone("")).toBe("text-muted-foreground");
  });
});
