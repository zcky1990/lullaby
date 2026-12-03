import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard UI Menu API (regresi bug yang pernah dilaporkan):
 *
 * 1. **Teks panjang keluar dari dialog** — semua `DialogContent` Menu API wajib
 *    dibatasi tinggi (`max-h-[calc(100dvh-2rem)]`) + `overflow-hidden`, isinya
 *    `overflow-y-auto`, dan teks panjang memakai `break-words`/`break-all`.
 * 2. **Alur collection** — dialog import tidak boleh lagi membuat collection
 *    sementara untuk pratinjau (pakai endpoint `/api-collections/import`), dan
 *    panel wajib memakai `collectionHealth()` + langsung membuka Setup wizard
 *    untuk collection git yang baru dibuat.
 * 3. **Scope git** — wizard wajib menawarkan "pakai git project" vs "worktree
 *    terpisah"; tombol Commit/Push/Repair panel API hanya untuk scope worktree.
 * 4. **Pemilih folder** — input path worktree dan folder repo project punya
 *    tombol browse ke dialog folder native, dan hasil pilihan langsung
 *    divalidasi ulang (preflight) tanpa menutup dialog.
 * 5. **Sumber clone** — wizard punya dropdown sumber (`existing`/`clone`),
 *    pilihan protokol SSH/HTTPS + input URL clone, dan folder tujuan clone
 *    divalidasi sebelum setup. Panel wajib menampilkan badge `clone` dan tombol
 *    ganti branch (dialog branch di-`lazy()`).
 * 6. **Dialog commit full screen** — commit dulu modal kecil `fixed inset-0` di
 *    dalam panel (terlihat "cuma di sidebar" karena container panel memakai
 *    transform/zoom). Sekarang wajib `DialogContent` (portal Radix) yang
 *    mengisi seluruh viewport, dan panel tidak lagi merender modal sendiri.
 *
 * Path dicari dari cwd (`web/` atau root repo) seperti test guard lain supaya
 * tidak bergantung pada `import.meta.url` di jsdom.
 */
const CANDIDATES = [join(process.cwd(), "src"), join(process.cwd(), "web", "src")];
const SRC = CANDIDATES.find((dir) => existsSync(join(dir, "App.tsx"))) ?? CANDIDATES[0];
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const DIALOGS = [
  "components/api/ApiGitSetupDialog.tsx",
  "components/api/ApiEnvironmentDialog.tsx",
  "components/api/ApiImportDialog.tsx",
  "components/api/ApiBranchesDialog.tsx",
] as const;

describe("Menu API: dialog tidak meluber", () => {
  it("setiap DialogContent dibatasi tinggi dan punya area scroll", () => {
    for (const file of DIALOGS) {
      const source = read(file);
      const content = /<DialogContent className="([^"]+)"/.exec(source)?.[1] ?? "";
      expect(content, `${file}: DialogContent`).toContain("max-h-[calc(100dvh-2rem)]");
      expect(content, `${file}: DialogContent`).toContain("overflow-hidden");
      expect(content, `${file}: DialogContent`).toContain("flex-col");
      // Isi dialog yang panjang harus bisa di-scroll, bukan mendorong keluar layar.
      expect(source, `${file}: body scroll`).toContain("flex-1");
      expect(source, `${file}: body scroll`).toContain("overflow-y-auto");
      expect(source, `${file}: min-w-0`).toContain("min-w-0");
      expect(source, `${file}: teks panjang`).toContain("break-words");
    }
  });

  it("path/stack/branch panjang di dialog setup, import & branch di-break", () => {
    expect(read("components/api/ApiGitSetupDialog.tsx")).toContain("break-all");
    expect(read("components/api/ApiImportDialog.tsx")).toContain("break-all");
    expect(read("components/api/ApiBranchesDialog.tsx")).toContain("break-all");
  });

  it("dialog commit shell (portal), bukan modal kecil di dalam panel", () => {
    const commit = read("components/api/ApiCommitDialog.tsx");
    // `DialogContent` Radix me-render lewat portal ke document.body, jadi tidak
    // terkurung container panel/sidebar.
    expect(commit).toContain("<DialogContent");
    expect(commit).toContain("showCloseButton={false}");
    // Area kerja shell = prop `shell` (bukan fullscreen yang menutupi chrome).
    expect(commit).toContain("\n        shell\n");
    expect(commit).not.toContain("\n        fullscreen\n");
    expect(commit).not.toContain("h-dvh");
    const dialog = read("components/ui/dialog.tsx");
    expect(dialog).toContain("shell?: boolean");
    expect(dialog).toContain('data-shell={layout === "shell" ? "true" : undefined}');
    expect(dialog).toContain("SHELL_CLASSES");
    // Aturan dialog lain tetap berlaku: area scroll dibatasi + teks di-break.
    expect(commit).toContain("overflow-y-auto");
    expect(commit).toContain("min-h-0");
    expect(commit).toContain("break-words");

    // Panel hanya membuka dialog (lazy); modal `fixed inset-0` lama sudah hilang.
    const panel = read("components/api/ApiPanel.tsx");
    expect(panel).toContain('import("@/components/api/ApiCommitDialog")');
    expect(panel).toContain("<ApiCommitDialog");
    expect(panel).not.toContain("fixed inset-0 z-50");
    expect(panel).not.toContain("commitMessage");
  });

  it("dialog commit memuat status sendiri dan tetap terbuka setelah commit", () => {
    const commit = read("components/api/ApiCommitDialog.tsx");
    expect(commit).toContain("apiClientApi.gitStatus(");
    expect(commit).toContain("apiClientApi.gitCommit(");
    // Setelah commit: refresh status + tampilkan hash, bukan langsung menutup.
    expect(commit).toContain("api.commit.done");
    expect(commit).toContain("collectGitFiles(");
    // Keyboard: Cmd/Ctrl+Enter untuk commit.
    expect(commit).toContain("event.metaKey || event.ctrlKey");
  });
});

describe("Menu API: alur collection", () => {
  const panel = read("components/api/ApiPanel.tsx");
  const importDialog = read("components/api/ApiImportDialog.tsx");

  it("panel memakai satu sumber keputusan health", () => {
    expect(panel).toContain("collectionHealth(");
    expect(panel).toContain("canEditRequests(");
    expect(panel).toContain("canCommit(");
    expect(panel).toContain("requiresSetupAfterCreate(");
    expect(panel).toContain("needsSetupWizard(");
    // git-status hanya dipanggil bila worktree sudah ada.
    expect(panel).toContain("collection.storage === \"git\" && collection.worktreePath");
  });

  it("collection git baru langsung membuka wizard setup", () => {
    expect(panel).toContain("if (requiresSetupAfterCreate(created.storage)) setSetupFor(created.id)");
  });

  it("pratinjau import collection baru tidak membuat collection sementara", () => {
    expect(importDialog).toContain("previewImportNew");
    expect(importDialog).toContain("applyImportNew");
    expect(importDialog).not.toContain("deleteCollection");
    expect(importDialog).not.toContain("(preview)");
  });

  it("import ke collection baru selalu lokal (git lewat Setup wizard)", () => {
    expect(importDialog).toContain('storage: "local"');
  });

  it("wizard setup tidak menutup diri sebelum hasil setup terbaca", () => {
    const setupDialog = read("components/api/ApiGitSetupDialog.tsx");
    const applyBlock = /const apply = async \(\) => \{([\s\S]*?)\n  \};/.exec(setupDialog)?.[1] ?? "";
    expect(applyBlock).toContain("setStep(4)");
    expect(applyBlock).not.toContain("onDone()");
  });

  it("collection lokal dikonversi lewat migrate (request ikut tersalin)", () => {
    const setupDialog = read("components/api/ApiGitSetupDialog.tsx");
    expect(setupDialog).toContain('if (storage === "local")');
    expect(setupDialog).toContain('apiClientApi.migrate(projectId, collectionId, "git", setupInput())');
    expect(setupDialog).toContain("apiClientApi.setupGit(projectId, collectionId, setupInput())");
  });

  it("environment wajib punya nama valid sebelum disimpan", () => {
    const envDialog = read("components/api/ApiEnvironmentDialog.tsx");
    expect(envDialog).toContain("canSaveEnvironments(");
    expect(envDialog).toContain("validEnvironmentName(");
  });
});

describe("Menu API: scope git (sama vs beda dengan project)", () => {
  const setupDialog = read("components/api/ApiGitSetupDialog.tsx");
  const panel = read("components/api/ApiPanel.tsx");

  it("wizard menawarkan dua scope dan mengirim gitScope ke server", () => {
    // Label + hint untuk kedua scope.
    expect(setupDialog).toContain("api.setup.scope.workspaceHint");
    expect(setupDialog).toContain("api.setup.scope.worktreeHint");
    expect(setupDialog).toContain("api.setup.scope.workspace");
    // Scope ikut dikirim ke endpoint setup/migrate lewat satu helper.
    expect(setupDialog).toContain("const setupInput = (): ApiSetupGitInput => ({");
    expect(setupDialog).toContain("gitScope,");
    // Preflight harus me-refresh saat scope diganti.
    expect(setupDialog).toContain("changeScope");
    expect(setupDialog).toContain("gitScope: scope");
  });

  it("scope workspace memakai folder repo project, bukan path worktree", () => {
    expect(setupDialog).toContain("api.setup.folder");
    expect(setupDialog).toContain("folder: shared ?");
    expect(setupDialog).toContain("api.setup.sharedNoCommit");
  });

  it("commit/push/repair di panel memakai collection (menghormati gitScope)", () => {
    expect(panel).toContain("canCommit(collection, health)");
    expect(panel).toContain("canPush(collection, health)");
    expect(panel).toContain("canRepairWorktree(collection, health)");
    // Label + tooltip "git project" muncul untuk scope workspace.
    expect(panel).toContain("usesProjectGit(collection)");
    expect(panel).toContain("api.panel.gitProject");
    expect(panel).toContain("api.panel.commitViaProject");
  });
});

describe("Menu API: browse folder di wizard setup", () => {
  const setupDialog = read("components/api/ApiGitSetupDialog.tsx");

  it("input worktree dan folder repo project punya tombol browse native", () => {
    expect(setupDialog).toContain("canPickDirectory()");
    expect(setupDialog).toContain("chooseDirectory(");
    expect(setupDialog).toContain('t("api.setup.browse")');
    // Di browser biasa (tanpa binding) tombolnya disabled + dijelaskan.
    expect(setupDialog).toContain('t("api.setup.browseUnsupported")');
    expect(setupDialog).toContain("disabled={!pickable || picking}");
    // Satu tombol untuk path worktree/clone, satu untuk folder di repo project.
    expect((setupDialog.match(/<FolderOpen/g) ?? []).length).toBe(2);
    expect(setupDialog).toContain("pickWorktreePath");
    expect(setupDialog).toContain("pickSharedFolder");
  });

  it("judul dialog menyebut apa yang dipilih + folder awal dikirim", () => {
    expect(setupDialog).toContain('t("api.setup.pickWorktreeTitle")');
    expect(setupDialog).toContain('t("api.setup.pickFolderTitle")');
    expect(setupDialog).toContain('t("api.setup.pickCloneTitle")');
    expect(setupDialog).toContain("worktreePath || preflight?.worktreePath");
    expect(setupDialog).toContain("preflight?.workspace ?? preflight?.worktreePath");
  });

  it("hasil pilihan langsung divalidasi ulang tanpa skeleton", () => {
    expect(setupDialog).toContain("void pickWorktreePath()");
    expect(setupDialog).toContain("void pickSharedFolder()");
    expect(setupDialog).toContain("await runPreflight({ worktreePath: next, silent: true })");
    expect(setupDialog).toContain("await runPreflight({ folder: picked.folder, silent: true })");
    expect(setupDialog).toContain("preflightFresh");
  });

  it("folder induk yang tidak kosong menawarkan <folder>/<slug>", () => {
    expect(setupDialog).toContain("worktreePathFromPick(");
    expect(setupDialog).toContain("api.setup.useSuggestedPath");
    expect(setupDialog).toContain("api.setup.pathNotEmpty");
  });

  it("folder di luar workspace ditolak sebelum dikirim ke server", () => {
    expect(setupDialog).toContain("toWorkspaceRelativePath(");
    expect(setupDialog).toContain("api.setup.folderOutsideWorkspace");
  });
});

describe("Menu API: sumber clone (git clone SSH/HTTPS)", () => {
  const setupDialog = read("components/api/ApiGitSetupDialog.tsx");
  const panel = read("components/api/ApiPanel.tsx");
  const branchesDialog = read("components/api/ApiBranchesDialog.tsx");

  it("wizard punya dropdown sumber existing vs clone", () => {
    expect(setupDialog).toContain('t("api.setup.source")');
    expect(setupDialog).toContain("<Select");
    expect(setupDialog).toContain('value="existing"');
    expect(setupDialog).toContain('value="clone"');
    expect(setupDialog).toContain("changeSource");
    expect(setupDialog).toContain('t("api.setup.source.cloneHint")');
  });

  it("clone menyediakan pilihan protokol SSH/HTTPS dan input URL", () => {
    expect(setupDialog).toContain("ApiCloneProtocol[]");
    expect(setupDialog).toContain('["ssh", \"https\"]');
    expect(setupDialog).toContain("api.setup.cloneProtocol.${protocol}");
    expect(setupDialog).toContain('t("api.setup.cloneUrl")');
    expect(setupDialog).toContain("changeCloneUrl");
    expect(setupDialog).toContain("cloneUrlError(");
    expect(setupDialog).toContain("cloneUrlPlaceholder(");
    // Pesan error kredensial/protokol tersedia di kamus.
    expect(setupDialog).toContain("api.setup.cloneUrlCredentials");
    expect(setupDialog).toContain("api.setup.cloneUrlProtocol");
  });

  it("branch mengikuti hasil clone dan bisa diganti setelah setup", () => {
    expect(setupDialog).toContain('t("api.setup.cloneBranchAuto")');
    expect(setupDialog).toContain('t("api.setup.clonePreviewNote")');
    // Clone tidak meminta branch/base ref/commit awal.
    expect(setupDialog).toContain("branch: shared || clone ? undefined : branch || undefined");
    expect(setupDialog).toContain("initialCommit: shared || clone ? false : initialCommit");
    // Panel: tombol branch membuka dialog branch untuk worktree/clone.
    expect(panel).toContain("canSwitchBranch(collection, health)");
    expect(panel).toContain("setBranchesFor(collection.id)");
    expect(panel).toContain('import("@/components/api/ApiBranchesDialog")');
    expect(panel).toContain('t("api.panel.switchBranch")');
    expect(branchesDialog).toContain("checkoutGitBranch(");
    expect(branchesDialog).toContain('t("api.branch.create")');
  });

  it("panel menandai collection hasil clone", () => {
    expect(panel).toContain("isCloneCollection(collection)");
    expect(panel).toContain('t("api.panel.clone")');
    expect(panel).toContain("collection.remoteUrl");
  });

  it("folder tujuan clone wajib kosong (pesan khusus)", () => {
    expect(setupDialog).toContain("api.setup.cloneTarget");
    expect(setupDialog).toContain("api.setup.cloneTargetNotEmpty");
    expect(setupDialog).toContain('cloneProtocol: clone ? cloneProtocol : undefined');
  });
});
