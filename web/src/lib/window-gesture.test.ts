import { describe, expect, it } from "vitest";
import {
  crossesDragThreshold,
  DOUBLE_PRESS_MS,
  DOUBLE_PRESS_PX,
  isDoublePress,
  isInteractiveTarget,
  NO_DRAG_SELECTOR,
  pressDistance,
  type PressSample,
} from "@/lib/window-gesture";

/**
 * Gestur title bar: dua `pointerdown` berurutan = klik ganda maximize.
 *
 * Regresi yang dijaga: dulu maximize hanya mengandalkan event `dblclick`.
 * Setelah area drag memanggil `preventDefault()` pada `pointerdown` (dan window
 * ikut bergeser saat drag), `dblclick` tidak selalu datang sehingga
 * double-click title bar "hilang". Deteksi sekarang dilakukan manual di sini.
 */

const sample = (time: number, x: number, y: number): PressSample => ({ time, x, y });

describe("jarak pointer", () => {
  it("memakai jarak Euclidean pada koordinat layar", () => {
    expect(pressDistance(sample(0, 0, 0), sample(0, 3, 4))).toBeCloseTo(5);
    expect(pressDistance(sample(0, 10, 10), sample(0, 10, 10))).toBe(0);
  });
});

describe("deteksi klik ganda", () => {
  it("klik pertama tidak pernah dianggap klik ganda", () => {
    expect(isDoublePress(null, sample(0, 0, 0))).toBe(false);
    expect(isDoublePress(undefined, sample(0, 0, 0))).toBe(false);
  });

  it("dua klik cepat dalam radius toleransi = klik ganda", () => {
    expect(isDoublePress(sample(1000, 200, 300), sample(1200, 202, 301))).toBe(true);
    // Tepat di batas waktu & jarak masih dihitung.
    expect(
      isDoublePress(sample(0, 0, 0), sample(DOUBLE_PRESS_MS, DOUBLE_PRESS_PX, 0)),
    ).toBe(true);
  });

  it("terlalu lambat, terlalu jauh, atau waktu mundur ditolak", () => {
    expect(isDoublePress(sample(0, 0, 0), sample(DOUBLE_PRESS_MS + 1, 0, 0))).toBe(false);
    expect(isDoublePress(sample(0, 0, 0), sample(100, DOUBLE_PRESS_PX + 1, 0))).toBe(false);
    expect(isDoublePress(sample(2000, 0, 0), sample(1000, 0, 0))).toBe(false);
    expect(isDoublePress(sample(0, 0, 0), sample(Number.NaN, 0, 0))).toBe(false);
  });

  it("batas bisa diatur (dipakai test / tuning platform)", () => {
    const prev = sample(0, 0, 0);
    const next = sample(600, 2, 0);
    expect(isDoublePress(prev, next)).toBe(false);
    expect(isDoublePress(prev, next, { maxDelayMs: 800 })).toBe(true);
    expect(
      isDoublePress(sample(0, 0, 0), sample(100, 10, 0), { maxDistancePx: 12 }),
    ).toBe(true);
  });
});

describe("ambang drag", () => {
  it("gerakan kecil (klik tunggal) tidak memindahkan window", () => {
    expect(crossesDragThreshold(sample(0, 100, 100), sample(20, 101, 101))).toBe(false);
    expect(crossesDragThreshold(sample(0, 100, 100), sample(20, 103, 100))).toBe(false);
  });

  it("gerakan melewati ambang memulai drag", () => {
    expect(crossesDragThreshold(sample(0, 100, 100), sample(20, 110, 100))).toBe(true);
    expect(
      crossesDragThreshold(sample(0, 0, 0), sample(20, 2, 0), 1),
    ).toBe(true);
  });
});

describe("target interaktif", () => {
  it("tombol, input, dan tab di dalam bar tetap menerima klik normal", () => {
    const button = document.createElement("button");
    const icon = document.createElement("svg");
    button.append(icon);

    const tab = document.createElement("div");
    tab.setAttribute("role", "tab");
    const label = document.createElement("span");
    tab.append(label);

    expect(isInteractiveTarget(button)).toBe(true);
    expect(isInteractiveTarget(icon)).toBe(true);
    expect(isInteractiveTarget(label)).toBe(true);
  });

  it("area kosong bar boleh dipakai drag + klik ganda", () => {
    const plain = document.createElement("div");
    const span = document.createElement("span");
    plain.append(span);
    expect(isInteractiveTarget(plain)).toBe(false);
    expect(isInteractiveTarget(span)).toBe(false);
  });

  it("opt-out eksplisit lewat data-no-window-drag", () => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-no-window-drag", "");
    const child = document.createElement("span");
    wrapper.append(child);
    expect(isInteractiveTarget(child)).toBe(true);
    expect(NO_DRAG_SELECTOR).toContain("[data-no-window-drag]");
  });

  it("target aneh (null, document) tidak melempar", () => {
    expect(isInteractiveTarget(null)).toBe(false);
    expect(isInteractiveTarget(undefined)).toBe(false);
    expect(isInteractiveTarget(document)).toBe(false);
    expect(isInteractiveTarget({})).toBe(false);
  });
});
