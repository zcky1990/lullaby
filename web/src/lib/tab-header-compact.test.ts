import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard **header tab file/dokumen versi padat**.
 *
 * Masalah: baris judul tab File dan tab Document (path/judul + tombol Simpan,
 * Generate ticket, Edit, Sync, Preview) memakai setelan bawaan (`py-2`,
 * tombol `size="sm"`, ikon 16 px) sehingga memakan ±45 px tinggi layar.
 *
 * Solusi sengaja **presentasional** dan tanpa menyentuh `App.tsx`:
 * `TabWorkspace` menambahkan dua atribut pada pembungkus konten tab
 * (`data-tab-chrome="compact"` + `data-tab-kind`), lalu `web/src/tab-header.css`
 * memadatkan baris header lewat selektor yang dibatasi dua jenis tab itu.
 *
 * Kontrak yang dijaga:
 * 1. Tidak ada elemen pembungkus baru — layout flex + `overflow-hidden` tetap.
 * 2. Hanya tab `file` dan `document`; jenis lain tidak tersentuh.
 * 3. Aturan **inert** bila baris pertama bukan baris aksi (`:has(button)`) atau
 *    kalau yang tertangkap justru wadah isi (`:not([class*="h-full"])`,
 *    `:not([class*="flex-1"])`, `:not([class*="overflow"])`). Salah tebak
 *    struktur = tanpa efek, bukan teks dokumen yang ikut menyusut.
 * 4. Tanpa `!important` dan diimpor paling akhir (`main.tsx`).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const cssRaw = read("../tab-header.css");
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, "");
const mainTsx = read("../main.tsx");
const tabWorkspace = read("../components/TabWorkspace.tsx");

describe("TabWorkspace: hook presentasional", () => {
  it("menambahkan atribut, bukan elemen pembungkus", () => {
    expect(tabWorkspace).toContain("data-tab-kind={tab?.kind}");
    expect(tabWorkspace).toContain('data-tab-chrome={tab ? "compact" : undefined}');
    // Kelas pembungkus tetap dari `tab-shell` (kontrak tab-ui.test.ts).
    expect(tabWorkspace).toContain("className={tabContentClass(tab?.kind)}");
  });
});

describe("tab-header.css: cakupan & urutan impor", () => {
  it("diimpor main.tsx setelah index.css", () => {
    const index = mainTsx.indexOf('import "@/index.css"');
    const header = mainTsx.indexOf('import "@/tab-header.css"');
    expect(index).toBeGreaterThan(-1);
    expect(header).toBeGreaterThan(index);
  });

  it("hanya berlaku untuk tab file dan document", () => {
    expect(css).toContain('[data-tab-chrome="compact"]');
    expect(css).toContain(':is([data-tab-kind="file"], [data-tab-kind="document"])');
    for (const kind of ["workspace", "ticket", "review", "api", "git", "settings"]) {
      expect(css).not.toContain(`[data-tab-kind="${kind}"]`);
    }
  });

  it("inert bila baris pertama tab bukan baris aksi", () => {
    expect(css).toContain(":has(button)");
    expect(css).toContain(":has(> button)");
    expect(css).toContain(':not([class*="h-full"])');
    // Wadah isi (scroller / flex-1) tidak boleh dianggap header.
    expect(css).toContain(':not([class*="flex-1"])');
    expect(css).toContain(':not([class*="overflow"])');
  });

  it("tidak menyasar semua elemen dan tanpa !important", () => {
    expect(css).not.toContain("* {");
    expect(css).not.toContain("!important");
  });
});

describe("tab-header.css: hasil yang diharapkan", () => {
  it("tombol aksi jadi 22 px dan tidak lagi lebarnya tetap (ikon saja)", () => {
    expect(css).toContain("height: 22px;");
    expect(css).toContain("width: auto;");
    expect(css).toContain("padding-inline: 6px;");
  });

  it("ikon 13 px dan teks 11 px", () => {
    expect(css).toContain("width: 13px;");
    expect(css).toContain("height: 13px;");
    expect(css).toContain("font-size: 11px;");
  });

  it("padding vertikal header dirapatkan", () => {
    expect(css).toContain("padding-block: 3px;");
  });
});
