import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isFramedTabKind, tabIcon } from "./tab-shell";
import type { TabKind } from "./tab-types";
import { apiTabKey, parseApiTabKey } from "./api-tab";

/**
 * Guard anti-regresi Menu API (LOCAL-C2E9B7):
 * - `App.tsx` hanya boleh meng-import **wrapper** `components/ApiPanel` lewat
 *   `lazy()` — implementasi panel & dialog tidak boleh masuk chunk utama,
 * - tab `api` wajib punya ikon (**curl**, bukan ikon server) + keputusan
 *   `FRAMED_KINDS`,
 * - klien API tidak boleh mengimpor React/komponen berat.
 *
 * Path dicari dari cwd (`web/` saat `npm --prefix web run test`, atau root repo
 * saat vitest dijalankan manual) supaya test tidak bergantung pada
 * `import.meta.url` yang di jsdom bukan `file:`.
 */
const CANDIDATES = [join(process.cwd(), "src"), join(process.cwd(), "web", "src")];
const SRC = CANDIDATES.find((dir) => existsSync(join(dir, "App.tsx"))) ?? CANDIDATES[0];
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const app = read("App.tsx");
const wrapper = read("components/ApiPanel.tsx");
const client = read("lib/api-collections.ts");

function staticValueImport(source: string, path: string): boolean {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^import\\s+(?!type\\b)[^;]*from\\s+["']${escaped}["']`, "m").test(source);
}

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
  "api",
  "cron",
  "cron-docs",
  "tests",
  "preview",
  "sessions",
];

describe("Menu API: chunk & tab", () => {
  it("App.tsx memuat ApiPanel/ApiRequestTab lewat lazy()", () => {
    expect(app).toContain('import("@/components/ApiPanel")');
    expect(app).toContain('import("@/components/api/ApiRequestTab")');
    expect(staticValueImport(app, "@/components/ApiPanel")).toBe(false);
    expect(staticValueImport(app, "@/components/api/ApiRequestTab")).toBe(false);
    expect(staticValueImport(app, "@/components/api/ApiPanel")).toBe(false);
  });

  it("wrapper ApiPanel hanya berisi lazy + Suspense", () => {
    expect(wrapper).toContain('import("@/components/api/ApiPanel")');
    expect(wrapper).toContain("<Suspense");
    expect(staticValueImport(wrapper, "@/components/api/ApiPanel")).toBe(false);
  });

  it("semua TabKind (termasuk api) punya ikon & keputusan framed", () => {
    for (const kind of ALL_KINDS) {
      expect(tabIcon(kind)).toBeTruthy();
    }
    expect(isFramedTabKind("api")).toBe(true);
  });

  it("ikon tab API adalah curl (bukan ikon server)", () => {
    const shell = read("lib/tab-shell.ts");
    expect(shell).toContain("api: CurlIcon");
    expect(shell).not.toMatch(/\bapi: Server\b/);
    const curl = read("components/CurlIcon.tsx");
    expect(curl).toContain('data-icon="curl"');
    expect(curl).toContain("currentColor");
  });

  it("kunci tab API stabil", () => {
    expect(apiTabKey("p", "c", "users/get-user")).toBe("api:p:c:users/get-user");
    expect(parseApiTabKey("api:p:c:users/get-user")?.slug).toBe("users/get-user");
  });

  it("klien API tidak mengimpor React", () => {
    expect(client).not.toContain('from "react"');
    expect(client).toContain("API_METHODS");
  });

  it("klien API mengenal scope git", () => {
    expect(client).toContain("ApiGitScope");
    expect(client).toContain("gitScope");
  });
});
