import { beforeEach, describe, expect, it } from "vitest";
import {
  type ChromeCommand,
  type ChromeState,
  chromeStateEqual,
  EMPTY_CHROME_STATE,
  publishChromeState,
  readChromeState,
  requestChromeCommand,
  resetChromeBus,
  subscribeChromeCommand,
  subscribeChromeState,
} from "@/lib/chrome";

function state(patch: Partial<ChromeState> = {}): ChromeState {
  return { ...EMPTY_CHROME_STATE, ...patch };
}

describe("bus chrome: state", () => {
  beforeEach(() => resetChromeBus());

  it("snapshot awal netral dan berjudul nama aplikasi", () => {
    expect(readChromeState()).toEqual(EMPTY_CHROME_STATE);
    expect(readChromeState().title).toBe("Lullaby");
  });

  it("publish memperbarui snapshot dan memanggil pelanggan", () => {
    const seen: ChromeState[] = [];
    subscribeChromeState((next) => seen.push(next));

    publishChromeState(
      state({ chatOpen: true, focusMode: true, title: "deno-app" }),
    );

    expect(readChromeState().chatOpen).toBe(true);
    expect(readChromeState().title).toBe("deno-app");
    expect(seen).toHaveLength(1);
    expect(seen[0].focusMode).toBe(true);
  });

  it("publish dengan nilai sama tidak memicu render ulang", () => {
    let calls = 0;
    subscribeChromeState(() => calls++);

    publishChromeState(state({ projectName: "deno-app", title: "deno-app" }));
    publishChromeState(state({ projectName: "deno-app", title: "deno-app" }));

    expect(calls).toBe(1);
  });

  it("pelanggan bisa berhenti berlangganan", () => {
    let calls = 0;
    const unsubscribe = subscribeChromeState(() => calls++);
    publishChromeState(state({ chatOpen: true }));
    unsubscribe();
    publishChromeState(state({ chatOpen: false }));
    expect(calls).toBe(1);
  });

  it("chromeStateEqual membandingkan semua field", () => {
    expect(chromeStateEqual(state(), state())).toBe(true);
    expect(chromeStateEqual(state(), state({ chatOpen: true }))).toBe(false);
    expect(chromeStateEqual(state(), state({ focusMode: true }))).toBe(false);
    expect(chromeStateEqual(state(), state({ asideCollapsed: true }))).toBe(
      false,
    );
    expect(chromeStateEqual(state(), state({ projectName: "x" }))).toBe(false);
    expect(chromeStateEqual(state(), state({ workspacePath: "/tmp" }))).toBe(
      false,
    );
    expect(chromeStateEqual(state(), state({ title: "x" }))).toBe(false);
  });
});

describe("bus chrome: perintah", () => {
  beforeEach(() => resetChromeBus());

  it("perintah diteruskan ke semua pelanggan", () => {
    const seen: ChromeCommand[] = [];
    subscribeChromeCommand((command) => seen.push(command));
    subscribeChromeCommand((command) => seen.push(command));

    requestChromeCommand({ type: "toggle-chat" });
    requestChromeCommand({ type: "toggle-layout" });
    requestChromeCommand({ type: "toggle-sidebar" });
    requestChromeCommand({ type: "open-settings" });

    expect(seen).toEqual([
      { type: "toggle-chat" },
      { type: "toggle-chat" },
      { type: "toggle-layout" },
      { type: "toggle-layout" },
      { type: "toggle-sidebar" },
      { type: "toggle-sidebar" },
      { type: "open-settings" },
      { type: "open-settings" },
    ]);
  });

  it("perintah tanpa pelanggan tidak melempar (host belum ter-mount)", () => {
    expect(() => requestChromeCommand({ type: "toggle-chat" })).not.toThrow();
  });

  it("unsubscribe menghentikan aliran perintah", () => {
    const seen: ChromeCommand[] = [];
    const unsubscribe = subscribeChromeCommand((command) => seen.push(command));
    requestChromeCommand({ type: "toggle-chat" });
    unsubscribe();
    requestChromeCommand({ type: "toggle-layout" });
    expect(seen).toEqual([{ type: "toggle-chat" }]);
  });
});
