import { beforeEach, describe, expect, it } from "vitest";
import {
  SPLIT_DEFAULT_WIDTH,
  SPLIT_MAX_RATIO,
  SPLIT_MAX_WIDTH,
  SPLIT_MIN_WIDTH,
  clampSplitWidth,
  persistSplitWidth,
  readSplitWidth,
  resetSplitWidth,
} from "@/lib/tab-split";

describe("clampSplitWidth", () => {
  it("menahan lebar di antara batas minimum dan maksimum", () => {
    expect(clampSplitWidth(10)).toBe(SPLIT_MIN_WIDTH);
    expect(clampSplitWidth(5000)).toBe(SPLIT_MAX_WIDTH);
    expect(clampSplitWidth(420)).toBe(420);
  });

  it("membatasi maksimum 60% lebar area yang tersedia", () => {
    expect(SPLIT_MAX_RATIO).toBe(0.6);
    expect(clampSplitWidth(900, 1000)).toBe(600);
    expect(clampSplitWidth(400, 1000)).toBe(400);
  });

  it("tidak pernah di bawah minimum meski area sempit", () => {
    expect(clampSplitWidth(500, 400)).toBe(SPLIT_MIN_WIDTH);
  });

  it("memakai default untuk nilai tidak valid", () => {
    expect(clampSplitWidth(Number.NaN)).toBe(SPLIT_DEFAULT_WIDTH);
    expect(clampSplitWidth(Number.POSITIVE_INFINITY)).toBe(SPLIT_DEFAULT_WIDTH);
  });

  it("membulatkan nilai pecahan (lebar piksel)", () => {
    expect(clampSplitWidth(333.6)).toBe(334);
  });
});

describe("resetSplitWidth (double-click grip, seperti VS Code)", () => {
  it("setengah lebar area konten", () => {
    expect(resetSplitWidth(1200)).toBe(600);
    expect(resetSplitWidth(900)).toBe(450);
  });

  it("tetap menghormati batas minimum & maksimum", () => {
    expect(resetSplitWidth(400)).toBe(SPLIT_MIN_WIDTH);
    expect(resetSplitWidth(4000)).toBe(SPLIT_MAX_WIDTH);
  });

  it("tanpa info area memakai lebar default", () => {
    expect(resetSplitWidth()).toBe(SPLIT_DEFAULT_WIDTH);
    expect(resetSplitWidth(Number.NaN)).toBe(SPLIT_DEFAULT_WIDTH);
    expect(resetSplitWidth(0)).toBe(SPLIT_DEFAULT_WIDTH);
  });
});

describe("persistensi lebar split", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("default saat belum pernah disimpan", () => {
    expect(readSplitWidth()).toBe(SPLIT_DEFAULT_WIDTH);
  });

  it("menyimpan nilai yang sudah di-clamp", () => {
    persistSplitWidth(5000);
    expect(readSplitWidth()).toBe(SPLIT_MAX_WIDTH);
  });

  it("mengabaikan nilai rusak di localStorage", () => {
    localStorage.setItem("rnd.splitWidth:v1", "bukan-angka");
    expect(readSplitWidth()).toBe(SPLIT_DEFAULT_WIDTH);
  });
});
