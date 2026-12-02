import { equal, ok } from "node:assert/strict";
import {
  envFlagEnabled,
  isTitlebarStyle,
  resolveWindowChrome,
} from "../src/desktop/window-chrome.ts";

/**
 * Kebijakan title bar (`src/desktop/window-chrome.ts`).
 *
 * Tujuannya: aplikasi hanya punya **satu** baris judul. Windows/Linux memakai
 * `frameless`, macOS memakai `transparentTitlebar` (traffic light native tetap
 * ada), dan dua env escape hatch bisa memaksa salah satunya.
 *
 * Modul ini murni (tidak menyentuh `Deno.BrowserWindow`), jadi bisa diuji
 * langsung - berbeda dengan `src/desktop/window.ts` yang hanya dijaga lewat
 * pembacaan sumber.
 */

Deno.test("window-chrome: Windows/Linux memakai frameless", () => {
  for (const os of ["windows", "linux"]) {
    const chrome = resolveWindowChrome({ os });
    equal(chrome.style, "frameless");
    equal(chrome.frameless, true);
    equal(chrome.transparentTitlebar, false);
  }
});

Deno.test("window-chrome: macOS memakai title bar transparan (traffic light native)", () => {
  const chrome = resolveWindowChrome({ os: "darwin" });
  equal(chrome.style, "overlay");
  // Frame tetap: traffic light (close/minimize/zoom) harus tetap ada di macOS.
  equal(chrome.frameless, false);
  equal(chrome.transparentTitlebar, true);
});

Deno.test("window-chrome: LULLABY_FRAMED_WINDOW menang atas platform", () => {
  const chrome = resolveWindowChrome({ os: "darwin", forceFramed: true });
  equal(chrome.style, "native");
  equal(chrome.frameless, false);
  equal(chrome.transparentTitlebar, false);
});

Deno.test("window-chrome: LULLABY_FRAMELESS_WINDOW memaksa frameless di macOS", () => {
  const chrome = resolveWindowChrome({ os: "darwin", forceFrameless: true });
  equal(chrome.style, "frameless");
  equal(chrome.frameless, true);
  equal(chrome.transparentTitlebar, false);
});

Deno.test("window-chrome: framed menang bila kedua escape hatch aktif", () => {
  const chrome = resolveWindowChrome({ os: "linux", forceFramed: true, forceFrameless: true });
  equal(chrome.style, "native");
});

Deno.test("window-chrome: hanya gaya overlay yang mengirim transparentTitlebar", () => {
  const cases = [
    resolveWindowChrome({ os: "darwin" }),
    resolveWindowChrome({ os: "linux" }),
    resolveWindowChrome({ os: "darwin", forceFramed: true }),
    resolveWindowChrome({ os: "darwin", forceFrameless: true }),
  ];
  for (const chrome of cases) {
    equal(
      chrome.transparentTitlebar,
      chrome.style === "overlay",
      "transparentTitlebar hanya masuk akal bersama title bar OS (overlay)",
    );
    equal(chrome.frameless, chrome.style === "frameless");
  }
});

Deno.test("window-chrome: env flag hanya menerima 1/true/yes", () => {
  for (const value of ["1", "true", "TRUE", " yes ", "Yes"]) {
    equal(envFlagEnabled(value), true, `${value} harus dianggap aktif`);
  }
  for (const value of [null, undefined, "", "0", "false", "no", "on"]) {
    equal(envFlagEnabled(value), false, `${String(value)} harus dianggap tidak aktif`);
  }
});

Deno.test("window-chrome: gaya title bar divalidasi", () => {
  ok(isTitlebarStyle("frameless"));
  ok(isTitlebarStyle("overlay"));
  ok(isTitlebarStyle("native"));
  equal(isTitlebarStyle("FRAMELESS"), false);
  equal(isTitlebarStyle(1), false);
  equal(isTitlebarStyle(null), false);
});
