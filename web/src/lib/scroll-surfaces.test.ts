import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard pemakaian scroll pada **strip tab** dan **board tiket** (LOCAL-B0F2C7).
 *
 * `scroll-css.test.ts` menjaga berkas CSS-nya; test ini menjaga sisi komponen:
 * kelas yang dipakai, sumbu yang dikunci, dan penanda scroll yang dipakai
 * sebagai pengganti scrollbar di tab bar.
 *
 * Bug yang dijaga (gejala: "CSS scroll kadang tidak terapply"):
 * 1. `.overflow-x-auto` tanpa `overflow-y-hidden` -> `overflow-y` terhitung
 *    `auto`, jadi muncul scrollbar vertikal "hantu" (4 px di board, tab
 *    terpotong di strip 35 px). Terlihat di Windows/Linux, tidak di macOS.
 * 2. Tab tanpa `shrink-0` -> tab menyusut (judul terpotong) dan strip tidak
 *    pernah menggulir, sehingga aturan scroll tidak berefek sama sekali.
 * 3. Scrollbar sebagai penanda di strip 35 px -> tidak konsisten antar mesin
 *    (overlay di macOS, klasik di Windows), jadi harus ada fade tepi.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const tabStrip = read("../components/TabStrip.tsx");
const board = read("../components/TicketKanbanBoard.tsx");
const hook = read("../hooks/useScrollFade.ts");

describe("strip tab: scroller satu sumbu", () => {
  it("tablist memakai .tabbar-scroll (bukan overflow-x-auto lepas)", () => {
    expect(tabStrip).toContain("tabbar-scroll flex min-w-0 flex-1 items-stretch");
    expect(tabStrip).not.toContain("overflow-x-auto");
    expect(tabStrip).not.toContain("overflow-y-auto");
  });

  it("tab tidak boleh menyusut (kalau menyusut, strip tidak pernah menggulir)", () => {
    expect(tabStrip).toContain(
      '"group relative flex h-[35px] shrink-0 cursor-grab items-center gap-2 border-t border-r"',
    );
  });

  it("fade tepi diukur hook, atribut ditulis tanpa render ulang", () => {
    expect(tabStrip).toContain("useScrollFade<HTMLDivElement>(tabs.length)");
    expect(tabStrip).toContain("ref={stripRef}");
    expect(hook).toContain("element.dataset.scrollFade = next");
    expect(hook).not.toContain("useState");
    expect(hook).toContain("removeEventListener");
    expect(hook).toContain("ResizeObserver");
  });

  it("roda mouse vertikal menggulir strip secara horizontal", () => {
    expect(tabStrip).toContain("onWheel={handleWheel}");
    expect(tabStrip).toContain("horizontalWheelDelta(event.deltaX, event.deltaY, event.shiftKey)");
    expect(tabStrip).toContain("element.scrollLeft += delta");
    // Hanya berlaku saat memang ada overflow.
    expect(tabStrip).toContain("if (element.scrollWidth <= element.clientWidth) return;");
  });
});

describe("board tiket: sumbu dipisah tegas", () => {
  it("deret kolom hanya menggulir horizontal", () => {
    expect(board).toContain(
      'className="scroll-x flex h-full min-h-0 items-stretch gap-2.5 overflow-y-hidden pb-1.5"',
    );
    expect(board).not.toContain("overflow-x-auto");
  });

  it("isi kolom hanya menggulir vertikal, dengan gutter stabil", () => {
    expect(board).toContain('className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-1.5"');
    expect(board).not.toContain("overflow-y-auto");
    // Arbitrary property lama: menulis `scrollbar-width` langsung di elemen
    // membuat gaya global tidak bisa diwariskan/ditimpa secara konsisten.
    expect(board).not.toContain("[scrollbar-width:thin]");
  });

  it("kolom tetap membatasi tinggi (tanpa overflow-hidden isi kolom mendorong board)", () => {
    expect(board).toContain("flex h-full w-72 shrink-0 flex-col overflow-hidden rounded-lg border");
  });
});
