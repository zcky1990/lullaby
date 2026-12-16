/**
 * Patch ber-anchor untuk **tab preview + split view kode ⇄ browser**
 * (PREVIEW-09).
 *
 * Kenapa script, bukan edit langsung?
 * `read_file` memotong berkas > ±50.000 karakter dan `write_file` menimpa
 * seluruh isi berkas; ekor `web/src/App.tsx` (±25 KB: sisa `FileTab`,
 * `DocumentTab`, `TicketTab`, `SettingsTab`) tidak pernah terbaca dari chat,
 * jadi menulis ulang berkas akan menghapus komponen tersebut. Script ini
 * membaca/menulis berkas secara utuh di runtime dan hanya melakukan penggantian
 * teks ber-anchor.
 *
 * Berkas yang disentuh:
 *   - `web/src/App.tsx` — import `preview-tab`/`isPreviewablePath`, lazy
 *     `FilePreviewTab`, callback `openPreviewTab` (buka tab preview lalu
 *     pindahkan ke pane kanan lewat `tabWorkspace.split()` = perilaku
 *     `Cmd/Ctrl+\`), cabang `case "preview"`, generalisasi `case "file"`
 *     (gambar/SVG/PDF ikut bisa dipratinjau), shortcut ⌘/Ctrl+Shift+V, dan
 *     `onPreviewFile` Explorer.
 *   - `web/src/components/explorer/FileTreePanel.tsx` — item context menu
 *     "Buka sebagai preview (browser)" berlaku untuk semua jenis preview.
 *
 * Setiap anchor harus cocok **tepat 1x**; kalau tidak, script berhenti tanpa
 * menulis apa pun. Penulisan atomik (`*.tmp` → rename) dan hanya dengan
 * `--write`.
 *
 * Pemakaian:
 *   deno task ui:preview-tab            # dry-run + laporan
 *   deno task ui:preview-tab --write    # terapkan
 *
 * Setelah `--write`: `deno task check`, lalu `cd web && npx tsc --noEmit &&
 * npx vitest run`.
 */

const APP_URL = new URL("../web/src/App.tsx", import.meta.url);
const TREE_URL = new URL("../web/src/components/explorer/FileTreePanel.tsx", import.meta.url);

type Target = "app" | "tree";

interface Step {
  target: Target;
  label: string;
  find: string;
  replace: string;
}

const STEPS: Step[] = [
  {
    target: "app",
    label: "import helper tab preview + isPreviewablePath",
    find: String.raw`import { isPreviewableHtml } from "@/lib/preview-url";`,
    replace: String.raw`import { previewSourcePath, previewTabFor } from "@/lib/preview-tab";
import { isPreviewableHtml, isPreviewablePath } from "@/lib/preview-url";`,
  },
  {
    target: "app",
    label: "lazy FilePreviewTab (chunk terpisah)",
    find: String.raw`// PREVIEW-04: preview HTML tetap chunk terpisah (PERF-9).
const HtmlPreviewTab = lazy(() => import("@/components/HtmlPreviewTab"));`,
    replace: String.raw`// PREVIEW-04: preview HTML tetap chunk terpisah (PERF-9).
const HtmlPreviewTab = lazy(() => import("@/components/HtmlPreviewTab"));
// PREVIEW-09: tab preview generik (gambar/SVG/PDF) juga lazy.
const FilePreviewTab = lazy(() => import("@/components/FilePreviewTab"));`,
  },
  {
    target: "app",
    label: "callback openPreviewTab (tab preview + pane kanan)",
    find: String.raw`  const createWorkflow = useCallback(async () => {
    if (!currentId) return;`,
    replace: String.raw`  /**
   * PREVIEW-09: buka tab preview mandiri untuk sebuah path.
   *
   * Fokus dulu ke tab preview, lalu — bila pane kanan belum terbuka —
   * pindahkan tab aktif ke sana (tabWorkspace.split(), perilaku yang sama
   * dengan shortcut Cmd/Ctrl+backslash). Hasilnya: source di kiri, browser
   * di kanan.
   */
  const openPreviewTab = useCallback(
    (path: string) => {
      if (!currentId) return;
      const tab = previewTabFor(currentId, path);
      if (!tab) return;
      focusTab(tab, true);
      if (!tabWorkspace.splitOpen) tabWorkspace.split();
    },
    [currentId, focusTab, tabWorkspace],
  );

  const createWorkflow = useCallback(async () => {
    if (!currentId) return;`,
  },
  {
    target: "app",
    label: 'cabang case "preview" + case "file" digeneralisasi',
    find: String.raw`      case "file":
        // PREVIEW: .html/.htm bisa tampil sebagai browser, bukan hanya Monaco.
        if (tab.preview && isPreviewableHtml(tab.ref ?? tab.title)) {
          return (
            <Suspense
              fallback={<Skeleton className="h-full w-full rounded-none" />}
            >
              <HtmlPreviewTab
                key={tab.id}
                projectId={currentId}
                path={tab.ref ?? tab.title}
                onToggleSource={() => patchTab(tab.id, { preview: false })}
              />
            </Suspense>
          );
        }
        return (`,
    replace: String.raw`      case "preview": {
        // PREVIEW-09: tab browser mandiri (HTML/gambar/SVG/PDF). Tab ini bisa
        // dipindah ke pane kanan (split view) → kode kiri, browser kanan.
        const path = previewSourcePath(tab);
        return (
          <Suspense
            fallback={<Skeleton className="h-full w-full rounded-none" />}
          >
            <FilePreviewTab
              key={tab.id}
              projectId={currentId}
              path={path}
              onToggleSource={() => {
                void openFile(path, false, undefined, true);
              }}
            />
          </Suspense>
        );
      }
      case "file":
        // PREVIEW: HTML/gambar/SVG/PDF bisa tampil sebagai browser.
        if (tab.preview && isPreviewablePath(tab.ref ?? tab.title)) {
          return (
            <Suspense
              fallback={<Skeleton className="h-full w-full rounded-none" />}
            >
              <FilePreviewTab
                key={tab.id}
                projectId={currentId}
                path={tab.ref ?? tab.title}
                onToggleSource={() => patchTab(tab.id, { preview: false })}
              />
            </Suspense>
          );
        }
        return (`,
  },
  {
    target: "app",
    label: "shortcut ⌘/Ctrl+Shift+V mencakup gambar/SVG/PDF",
    find: String
      .raw`      if (!/\.(md|markdown|mdx)$/i.test(path) && !isPreviewableHtml(path)) return;`,
    replace: String
      .raw`      if (!/\.(md|markdown|mdx)$/i.test(path) && !isPreviewablePath(path)) return;`,
  },
  {
    target: "app",
    label: "FileTab: tombol Preview untuk semua jenis preview",
    find: String.raw`  const isHtmlPreview = isPreviewableHtml(path);`,
    replace: String.raw`  // PREVIEW-09: nama variabel dipertahankan (dipakai JSX), cakupannya luas.
  const isHtmlPreview = isPreviewablePath(path);`,
  },
  {
    target: "app",
    label: "Explorer: preview membuka tab preview",
    find: String.raw`                  onPreviewFile={(path) => {
                    void openFile(path, true, undefined, false, true);
                  }}`,
    replace: String.raw`                  onPreviewFile={(path) => openPreviewTab(path)}`,
  },
  {
    target: "tree",
    label: "import isPreviewablePath",
    find: String.raw`import { isPreviewableHtml } from "@/lib/preview-url";`,
    replace: String.raw`import { isPreviewablePath } from "@/lib/preview-url";`,
  },
  {
    target: "tree",
    label: "dokumentasi prop onPreviewFile",
    find: String.raw`  /** Buka file HTML langsung sebagai preview browser (PREVIEW-06). */`,
    replace: String.raw`  /** Buka file sebagai preview browser di tab preview (PREVIEW-06/09). */`,
  },
  {
    target: "tree",
    label: "context menu preview untuk gambar/SVG/PDF",
    find: String.raw`          {!isDir && isPreviewableHtml(entry.path) && onPreviewFile`,
    replace: String.raw`          {!isDir && isPreviewablePath(entry.path) && onPreviewFile`,
  },
];

/** Bagian berkas yang wajib selamat; kalau hilang, penulisan dibatalkan. */
const SURVIVORS: Record<Target, string[]> = {
  app: [
    "export default function App()",
    "function Empty(",
    "function FileTab(",
    "function DocumentTab(",
    "function TicketTab(",
    "function SettingsTab(",
    "<RightRail",
    "<ChatSidebar",
    "<TabWorkspace",
  ],
  tree: [
    "export function FileTreePanel(",
    "const renderEntryMenu = ",
    "const renderNodes = ",
  ],
};

/** Verifikasi sesudah patch: penanda harus muncul tepat sekali. */
const CHECKS: Record<Target, Array<[string, number]>> = {
  app: [
    ["const FilePreviewTab = lazy(", 1],
    ["const openPreviewTab = useCallback(", 1],
    ['case "preview": {', 1],
    ["tabWorkspace.split()", 1],
    ["tab.preview && isPreviewablePath(tab.ref ?? tab.title)", 1],
    ["&& !isPreviewablePath(path)) return;", 1],
    ["const isHtmlPreview = isPreviewablePath(path);", 1],
    ["previewSourcePath(tab)", 1],
    ["onPreviewFile={(path) => openPreviewTab(path)}", 1],
  ],
  tree: [
    ['import { isPreviewablePath } from "@/lib/preview-url";', 1],
    ["isPreviewablePath(entry.path)", 1],
  ],
};

/** Penanda idempoten: kalau sudah ada, target itu dilewati. */
const APPLIED: Record<Target, string> = {
  app: "const FilePreviewTab = lazy(",
  tree: "isPreviewablePath(entry.path)",
};

const LABELS: Record<Target, string> = {
  app: "web/src/App.tsx",
  tree: "web/src/components/explorer/FileTreePanel.tsx",
};

const TARGETS: Target[] = ["app", "tree"];

const NEXT_STEPS = [
  "lanjutkan:",
  "  1. deno task check   (deno check --desktop main.ts)",
  "  2. cd web && npx tsc --noEmit",
  "  3. cd web && npx vitest run  (tab-shell, preview-url, preview-tab)",
  "  4. deno task build   (pastikan chunk utama tetap ≤ 400 KB)",
  "  5. opsional: buang import `isPreviewableHtml`/`HtmlPreviewTab` di App.tsx",
  "     bila sudah tidak dipakai (tidak wajib; noUnusedLocals mati).",
].join("\n");

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

function kb(text: string): string {
  return `${(new TextEncoder().encode(text).length / 1024).toFixed(1)} KB`;
}

function indent(block: string, prefix: string): string {
  return block
    .split("\n")
    .map((line) => (line.length > 0 ? `${prefix}${line}` : line))
    .join("\n");
}

function fail(message: string): never {
  console.error(`\n! ${message}\n`);
  Deno.exit(1);
}

async function main(): Promise<void> {
  const write = Deno.args.includes("--write");
  const sources: Record<Target, string> = {
    app: await Deno.readTextFile(APP_URL),
    tree: await Deno.readTextFile(TREE_URL),
  };

  console.log(`mode: ${write ? "WRITE" : "dry-run (pakai --write untuk menerapkan)"}\n`);

  const pending: Target[] = TARGETS.filter((target) => !sources[target].includes(APPLIED[target]));
  for (const target of TARGETS) {
    const state = pending.includes(target) ? "" : " (sudah diterapkan)";
    console.log(`== ${LABELS[target]} (${kb(sources[target])})${state}`);
  }
  console.log("");

  const steps = STEPS.filter((step) => pending.includes(step.target));
  if (steps.length === 0) {
    console.log("tidak ada perubahan.");
    return;
  }

  const next: Record<Target, string> = { ...sources };

  for (const step of steps) {
    const count = occurrences(next[step.target], step.find);
    if (count !== 1) {
      const label = LABELS[step.target];
      fail(`${label} · ${step.label}: anchor harus cocok 1x, ditemukan ${count}x`);
    }
    console.log(`   · ${LABELS[step.target]} — ${step.label}`);
    console.log(indent(step.find, "     - "));
    console.log(indent(step.replace, "     + "));
    // `split/join` (bukan `replace`) supaya `$` di teks pengganti tidak ditafsirkan.
    next[step.target] = next[step.target].split(step.find).join(step.replace);
  }

  const problems: string[] = [];
  for (const target of TARGETS) {
    for (const [needle, expected] of CHECKS[target]) {
      const count = occurrences(next[target], needle);
      if (count === expected) continue;
      problems.push(`${LABELS[target]}: ${needle} harus ${expected}x, ada ${count}x`);
    }
    for (const survivor of SURVIVORS[target]) {
      if (next[target].includes(survivor)) continue;
      problems.push(`${LABELS[target]}: penanda hilang setelah patch: ${survivor}`);
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`   ! ${problem}`);
    fail("verifikasi gagal, tidak ada berkas yang ditulis");
  }

  for (const target of TARGETS) {
    console.log(`\n   ${LABELS[target]}: ${kb(sources[target])} -> ${kb(next[target])}`);
  }

  if (!write) {
    console.log("\n   DRY-RUN: tinjau perubahan di atas, lalu jalankan ulang dengan --write.");
    return;
  }

  for (const target of TARGETS) {
    const url = target === "app" ? APP_URL : TREE_URL;
    const tmp = `${url.pathname}.preview-tab.tmp`;
    await Deno.writeTextFile(tmp, next[target]);
    await Deno.rename(tmp, url.pathname);
    console.log(`\n   ditulis: ${LABELS[target]}`);
  }
  console.log(`\n${NEXT_STEPS}`);
}

if (import.meta.main) await main();
