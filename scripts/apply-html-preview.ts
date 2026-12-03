/**
 * Patch ber-anchor untuk **preview HTML di tab** (PREVIEW-05).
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
 *   - `web/src/App.tsx` — import helper + lazy `HtmlPreviewTab`, opsi `preview`
 *     pada `openFile()`, cabang `case "file"` untuk `.html/.htm`, shortcut
 *     ⌘/Ctrl+Shift+V diperluas, tombol Preview di header `FileTab`, dan prop
 *     `onPreviewFile` untuk Explorer.
 *   - `web/src/components/explorer/FileTreePanel.tsx` — item context menu
 *     "Buka sebagai preview (browser)".
 *
 * Setiap anchor harus cocok **tepat 1x**; kalau tidak, script berhenti tanpa
 * menulis apa pun. Penulisan atomik (`*.tmp` → rename) dan hanya dengan
 * `--write`.
 *
 * Pemakaian:
 *   deno task ui:html-preview            # dry-run + laporan
 *   deno task ui:html-preview --write    # terapkan
 *
 * Setelah `--write`: jalankan `deno task check` dan `cd web && npx tsc --noEmit`.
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
    label: "import helper isPreviewableHtml",
    find: String.raw`import { apiTabKey } from "@/lib/api-tab";`,
    replace: String.raw`import { apiTabKey } from "@/lib/api-tab";
import { isPreviewableHtml } from "@/lib/preview-url";`,
  },
  {
    target: "app",
    label: "lazy HtmlPreviewTab (chunk terpisah)",
    find: String.raw`const ApiRequestTab = lazy(() =>
  import("@/components/api/ApiRequestTab").then((module) => ({
    default: module.ApiRequestTab,
  }))
);`,
    replace: String.raw`const ApiRequestTab = lazy(() =>
  import("@/components/api/ApiRequestTab").then((module) => ({
    default: module.ApiRequestTab,
  }))
);
// PREVIEW-04: preview HTML tetap chunk terpisah (PERF-9).
const HtmlPreviewTab = lazy(() => import("@/components/HtmlPreviewTab"));`,
  },
  {
    target: "app",
    label: "openFile menerima opsi preview",
    find: String.raw`  const openFile = useCallback(
    async (path: string, reload = false, line?: number, keepMenu = false) => {`,
    replace: String.raw`  const openFile = useCallback(
    async (
      path: string,
      reload = false,
      line?: number,
      keepMenu = false,
      preview?: boolean,
    ) => {`,
  },
  {
    target: "app",
    label: "openFile: tab yang sudah ada ikut menerapkan preview",
    find: String.raw`      if (existing && !existing.error && !reload) {
        if (line) patchTab(id, { line });
        setActiveTabId(id);
        return;
      }`,
    replace: String.raw`      if (existing && !existing.error && !reload) {
        if (line) patchTab(id, { line });
        if (preview !== undefined) patchTab(id, { preview });
        setActiveTabId(id);
        return;
      }`,
  },
  {
    target: "app",
    label: "openFile: reload mengikuti preview",
    find: String.raw`      if (existing) {
        patchTab(id, { loading: true, error: undefined, line });
        setActiveTabId(id);
      } else {`,
    replace: String.raw`      if (existing) {
        patchTab(id, {
          loading: true,
          error: undefined,
          line,
          ...(preview === undefined ? {} : { preview }),
        });
        setActiveTabId(id);
      } else {`,
  },
  {
    target: "app",
    label: "openFile: tab baru membawa flag preview",
    find: String.raw`        focusTab({
          id,
          kind: "file",
          title: path,
          ref: path,
          loading: true,
          line,
        }, keepMenu);`,
    replace: String.raw`        focusTab({
          id,
          kind: "file",
          title: path,
          ref: path,
          loading: true,
          line,
          preview: preview ?? false,
        }, keepMenu);`,
  },
  {
    target: "app",
    label: "shortcut ⌘/Ctrl+Shift+V juga untuk HTML",
    find: String.raw`      const path = tab.ref ?? tab.title;
      if (!/\.(md|markdown|mdx)$/i.test(path)) return;`,
    replace: String.raw`      const path = tab.ref ?? tab.title;
      if (!/\.(md|markdown|mdx)$/i.test(path) && !isPreviewableHtml(path)) return;`,
  },
  {
    target: "app",
    label: 'case "file": cabang HtmlPreviewTab',
    find: String.raw`      case "file":
        return (
          <FileTab
            key={tab.id}
            tab={tab}
            projectId={currentId}`,
    replace: String.raw`      case "file":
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
        return (
          <FileTab
            key={tab.id}
            tab={tab}
            projectId={currentId}`,
  },
  {
    target: "app",
    label: "Explorer: prop onPreviewFile",
    find: String.raw`                  onOpenFile={openFile}
                  onWorkspaceChange={() => {`,
    replace: String.raw`                  onOpenFile={openFile}
                  onPreviewFile={(path) => {
                    void openFile(path, true, undefined, false, true);
                  }}
                  onWorkspaceChange={() => {`,
  },
  {
    target: "app",
    label: "FileTab: deteksi file HTML",
    find: String.raw`  const path = tab.ref ?? tab.title;
  const isMarkdown = /\.(md|markdown|mdx)$/i.test(path);
  const onLspStatusRef = useRef(onLspStatus);`,
    replace: String.raw`  const path = tab.ref ?? tab.title;
  const isMarkdown = /\.(md|markdown|mdx)$/i.test(path);
  const isHtmlPreview = isPreviewableHtml(path);
  const onLspStatusRef = useRef(onLspStatus);`,
  },
  {
    target: "app",
    label: "FileTab: tombol Preview/Source di header",
    find: String.raw`        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-xs text-muted-foreground">
            {path}
          </span>`,
    replace: String.raw`        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-xs text-muted-foreground">
            {path}
          </span>
          {isHtmlPreview
            ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-xs"
                onClick={onTogglePreview}
                title="Preview di browser (Cmd/Ctrl+Shift+V)"
              >
                {tab.preview ? <Code2 /> : <Eye />}
                {tab.preview ? "Source" : "Preview"}
              </Button>
            )
            : null}`,
  },
  {
    target: "tree",
    label: "ikon Globe",
    find: String.raw`  FolderPlus,
  Pencil,`,
    replace: String.raw`  FolderPlus,
  Globe,
  Pencil,`,
  },
  {
    target: "tree",
    label: "import helper preview",
    find: String.raw`import { buildExplorerMarks, markForPath } from "@/lib/explorer-marks";`,
    replace: String.raw`import { buildExplorerMarks, markForPath } from "@/lib/explorer-marks";
import { isPreviewableHtml } from "@/lib/preview-url";`,
  },
  {
    target: "tree",
    label: "prop onPreviewFile",
    find: String.raw`  onOpenFile: (path: string) => void;
  onWorkspaceChange?: () => void;`,
    replace: String.raw`  onOpenFile: (path: string) => void;
  /** Buka file HTML langsung sebagai preview browser (PREVIEW-06). */
  onPreviewFile?: (path: string) => void;
  onWorkspaceChange?: () => void;`,
  },
  {
    target: "tree",
    label: "destructure onPreviewFile",
    find: String.raw`  onOpenFile,
  onWorkspaceChange,
}: FileTreePanelProps) {`,
    replace: String.raw`  onOpenFile,
  onPreviewFile,
  onWorkspaceChange,
}: FileTreePanelProps) {`,
  },
  {
    target: "tree",
    label: "item context menu Buka sebagai preview",
    find: String.raw`            {clipboard
              ? t("explorer.tree.pasteWithName", { name: basenameOf(clipboard.path) })
              : t("explorer.tree.paste")}
          </ContextMenuItem>
          <ContextMenuSeparator />`,
    replace: String.raw`            {clipboard
              ? t("explorer.tree.pasteWithName", { name: basenameOf(clipboard.path) })
              : t("explorer.tree.paste")}
          </ContextMenuItem>
          {!isDir && isPreviewableHtml(entry.path) && onPreviewFile
            ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  disabled={menuBusy}
                  onSelect={() => {
                    setFocusPath(entry.path);
                    setFocusType("file");
                    onPreviewFile(entry.path);
                  }}
                >
                  <Globe />
                  {t("preview.openInBrowser")}
                </ContextMenuItem>
              </>
            )
            : null}
          <ContextMenuSeparator />`,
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
    ["const HtmlPreviewTab = lazy(", 1],
    ["<HtmlPreviewTab", 1],
    ["onPreviewFile={(path)", 1],
    ["const isHtmlPreview = isPreviewableHtml(path);", 1],
    ["preview: preview ?? false,", 1],
    ["tab.preview && isPreviewableHtml(tab.ref ?? tab.title)", 1],
  ],
  tree: [
    ["onPreviewFile?: (path: string) => void;", 1],
    ["preview.openInBrowser", 1],
    ["isPreviewableHtml(entry.path)", 1],
  ],
};

const LABELS: Record<Target, string> = {
  app: "web/src/App.tsx",
  tree: "web/src/components/explorer/FileTreePanel.tsx",
};

const TARGETS: Target[] = ["app", "tree"];

const NEXT_STEPS = [
  "lanjutkan:",
  "  1. deno task check   (deno check --desktop main.ts)",
  "  2. deno test -A test/preview-route.test.ts",
  "  3. cd web && npx tsc --noEmit && npx vitest run",
  "  4. deno task build   (lalu cek ukuran chunk utama tetap ≤ 400 KB)",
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

function alreadyApplied(source: string): boolean {
  return source.includes("HtmlPreviewTab") || source.includes("onPreviewFile");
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

  for (const target of TARGETS) {
    const state = alreadyApplied(sources[target]) ? " (sudah diterapkan)" : "";
    console.log(`== ${LABELS[target]} (${kb(sources[target])})${state}`);
  }
  console.log("");

  const steps = STEPS.filter((step) => !alreadyApplied(sources[step.target]));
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
      const label = LABELS[target];
      problems.push(`${label}: ${needle} harus ${expected}x, ada ${count}x`);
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
    const tmp = `${url.pathname}.html-preview.tmp`;
    await Deno.writeTextFile(tmp, next[target]);
    await Deno.rename(tmp, url.pathname);
    console.log(`\n   ditulis: ${LABELS[target]}`);
  }
  console.log(`\n${NEXT_STEPS}`);
}

if (import.meta.main) await main();
