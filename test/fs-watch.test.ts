import { equal, ok } from "node:assert/strict";
import { join } from "node:path";

const watch = await import("../src/server/fs-watch.ts");
const bus = await import("../src/server/bus.ts");

const dir = await Deno.makeTempDir();

Deno.test("fs-watch: root dinormalisasi (trim, backslash, slash di ujung)", () => {
  equal(watch.normalizeWorkspaceRoot("  /tmp/ws/ "), "/tmp/ws");
  equal(watch.normalizeWorkspaceRoot("C:\\work\\proj\\"), "C:/work/proj");
  equal(watch.normalizeWorkspaceRoot(null), "");
  equal(watch.normalizeWorkspaceRoot(undefined), "");
});

Deno.test("fs-watch: folder terabaikan dikenali", () => {
  ok(watch.isIgnoredWorkspacePath("node_modules/pkg/index.js"));
  ok(watch.isIgnoredWorkspacePath("src/.git/HEAD"));
  ok(watch.isIgnoredWorkspacePath("web/dist/assets/index.js"));
  equal(watch.isIgnoredWorkspacePath("src/server/router.ts"), false);
  equal(watch.isIgnoredWorkspacePath("docs/README.md"), false);
});

Deno.test("fs-watch: path absolut → direktori relatif (parent), di-dedupe", () => {
  const dirs = watch.toRelativeDirs("/tmp/ws", [
    "/tmp/ws/README.md",
    "/tmp/ws/src/a.ts",
    "/tmp/ws/src/b.ts",
    "/tmp/ws/src/server/router.ts",
  ]);
  equal(dirs.length, 3);
  ok(dirs.includes(""));
  ok(dirs.includes("src"));
  ok(dirs.includes("src/server"));
});

Deno.test("fs-watch: path di luar root dan folder terabaikan dibuang", () => {
  const dirs = watch.toRelativeDirs("/tmp/ws", [
    "/tmp/other/file.ts",
    "/tmp/ws/node_modules/pkg/index.js",
    "/tmp/ws/docs/guide.md",
  ]);
  equal(dirs.length, 1);
  equal(dirs[0], "docs");
});

Deno.test("fs-watch: root workspace Windows memakai backslash dari watcher", () => {
  const dirs = watch.toRelativeDirs("C:\\work\\proj", [
    "C:\\work\\proj\\src\\app.ts",
    "C:\\work\\proj\\package.json",
  ]);
  equal(dirs.length, 2);
  ok(dirs.includes("src"));
  ok(dirs.includes(""));
});

Deno.test("fs-watch: jumlah dir dibatasi", () => {
  const paths = Array.from({ length: 120 }, (_, index) => `/tmp/ws/d${index}/file.ts`);
  const dirs = watch.toRelativeDirs("/tmp/ws", paths);
  ok(dirs.length <= 40);
});

Deno.test("fs-watch: path absolut → file relatif (paths) untuk auto-reload editor", () => {
  const paths = watch.toRelativePaths("/tmp/ws", [
    "/tmp/ws/README.md",
    "/tmp/ws/src/a.ts",
    "/tmp/ws/src/a.ts",
    "/tmp/ws/node_modules/pkg/index.js",
    "/tmp/other/x.ts",
  ]);
  equal(paths.length, 2);
  ok(paths.includes("README.md"));
  ok(paths.includes("src/a.ts"));
});

Deno.test("fs-watch: jumlah paths dibatasi (git checkout bisa menyentuh banyak file)", () => {
  const raw = Array.from({ length: 60 }, (_, index) => `/tmp/ws/f${index}.ts`);
  ok(watch.toRelativePaths("/tmp/ws", raw).length <= 20);
});

Deno.test("fs-watch: penanda simpan-sendiri dipakai sekali lalu dibuang", () => {
  watch.clearSuppressedWorkspacePaths();
  watch.suppressWorkspacePath("/tmp/ws", "./own.ts");
  equal(watch.consumeSuppressedWorkspacePath("/tmp/ws", "own.ts"), true);
  // pemakaian kedua tidak disuppress lagi
  equal(watch.consumeSuppressedWorkspacePath("/tmp/ws", "own.ts"), false);
  equal(watch.suppressedWorkspacePathCount(), 0);
});

Deno.test({
  name: "fs-watch: file yang disimpan aplikasi sendiri tidak masuk ke `paths`",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const workspace = join(dir, "ws-self");
    await Deno.mkdir(workspace, { recursive: true });

    const handle = watch.watchWorkspaceRoot("project-self", workspace);
    const received: Array<{ paths?: unknown; dirs?: unknown }> = [];
    const off = bus.subscribe((data: string) => {
      const event = JSON.parse(data) as { type?: string; payload?: unknown };
      if (event.type !== watch.WORKSPACE_FS_EVENT) return;
      received.push((event.payload ?? {}) as { paths?: unknown; dirs?: unknown });
    });

    try {
      watch.clearSuppressedWorkspacePaths();
      await Deno.writeTextFile(join(workspace, "own.ts"), "const a = 1;\n");
      watch.suppressWorkspacePath(workspace, "own.ts");

      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && received.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      ok(received.length > 0, "event workspace.fs tidak pernah datang");
      for (const payload of received) {
        const paths = (payload.paths ?? []) as string[];
        ok(!paths.includes("own.ts"), `paths=${JSON.stringify(paths)}`);
      }
    } finally {
      off();
      handle.stop();
      watch.clearSuppressedWorkspacePaths();
    }
  },
});

Deno.test({
  name: "fs-watch: menulis file memicu event workspace.fs untuk project terkait",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const workspace = join(dir, "ws");
    await Deno.mkdir(join(workspace, "src"), { recursive: true });

    const handle = watch.watchWorkspaceRoot("project-1", workspace);
    const received: Array<{ projectId?: unknown; dirs?: unknown; paths?: unknown }> = [];
    const off = bus.subscribe((data: string) => {
      const event = JSON.parse(data) as { type?: string; payload?: unknown };
      if (event.type !== watch.WORKSPACE_FS_EVENT) return;
      received.push(
        (event.payload ?? {}) as {
          projectId?: unknown;
          dirs?: unknown;
          paths?: unknown;
        },
      );
    });

    try {
      await Deno.writeTextFile(join(workspace, "src", "baru.ts"), "export const a = 1;\n");

      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && received.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      ok(received.length > 0, "event workspace.fs tidak pernah datang");
      const first = received[0];
      equal(first.projectId, "project-1");
      ok(Array.isArray(first.dirs));
      ok((first.dirs as string[]).includes("src"), `dirs=${JSON.stringify(first.dirs)}`);
      // VSX-3: file relatif ikut dilaporkan supaya tab editor bisa auto-reload.
      ok(
        (first.paths as string[]).includes("src/baru.ts"),
        `paths=${JSON.stringify(first.paths)}`,
      );
    } finally {
      off();
      handle.stop();
    }
  },
});

Deno.test({
  name: "fs-watch: stop mematikan watcher dan membuang event tertunda",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const workspace = join(dir, "ws-stop");
    await Deno.mkdir(workspace, { recursive: true });
    const handle = watch.watchWorkspaceRoot("project-2", workspace);
    let hits = 0;
    const off = bus.subscribe((data: string) => {
      if (JSON.parse(data).type === watch.WORKSPACE_FS_EVENT) hits += 1;
    });
    await Deno.writeTextFile(join(workspace, "a.txt"), "x");
    handle.stop();
    const before = hits;
    await new Promise((resolve) => setTimeout(resolve, 600));
    equal(hits, before);
    off();
  },
});

Deno.test({
  name: "fs-watch: bersihkan folder temp",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    await Deno.remove(dir, { recursive: true });
  },
});
