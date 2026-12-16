import { describe, expect, it } from "vitest";
import {
  MAX_RECONNECT_ATTEMPTS,
  buildAppTerminalSocketUrl,
  buildTerminalSocketUrl,
  reconnectDelayMs,
  shortSessionId,
  socketOriginFrom,
  statusFromServer,
} from "@/lib/terminal-attach";

const base = {
  origin: "ws://127.0.0.1:8123",
  projectId: "project-1",
  sessionId: "session-1",
  shell: "zsh",
  cols: 120,
  rows: 40,
  replay: true,
};

describe("buildTerminalSocketUrl", () => {
  it("mengirim session id agar klien bisa reattach ke sesi yang sama", () => {
    const url = new URL(buildTerminalSocketUrl(base));
    expect(url.pathname).toBe("/api/projects/project-1/terminal");
    expect(url.searchParams.get("session")).toBe("session-1");
    expect(url.searchParams.get("shell")).toBe("zsh");
    expect(url.searchParams.get("cols")).toBe("120");
    expect(url.searchParams.get("rows")).toBe("40");
    expect(url.searchParams.get("replay")).toBe("1");
  });

  it("mematikan replay saat reconnect (agar isi xterm tidak dobel)", () => {
    const url = new URL(buildTerminalSocketUrl({ ...base, replay: false }));
    expect(url.searchParams.get("replay")).toBe("0");
  });

  it("membulatkan dan meng-clamp ukuran minimal", () => {
    const url = new URL(buildTerminalSocketUrl({ ...base, cols: 0, rows: 0.4 }));
    expect(url.searchParams.get("cols")).toBe("2");
    expect(url.searchParams.get("rows")).toBe("1");
  });

  it("membuang trailing slash pada origin", () => {
    const url = buildTerminalSocketUrl({ ...base, origin: "wss://example.test/" });
    expect(url.startsWith("wss://example.test/api/projects/")).toBe(true);
  });

  it("meng-encode project id", () => {
    const url = buildTerminalSocketUrl({ ...base, projectId: "a b" });
    expect(url).toContain("/api/projects/a%20b/terminal");
  });

  it("projectId kosong berarti sesi terminal milik aplikasi", () => {
    const url = new URL(buildTerminalSocketUrl({ ...base, projectId: "" }));
    expect(url.pathname).toBe("/api/app-terminal");
    expect(url.searchParams.get("session")).toBe("session-1");
    expect(url.searchParams.get("replay")).toBe("1");
  });

  it("projectId hanya spasi juga dianggap sesi aplikasi", () => {
    const url = new URL(buildTerminalSocketUrl({ ...base, projectId: "   " }));
    expect(url.pathname).toBe("/api/app-terminal");
  });
});

describe("buildAppTerminalSocketUrl", () => {
  it("merakit endpoint + query yang sama dengan sesi project", () => {
    const { projectId: _ignored, ...rest } = base;
    const url = new URL(buildAppTerminalSocketUrl(rest));
    expect(url.pathname).toBe("/api/app-terminal");
    expect(url.searchParams.get("shell")).toBe("zsh");
    expect(url.searchParams.get("cols")).toBe("120");
    expect(url.searchParams.get("rows")).toBe("40");
    expect(url.searchParams.get("session")).toBe("session-1");
  });

  it("membuang trailing slash pada origin", () => {
    const { projectId: _ignored, ...rest } = base;
    const url = buildAppTerminalSocketUrl({ ...rest, origin: "wss://example.test/" });
    expect(url.startsWith("wss://example.test/api/app-terminal?")).toBe(true);
  });
});

describe("reconnectDelayMs", () => {
  it("naik eksponensial dan dibatasi 5 detik", () => {
    expect(reconnectDelayMs(0)).toBe(300);
    expect(reconnectDelayMs(1)).toBe(600);
    expect(reconnectDelayMs(2)).toBe(1200);
    expect(reconnectDelayMs(3)).toBe(2400);
    expect(reconnectDelayMs(4)).toBe(4800);
    expect(reconnectDelayMs(5)).toBe(5000);
    expect(reconnectDelayMs(50)).toBe(5000);
  });

  it("mengabaikan attempt tidak valid", () => {
    expect(reconnectDelayMs(Number.NaN)).toBe(300);
    expect(reconnectDelayMs(-3)).toBe(300);
  });

  it("berhenti setelah batas percobaan", () => {
    expect(MAX_RECONNECT_ATTEMPTS).toBeGreaterThan(0);
  });
});

describe("statusFromServer", () => {
  it("memetakan status server ke status UI", () => {
    expect(statusFromServer("ready")).toBe("ready");
    expect(statusFromServer("starting")).toBe("connecting");
    expect(statusFromServer("exited")).toBe("closed");
    expect(statusFromServer("error")).toBe("error");
    expect(statusFromServer(undefined)).toBe("connecting");
  });
});

describe("socketOriginFrom", () => {
  it("memakai wss untuk https dan ws untuk http", () => {
    expect(socketOriginFrom("https:", "app.local")).toBe("wss://app.local");
    expect(socketOriginFrom("http:", "127.0.0.1:8080")).toBe("ws://127.0.0.1:8080");
  });
});

describe("shortSessionId", () => {
  it("memotong id panjang untuk tooltip", () => {
    expect(shortSessionId("12345678-abcd-4abc-9abc-abcdefabcdef")).toBe("12345678");
    expect(shortSessionId("abc")).toBe("abc");
    expect(shortSessionId("  abcdefghij  ")).toBe("abcdefgh");
  });
});
