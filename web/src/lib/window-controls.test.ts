import { afterEach, describe, expect, it } from "vitest";
import {
  NO_WINDOW_CAPABILITIES,
  normalizeCapabilities,
  readWindowCapabilities,
  resetWindowCapabilities,
  runWindowAction,
  toggleMaximizeWindow,
} from "@/lib/window-controls";
import {
  endWindowDrag,
  hasWindowDrag,
  moveWindowDrag,
  startWindowDrag,
} from "@/lib/window-drag";

/**
 * Kontrol jendela (dedicated TitleBar + frameless/overlay).
 *
 * Sisi Deno-nya diuji lewat pembacaan sumber (`test/desktop-window.test.ts`) dan
 * modul kebijakan murni (`test/window-chrome.test.ts`), karena
 * `Deno.BrowserWindow` tidak ada di runtime test. Berkas ini menguji sisi
 * webview: normalisasi kapabilitas (termasuk gaya title bar), cache probe, dan
 * pemanggilan binding.
 */

interface BindingsHost {
  bindings?: unknown;
}

function setBindings(value: unknown): void {
  (globalThis as unknown as BindingsHost).bindings = value;
}

afterEach(() => {
  delete (globalThis as unknown as BindingsHost).bindings;
  resetWindowCapabilities();
});

describe("kapabilitas jendela", () => {
  it("payload tidak dikenal jatuh ke kapabilitas kosong", () => {
    expect(normalizeCapabilities(null)).toEqual(NO_WINDOW_CAPABILITIES);
    expect(normalizeCapabilities("frameless")).toEqual(NO_WINDOW_CAPABILITIES);
    expect(normalizeCapabilities({})).toEqual(NO_WINDOW_CAPABILITIES);
  });

  it("hanya boolean true yang dianggap didukung", () => {
    expect(normalizeCapabilities({ frameless: true, minimize: "yes", close: 1 })).toEqual({
      titlebar: "frameless",
      frameless: true,
      overlay: false,
      minimize: false,
      maximize: false,
      close: false,
    });
    expect(normalizeCapabilities({ frameless: true, minimize: true, maximize: true, close: true }))
      .toEqual({
        titlebar: "frameless",
        frameless: true,
        overlay: false,
        minimize: true,
        maximize: true,
        close: true,
      });
  });

  it("gaya title bar dibaca dari payload dan divalidasi", () => {
    expect(normalizeCapabilities({ titlebar: "overlay", overlay: true }).titlebar).toBe("overlay");
    expect(normalizeCapabilities({ titlebar: "native" }).titlebar).toBe("native");
    // Nilai asing diabaikan, diturunkan dari boolean yang ada.
    expect(normalizeCapabilities({ titlebar: "frameless-wannabe", frameless: true }).titlebar).toBe(
      "frameless",
    );
    expect(normalizeCapabilities({ titlebar: 42, overlay: true }).titlebar).toBe("overlay");
    expect(normalizeCapabilities({ titlebar: "overlay", frameless: false, overlay: true })).toEqual({
      titlebar: "overlay",
      frameless: false,
      overlay: true,
      minimize: false,
      maximize: false,
      close: false,
    });
  });

  it("tanpa binding (browser biasa) tidak ada tombol window", async () => {
    await expect(readWindowCapabilities()).resolves.toEqual(NO_WINDOW_CAPABILITIES);
  });

  it("probe hanya dipanggil sekali (cache per sesi)", async () => {
    let calls = 0;
    setBindings({
      windowCapabilities: async () => {
        calls++;
        return { titlebar: "frameless", frameless: true, minimize: true, close: true };
      },
    });

    const first = await readWindowCapabilities();
    const second = await readWindowCapabilities();

    expect(first).toEqual({
      titlebar: "frameless",
      frameless: true,
      overlay: false,
      minimize: true,
      maximize: false,
      close: true,
    });
    expect(second).toEqual(first);
    expect(calls).toBe(1);
  });

  it("probe yang melempar diperlakukan sebagai tanpa kapabilitas", async () => {
    setBindings({
      windowCapabilities: async () => {
        throw new Error("window sudah ditutup");
      },
    });
    await expect(readWindowCapabilities()).resolves.toEqual(NO_WINDOW_CAPABILITIES);
  });
});

describe("aksi jendela", () => {
  it("tanpa binding selalu false", async () => {
    await expect(runWindowAction("close")).resolves.toBe(false);
  });

  it("meneruskan aksi dan melaporkan hasil boolean", async () => {
    const seen: string[] = [];
    setBindings({
      windowControl: async (action: string) => {
        seen.push(action);
        return action === "close";
      },
    });

    await expect(runWindowAction("close")).resolves.toBe(true);
    await expect(runWindowAction("minimize")).resolves.toBe(false);
    expect(seen).toEqual(["close", "minimize"]);
  });

  it("nilai non-boolean dari binding tidak dianggap sukses", async () => {
    setBindings({ windowControl: async () => "ok" });
    await expect(runWindowAction("maximize")).resolves.toBe(false);
  });

  it("binding yang melempar tidak pernah sampai ke UI", async () => {
    setBindings({
      windowControl: async () => {
        throw new Error("boom");
      },
    });
    await expect(runWindowAction("minimize")).resolves.toBe(false);
  });

  it("toggleMaximizeWindow mengirim screen.avail* ke binding", async () => {
    const seen: unknown[] = [];
    setBindings({
      windowControl: async (payload) => {
        seen.push(payload);
        return true;
      },
    });
    await expect(toggleMaximizeWindow()).resolves.toBe(true);
    expect(seen).toHaveLength(1);
    const payload = seen[0] as {
      action: string;
      width: number;
      height: number;
      x: number;
      y: number;
    };
    expect(payload.action).toBe("maximize");
    expect(payload.width).toBe(globalThis.screen.availWidth);
    expect(payload.height).toBe(globalThis.screen.availHeight);
  });
});

describe("drag jendela", () => {
  it("tanpa binding, drag tidak aktif", () => {
    expect(hasWindowDrag()).toBe(false);
    expect(() => startWindowDrag(10, 20)).not.toThrow();
  });

  it("mengirim tiga fase dengan koordinat layar", () => {
    const seen: unknown[] = [];
    setBindings({
      windowDrag: (payload: unknown) => {
        seen.push(payload);
        return Promise.resolve(true);
      },
    });

    expect(hasWindowDrag()).toBe(true);
    startWindowDrag(100, 200);
    moveWindowDrag(140, 260);
    endWindowDrag();

    expect(seen).toEqual([
      { phase: "start", screenX: 100, screenY: 200 },
      { phase: "move", screenX: 140, screenY: 260 },
      { phase: "end" },
    ]);
  });

  it("binding yang melempar tidak memutus drag handler", () => {
    setBindings({
      windowDrag: () => {
        throw new Error("window hilang");
      },
    });
    expect(() => startWindowDrag(1, 2)).not.toThrow();
  });
});
