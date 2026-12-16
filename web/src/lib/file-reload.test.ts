import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decideFileDiskAction, isChangedFile } from "./file-reload";

/**
 * Guard **VSX-3** (LOCAL-E5D7FC): auto-reload tab file saat file berubah di disk.
 *
 * Explorer sudah auto-refresh (VSX-1), tetapi isi tab editor yang terbuka tidak
 * ikut berubah saat file disentuh terminal / `git checkout` / chat `write_file`.
 * Aturannya seperti VS Code:
 * - tab tidak dirty → isi baru dari disk dipakai;
 * - tab dirty → hanya ditandai konflik, edit user tidak pernah ditimpa.
 *
 * `decideFileDiskAction` adalah satu-satunya penentu aksi (`reload` /
 * `conflict` / `ignore`) dan dipakai `useEditorTabs`.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const editorTabs = read("../hooks/useEditorTabs.ts");
const app = read("../App.tsx");
const tabTypes = read("./tab-types.ts");
const backend = read("../../../src/server/fs-watch.ts");
const router = read("../../../src/server/router.ts");

describe("pencocokan path dengan daftar file yang berubah", () => {
  it("cocok persis (path relatif)", () => {
    expect(isChangedFile("src/a.ts", ["src/a.ts"])).toBe(true);
    expect(isChangedFile("src/a.ts", ["src/b.ts"])).toBe(false);
  });

  it("path absolut dari tab cocok dengan path relatif dari watcher", () => {
    expect(isChangedFile("/work/proj/src/a.ts", ["src/a.ts"])).toBe(true);
    expect(isChangedFile("src/a.ts", ["/work/proj/src/a.ts"])).toBe(true);
  });

  it("dua path relatif tidak dicocokkan lewat suffix (hindari tab lain ikut reload)", () => {
    expect(isChangedFile("a.ts", ["src/a.ts"])).toBe(false);
    expect(isChangedFile("src/a.ts", ["a.ts"])).toBe(false);
  });

  it("path kosong / daftar berubah kosong diabaikan", () => {
    expect(isChangedFile("", ["src/a.ts"])).toBe(false);
    expect(isChangedFile(null, ["src/a.ts"])).toBe(false);
    expect(isChangedFile("src/a.ts", [])).toBe(false);
    expect(isChangedFile("src/a.ts", null)).toBe(false);
  });

  it("separator Windows dinormalkan", () => {
    expect(isChangedFile("src\\a.ts", ["src/a.ts"])).toBe(true);
  });
});

describe("penentuan aksi: reload / conflict / ignore", () => {
  const base = { tabPath: "src/a.ts", changedPaths: ["src/a.ts"] };

  it("tab bersih → reload", () => {
    expect(
      decideFileDiskAction({ ...base, dirty: false, currentContent: "lama", nextContent: "baru" }),
    ).toBe("reload");
  });

  it("file lain yang berubah → ignore", () => {
    expect(
      decideFileDiskAction({
        tabPath: "src/a.ts",
        changedPaths: ["src/b.ts"],
        dirty: false,
        currentContent: "lama",
        nextContent: "baru",
      }),
    ).toBe("ignore");
  });

  it("isi dari disk sama dengan isi model → ignore (termasuk simpan sendiri)", () => {
    expect(
      decideFileDiskAction({ ...base, dirty: false, currentContent: "sama", nextContent: "sama" }),
    ).toBe("ignore");
    expect(
      decideFileDiskAction({ ...base, dirty: true, currentContent: "sama", nextContent: "sama" }),
    ).toBe("ignore");
  });

  it("tab dirty → conflict, bukan reload", () => {
    expect(
      decideFileDiskAction({ ...base, dirty: true, currentContent: "edit user", nextContent: "disk" }),
    ).toBe("conflict");
  });

  it("tab masih loading / biner / error diabaikan", () => {
    const input = { ...base, dirty: false, currentContent: "", nextContent: "baru" };
    expect(decideFileDiskAction({ ...input, loading: true })).toBe("ignore");
    expect(decideFileDiskAction({ ...input, binary: true })).toBe("ignore");
    expect(decideFileDiskAction({ ...input, hasError: true })).toBe("ignore");
  });

  it("belum ada isi dari disk (belum di-fetch) → tidak menebak, ignore", () => {
    expect(decideFileDiskAction({ ...base, dirty: false, currentContent: "lama" })).toBe("ignore");
  });

  it("tab dirty tanpa isi baru tetap conflict (banner, bukan timpa)", () => {
    expect(decideFileDiskAction({ ...base, dirty: true, currentContent: "edit user" })).toBe(
      "conflict",
    );
  });
});

describe("guard: isi user tidak pernah ditimpa saat dirty", () => {
  it("useEditorTabs memakai helper murni untuk memutuskan aksi", () => {
    expect(editorTabs).toContain("decideFileDiskAction(");
    expect(editorTabs).toContain("isChangedFile(path, changed)");
  });

  it("hanya aksi `reload` yang boleh mengganti isi tab", () => {
    expect(editorTabs).toContain('if (action === "reload") patchTab(live.id, { content: nextContent });');
    // konflik hanya menandai flag, tidak menyentuh `content`
    expect(editorTabs).toContain('patchTab(live.id, { conflict: true })');
    expect(editorTabs).not.toMatch(
      /if \(action === "conflict"[^)]*\)\s*patchTab\([^)]*content/,
    );
  });

  it("dirty dibaca ulang setelah fetch (isi bisa berubah selama menunggu)", () => {
    expect(editorTabs).toContain("const live = tabsRef.current.find((item) => item.id === tab.id)");
    expect(editorTabs).toContain("dirty: live.dirty");
    expect(editorTabs).toContain('currentContent: live.content ?? ""');
  });

  it("tab loading / biner / error dilewati", () => {
    expect(editorTabs).toContain(
      'if (tab.kind !== "file" || tab.loading || tab.binary || tab.error) continue;',
    );
  });
});

describe("klien: langganan event + debounce", () => {
  it("berlangganan workspace.fs lewat hub SSE tunggal", () => {
    expect(editorTabs).toContain("useEventSubscription(WORKSPACE_FS_EVENT");
    expect(editorTabs).toContain('from "@/lib/events-provider"');
    expect(editorTabs).not.toContain("new EventSource");
  });

  it("menggabung beberapa event (coalesce) dan membersihkan timer saat unmount", () => {
    expect(editorTabs).toContain("pendingChangedPathsRef.current.add(path)");
    expect(editorTabs).toContain("WORKSPACE_FS_DEBOUNCE_MS");
    expect(editorTabs).toContain("clearTimeout(diskSyncTimerRef.current)");
  });

  it("tab file punya flag konflik + banner dengan tombol Muat ulang / Biarkan", () => {
    expect(tabTypes).toContain("conflict?: boolean;");
    expect(app).toContain("{tab.conflict");
    expect(app).toContain("File berubah di disk");
    expect(app).toContain("Muat ulang");
    expect(app).toContain("Biarkan");
    expect(app).toContain("onReloadFromDisk={() => openFile(tab.ref ?? tab.title, true)}");
    expect(app).toContain("onDismissConflict={() => patchTab(tab.id, { conflict: false })}");
  });
});

describe("backend: paths di payload + suppress simpan sendiri", () => {
  it("payload workspace.fs membawa paths", () => {
    expect(backend).toContain("paths: string[];");
    expect(backend).toContain("const paths = toRelativePaths(normalizedRoot, raw)");
    expect(backend).toContain("const payload: WorkspaceFsPayload = { projectId, dirs, paths };");
    expect(backend).toContain("const MAX_PATHS = 20;");
  });

  it("PUT /files/content menandai file yang disimpan aplikasi sendiri", () => {
    expect(router).toContain(
      'import { suppressWorkspacePath } from "./fs-watch.ts";',
    );
    expect(router).toContain("suppressWorkspacePath(project.workspace_path, parsed.data.path);");
  });

  it("root watcher di-resolve (macOS: /var vs /private/var) supaya event tidak hilang", () => {
    expect(backend).toContain("function resolveWatchRoot(");
    expect(backend).toContain("Deno.realPathSync");
  });

  it("penanda suppress dipakai sekali lalu dibuang", () => {
    expect(backend).toContain("export function suppressWorkspacePath(");
    expect(backend).toContain("map.delete(rel)");
    expect(backend).toContain("!consumeSuppressedWorkspacePath(normalizedRoot, rel)");
  });
});
