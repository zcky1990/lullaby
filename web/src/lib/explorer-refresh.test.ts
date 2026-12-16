import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  loadedDirs,
  parseWorkspaceFsEvent,
  pickLoadedDirs,
  WORKSPACE_FS_DEBOUNCE_MS,
  WORKSPACE_FS_EVENT,
} from "./explorer-refresh";

/**
 * Guard **auto-refresh Explorer**.
 *
 * Masalah: file baru (dibuat dari terminal, `git checkout`, chat `write_file`,
 * atau aplikasi lain) tidak muncul di Explorer sampai tombol Refresh ditekan.
 *
 * Solusi: `src/server/fs-watch.ts` memantau `workspace_path` tiap project
 * dengan `Deno.watchFs`, lalu mem-publish event SSE `workspace.fs` berisi
 * `{ projectId, dirs, paths }`. `FileTreePanel` berlangganan lewat
 * `useEventSubscription` dan hanya me-refresh dir yang sedang dimuat, jadi
 * expand state / fokus / input rename tidak hilang. `paths` dipakai tab editor
 * untuk auto-reload isi file (VSX-3, lihat `file-reload.test.ts`).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const panel = read("../components/explorer/FileTreePanel.tsx");
const backend = read("../../../src/server/fs-watch.ts");
const bootstrap = read("../../../src/core/bootstrap.ts");

describe("event workspace.fs: parsing payload", () => {
  it("menerima objek event penuh (`{ type, payload }`)", () => {
    const change = parseWorkspaceFsEvent(
      { type: WORKSPACE_FS_EVENT, payload: { projectId: "p1", dirs: ["", "src"] } },
      "p1",
    );
    expect(change).toEqual({ dirs: ["", "src"], paths: [] });
  });

  it("menerima payload langsung", () => {
    expect(parseWorkspaceFsEvent({ projectId: "p1", dirs: ["docs"] }, "p1")).toEqual({
      dirs: ["docs"],
      paths: [],
    });
  });

  it("meneruskan `paths` file yang berubah (VSX-3)", () => {
    expect(
      parseWorkspaceFsEvent(
        { payload: { projectId: "p1", dirs: ["src"], paths: ["src/a.ts"] } },
        "p1",
      ),
    ).toEqual({ dirs: ["src"], paths: ["src/a.ts"] });
  });

  it("event dengan `paths` saja tetap dipakai (dir kosong)", () => {
    expect(parseWorkspaceFsEvent({ payload: { projectId: "p1", paths: ["a.ts"] } }, "p1"))
      .toEqual({ dirs: [], paths: ["a.ts"] });
  });

  it("event project lain diabaikan", () => {
    expect(parseWorkspaceFsEvent({ payload: { projectId: "p2", dirs: ["src"] } }, "p1")).toBeNull();
  });

  it("payload rusak / tanpa dirs / tanpa project aktif diabaikan", () => {
    expect(parseWorkspaceFsEvent(null, "p1")).toBeNull();
    expect(parseWorkspaceFsEvent({ payload: { projectId: "p1", dirs: [] } }, "p1")).toBeNull();
    expect(parseWorkspaceFsEvent({ payload: { projectId: "p1", dirs: "src" } }, "p1")).toBeNull();
    expect(parseWorkspaceFsEvent({ payload: { projectId: "p1", dirs: ["src"] } }, null)).toBeNull();
  });

  it("entri dirs/paths yang bukan string dibuang", () => {
    expect(
      parseWorkspaceFsEvent({ payload: { projectId: "p1", dirs: ["src", 7, null] } }, "p1"),
    ).toEqual({ dirs: ["src"], paths: [] });
    expect(
      parseWorkspaceFsEvent(
        { payload: { projectId: "p1", dirs: ["src"], paths: ["src/a.ts", 3] } },
        "p1",
      ),
    ).toEqual({ dirs: ["src"], paths: ["src/a.ts"] });
  });
});

describe("pemilihan dir yang di-refresh", () => {
  it("root selalu dianggap termuat", () => {
    const loaded = loadedDirs({});
    expect(loaded.has("")).toBe(true);
    expect(loaded.size).toBe(1);
  });

  it("folder yang pernah dibuka ikut termuat", () => {
    const loaded = loadedDirs({ src: [], "src/server": [] });
    expect([...loaded].sort()).toEqual(["", "src", "src/server"]);
  });

  it("hanya dir termuat yang di-refresh (expand state tidak hilang)", () => {
    const loaded = loadedDirs({ src: [] });
    expect(pickLoadedDirs(["", "src", "docs", "src/server"], loaded)).toEqual(["", "src"]);
  });

  it("dir belum pernah dibuka dilewati", () => {
    expect(pickLoadedDirs(["vendor"], loadedDirs({ src: [] }))).toEqual([]);
  });
});

describe("FileTreePanel: langganan event", () => {
  it("berlangganan workspace.fs lewat hub SSE tunggal (bukan EventSource baru)", () => {
    expect(panel).toContain("useEventSubscription(WORKSPACE_FS_EVENT");
    expect(panel).toContain('from "@/lib/events-provider"');
    expect(panel).not.toContain("new EventSource");
  });

  it("memakai helper murni + debounce, dan membersihkan timer saat unmount", () => {
    expect(panel).toContain("parseWorkspaceFsEvent(event, projectId)");
    expect(panel).toContain("pickLoadedDirs(pending, loadedDirsRef.current)");
    expect(panel).toContain("WORKSPACE_FS_DEBOUNCE_MS");
    expect(panel).toContain("clearTimeout(autoRefreshTimerRef.current)");
  });

  it("refresh manual tetap ada", () => {
    expect(panel).toContain('t("explorer.tree.refresh")');
  });
});

describe("backend: watcher workspace", () => {
  it("mem-publish workspace.fs dan tidak menulis ke tabel events", () => {
    expect(backend).toContain('export const WORKSPACE_FS_EVENT = "workspace.fs";');
    expect(backend).toContain("publish({ type: WORKSPACE_FS_EVENT, payload })");
    expect(backend).not.toContain("appendEvent");
  });

  it("memantau lewat Deno.watchFs recursive dengan debounce + batas aman", () => {
    expect(backend).toContain("Deno.watchFs(normalizedRoot, { recursive: true })");
    expect(backend).toContain("const DEBOUNCE_MS = 300;");
    expect(backend).toContain("const MAX_DIRS = 40;");
  });

  it("mengabaikan folder berat (node_modules, .git, dist, …)", () => {
    for (const segment of ["node_modules", ".git", "dist", "__pycache__"]) {
      expect(backend).toContain(`"${segment}"`);
    }
  });

  it("dijalankan dari bootstrapBackground (tidak menunda first paint)", () => {
    expect(bootstrap).toContain('await import("../server/fs-watch.ts")');
    expect(bootstrap).toContain("startWorkspaceWatchers()");
  });

  it("debounce klien lebih pendek dari debounce server", () => {
    expect(WORKSPACE_FS_DEBOUNCE_MS).toBeLessThan(300);
  });
});
