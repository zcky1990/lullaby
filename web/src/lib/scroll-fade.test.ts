import { describe, expect, it } from "vitest";
import { horizontalWheelDelta, scrollFadeState } from "@/lib/scroll-fade";

/**
 * Logika penanda scroll strip tab (LOCAL-B0F2C7).
 *
 * Fade tepi dipakai karena scrollbar tidak bisa diandalkan sebagai penanda:
 * macOS (`WKWebView`) memakai scrollbar overlay yang warnanya diabaikan,
 * sedangkan Windows/Linux memakai scrollbar klasik yang memakan 10 px dari
 * tinggi strip 35 px.
 */
describe("scrollFadeState", () => {
  it("tidak memberi fade bila konten muat", () => {
    expect(scrollFadeState(0, 400, 400)).toBe("none");
    expect(scrollFadeState(0, 400, 401)).toBe("none");
  });

  it("fade kanan saat berada di ujung kiri (masih ada tab di kanan)", () => {
    expect(scrollFadeState(0, 300, 900)).toBe("end");
  });

  it("fade kiri saat berada di ujung kanan", () => {
    expect(scrollFadeState(600, 300, 900)).toBe("start");
  });

  it("fade dua sisi saat berada di tengah", () => {
    expect(scrollFadeState(250, 300, 900)).toBe("both");
  });

  it("tahan terhadap pembulatan & nilai di luar jangkauan", () => {
    // Selisih 1-2 px karena pembulatan zoom tidak boleh memunculkan fade.
    expect(scrollFadeState(598, 300, 900)).toBe("start");
    expect(scrollFadeState(-40, 300, 900)).toBe("end");
    expect(scrollFadeState(9999, 300, 900)).toBe("start");
  });

  it("mengembalikan none untuk angka tidak valid", () => {
    expect(scrollFadeState(Number.NaN, 300, 900)).toBe("none");
    expect(scrollFadeState(0, Number.POSITIVE_INFINITY, 900)).toBe("none");
  });

  it("toleransi bisa diatur (mis. untuk zoom 200%)", () => {
    expect(scrollFadeState(4, 300, 900, 8)).toBe("end");
    expect(scrollFadeState(4, 300, 900, 0)).toBe("both");
  });
});

describe("horizontalWheelDelta", () => {
  it("menerjemahkan wheel vertikal menjadi scroll horizontal", () => {
    expect(horizontalWheelDelta(0, 120, false)).toBe(120);
    expect(horizontalWheelDelta(0, -120, false)).toBe(-120);
  });

  it("tidak menambah delta saat Shift (mesin sudah menangani)", () => {
    expect(horizontalWheelDelta(0, 120, true)).toBe(0);
  });

  it("tidak menambah delta saat trackpad menggeser horizontal", () => {
    expect(horizontalWheelDelta(80, 10, false)).toBe(0);
    expect(horizontalWheelDelta(-80, 10, false)).toBe(0);
  });

  it("mengabaikan nilai tidak valid", () => {
    expect(horizontalWheelDelta(0, Number.NaN, false)).toBe(0);
    expect(horizontalWheelDelta(Number.POSITIVE_INFINITY, 0, false)).toBe(0);
  });
});
