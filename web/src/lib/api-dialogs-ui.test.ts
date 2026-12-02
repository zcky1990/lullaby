import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard UI Menu API (regresi dua bug yang pernah dilaporkan):
 *
 * 1. **Teks panjang keluar dari dialog** — semua `DialogContent` Menu API wajib
 *    dibatasi tinggi (`max-h-[calc(100dvh-2rem)]`) + `overflow-hidden`, isinya
 *    `overflow-y-auto`, dan teks panjang memakai `break-words`/`break-all`.
 * 2. **Alur collection** — dialog import tidak boleh lagi membuat collection
 *    sementara untuk pratinjau (pakai endpoint `/api-collections/import`), dan
 *    panel wajib memakai `collectionHealth()` + langsung membuka Setup wizard
 *    untuk collection git yang baru dibuat.
 *
 * Path dicari dari cwd (`web/` atau root repo) seperti test guard lain supaya
 * tidak bergantung pada `import.meta.url` di jsdom.
 */
const CANDIDATES = [join(process.cwd(), "src"), join(process.cwd(), "web", "src")];
const SRC = CANDIDATES.find((dir) => existsSync(join(dir, "App.tsx"))) ?? CANDIDATES[0];
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const DIALOGS = [
  "components/api/ApiGitSetupDialog.tsx",
  "components/api/ApiEnvironmentDialog.tsx",
  "components/api/ApiImportDialog.tsx",
] as const;

describe("Menu API: dialog tidak meluber", () => {
  it("setiap DialogContent dibatasi tinggi dan punya area scroll", () => {
    for (const file of DIALOGS) {
      const source = read(file);
      const content = /<DialogContent className="([^"]+)"/.exec(source)?.[1] ?? "";
      expect(content, `${file}: DialogContent`).toContain("max-h-[calc(100dvh-2rem)]");
      expect(content, `${file}: DialogContent`).toContain("overflow-hidden");
      expect(content, `${file}: DialogContent`).toContain("flex-col");
      // Isi dialog yang panjang harus bisa di-scroll, bukan mendorong keluar layar.
      expect(source, `${file}: body scroll`).toContain("flex-1");
      expect(source, `${file}: body scroll`).toContain("overflow-y-auto");
      expect(source, `${file}: min-w-0`).toContain("min-w-0");
      expect(source, `${file}: teks panjang`).toContain("break-words");
    }
  });

  it("path/stack panjang di dialog setup & import di-break", () => {
    expect(read("components/api/ApiGitSetupDialog.tsx")).toContain("break-all");
    expect(read("components/api/ApiImportDialog.tsx")).toContain("break-all");
  });

  it("modal commit di panel ikut dibatasi", () => {
    const panel = read("components/api/ApiPanel.tsx");
    expect(panel).toContain("max-h-[calc(100dvh-2rem)]");
    expect(panel).toContain("overflow-y-auto");
  });
});

describe("Menu API: alur collection", () => {
  const panel = read("components/api/ApiPanel.tsx");
  const importDialog = read("components/api/ApiImportDialog.tsx");

  it("panel memakai satu sumber keputusan health", () => {
    expect(panel).toContain("collectionHealth(");
    expect(panel).toContain("canEditRequests(");
    expect(panel).toContain("canCommit(");
    expect(panel).toContain("requiresSetupAfterCreate(");
    // git-status hanya dipanggil bila worktree sudah ada.
    expect(panel).toContain("collection.storage === \"git\" && collection.worktreePath");
  });

  it("collection git baru langsung membuka wizard setup", () => {
    expect(panel).toContain("if (requiresSetupAfterCreate(created.storage)) setSetupFor(created.id)");
  });

  it("pratinjau import collection baru tidak membuat collection sementara", () => {
    expect(importDialog).toContain("previewImportNew");
    expect(importDialog).toContain("applyImportNew");
    expect(importDialog).not.toContain("deleteCollection");
    expect(importDialog).not.toContain("(preview)");
  });

  it("import ke collection baru selalu lokal (git lewat Setup wizard)", () => {
    expect(importDialog).toContain('storage: "local"');
  });

  it("wizard setup tidak menutup diri sebelum hasil setup terbaca", () => {
    const setupDialog = read("components/api/ApiGitSetupDialog.tsx");
    const applyBlock = /const apply = async \(\) => \{([\s\S]*?)\n  \};/.exec(setupDialog)?.[1] ?? "";
    expect(applyBlock).toContain("setStep(4)");
    expect(applyBlock).not.toContain("onDone()");
  });

  it("environment wajib punya nama valid sebelum disimpan", () => {
    const envDialog = read("components/api/ApiEnvironmentDialog.tsx");
    expect(envDialog).toContain("canSaveEnvironments(");
    expect(envDialog).toContain("validEnvironmentName(");
  });
});
