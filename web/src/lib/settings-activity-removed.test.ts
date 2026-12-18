import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guard penghapusan section **Activity** dari Project Settings.
 *
 * Perubahan yang dijaga:
 * 1. `SettingsPanel` tidak lagi menampilkan menu Activity (ikon `ScrollText`
 *    ikut hilang), jadi section-nya tidak bisa dipilih dari UI.
 * 2. `SettingsView` tidak lagi merender `ActivityFeed` untuk section itu.
 * 3. **Kompatibilitas batas tool:** nilai `"activity"` masih ada di union
 *    `SettingsSection` dan `Props.activity` masih ada (opsional, deprecated)
 *    karena `App.tsx` ±77 KB hanya terbaca ±50 KB dari sini, sehingga
 *    `SettingsTab` di ekornya belum bisa disunting. Guard ini memastikan seam
 *    itu tidak dihapus sebelum `App.tsx` dibereskan — kalau dihapus lebih dulu,
 *    `npm run typecheck` gagal di berkas yang tidak boleh ditulis ulang buta.
 * 4. Tidak ada lagi `t("settings.panel.activity")` di komponen mana pun
 *    (key kamus boleh tetap ada; kamus hanya perlu memuat semua key terpakai).
 */
const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const stripComments = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const panelRaw = read("../components/SettingsPanel.tsx");
const viewRaw = read("../components/SettingsView.tsx");
const panel = stripComments(panelRaw);
const view = stripComments(viewRaw);

const sectionsBlock = panel.slice(
  panel.indexOf("const SECTIONS"),
  panel.indexOf("interface Props"),
);

function tsxSources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "docs") continue;
      tsxSources(path, out);
      continue;
    }
    if (name.endsWith(".tsx")) out.push(path);
  }
  return out;
}

describe("SettingsPanel: menu Activity dihapus", () => {
  it("section nav: Workspace, Integrations, Aturan & memori, Backup", () => {
    const ids = [...sectionsBlock.matchAll(/id: "([a-z]+)"/g)].map((match) => match[1]);
    expect(ids).toEqual(["workspace", "integrations", "context", "backup"]);
    expect(sectionsBlock).not.toContain("activity");
    expect(sectionsBlock).not.toContain("ScrollText");
  });

  it("ikon section yang tersisa tetap terpasang", () => {
    expect(panel).toContain("FolderCog");
    expect(panel).toContain("Plug");
    expect(panel).toContain("Database");
    expect(panel).not.toContain("ActivityFeed");
  });

  it("union masih menerima nilai legacy dari App.tsx (batas tool)", () => {
    expect(panelRaw).toContain('| "activity"');
    expect(panelRaw).toContain("@deprecated");
  });
});

describe("SettingsView: feed Activity tidak dirender", () => {
  it("komponen ActivityFeed tidak lagi dipakai", () => {
    expect(view).not.toContain("<ActivityFeed");
    expect(view).not.toMatch(/import\s*\{[^}]*ActivityFeed[^}]*\}/);
    expect(view).not.toContain('section === "activity"');
  });

  it("section lain tetap utuh", () => {
    for (const anchor of [
      'section === "workspace"',
      'section === "integrations"',
      'section === "backup"',
      "function WorkspaceSection(",
      "function CloneSection(",
      "<BackupSettings",
    ]) {
      expect(view).toContain(anchor);
    }
  });

  it("prop activity dibiarkan opsional supaya SettingsTab di App.tsx tetap kompilasi", () => {
    expect(viewRaw).toContain("activity?: ActivityEvent[]");
    expect(viewRaw).toContain("@deprecated");
    // Tipe event tetap diimpor type-only (verbatimModuleSyntax).
    expect(viewRaw).toContain('import type { ActivityEvent } from "@/components/ActivityFeed";');
  });
});

describe("label section Activity tidak dipakai lagi", () => {
  it("tidak ada t(\"settings.panel.activity\") tersisa", () => {
    const hits = tsxSources(SRC_DIR)
      .filter((path) => readFileSync(path, "utf8").includes("settings.panel.activity"))
      .map((path) => path.slice(SRC_DIR.length));
    expect(hits).toEqual([]);
  });
});
