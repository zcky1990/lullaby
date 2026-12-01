import { afterEach, describe, expect, it } from "vitest";
import {
  NO_WINDOW_CAPABILITIES,
  normalizeCapabilities,
  readWindowCapabilities,
  resetWindowCapabilities,
  runWindowAction,
} from "@/lib/window-controls";
import { endWindowDrag, hasWindowDrag, moveWindowDrag, startWindowDrag } from "@/lib/window-drag";

/**
 * Kontrol jendela `frameless` (LOCAL-C7E1A4 rev. 2).
 *
 * Sisi Deno-nya diuji lewat pembacaan sumber (`test/desktop-window.test.ts`),
 * karena `Deno.BrowserWindow` tidak ada di runtime test. Berkas ini menguji sisi
 * webview: normalisasi kapabilitas, cache probe, dan pemanggilan binding.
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
      frameless: true,
      minimize: false,
      maximize: false,
      close: false,
    });
    expect(normalizeCapabilities({ frameless: true, minimize: true, maximize: true, close: true }))
      .toEqual({ frameless: true, minimize: true, maximize: true, close: true });
  });

  it("tanpa binding (browser biasa) tidak ada tombol window", async () => {
    await expect(readWindowCapabilities()).resolves.toEqual(NO_WINDOW_CAPABILITIES);
  });

  it("probe hanya dipanggil sekali (cache per sesi)", async () => {
    let calls = 0;
    setBindings({
      windowCapabilities: async () => {
        calls++;
        return { frameless: true, minimize: true, close: true };
      },
    });

    const first = await readWindowCapabilities();
    const second = await readWindowCapabilities();

    expect(first).toEqual({ frameless: true, minimize: true, maximize: false, close: true });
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
});

describe("drag jendela frameless", () => {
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
