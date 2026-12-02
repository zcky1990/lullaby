/**
 * Patch ber-anchor untuk `web/src/App.tsx` — **split view ala VS Code**
 * (dua editor group, masing-masing dengan strip tab sendiri).
 *
 * Kenapa script, bukan edit langsung?
 * `read_file` memotong berkas > ±50.000 karakter dan `write_file` menimpa
 * seluruh isi berkas; ekor `App.tsx` (±20 KB: sisa `DocumentTab`, `TicketTab`,
 * `SettingsTab`) tidak pernah terbaca dari chat, jadi menulis ulang berkas akan
 * menghapus komponen tersebut. Script ini membaca/menulis berkas secara utuh di
 * runtime dan hanya melakukan penggantian teks ber-anchor.
 *
 * Yang dilakukan (3 langkah, semuanya harus cocok **tepat 1x**):
 *   1. import `TabWorkspace` (setelah `RightRail`),
 *   2. `useEditorTabs` mengembalikan `tabWorkspace` (satu objek: grup, strip,
 *      aksi split) — menu tab lain tidak perlu di-destructure satu per satu,
 *   3. strip lama `<TabsBar … />` + blok area konten `cn(...)` diganti
 *      `<TabWorkspace … />`.
 *
 * Kalau ada anchor yang tidak cocok (0 atau >1), script berhenti tanpa menulis.
 * Penulisan atomik (`*.tab-split.tmp` → rename) dan hanya dengan `--write`.
 *
 * Pemakaian:
 *   deno task ui:tab-split            # dry-run + laporan
 *   deno task ui:tab-split --write    # terapkan
 *
 * Setelah `--write`: jalankan `cd web && npx tsc --noEmit && npx vitest run`.
 */

const APP_URL = new URL("../web/src/App.tsx", import.meta.url);

interface Step {
  label: string;
  find: string;
  replace: string;
}

const STEPS: Step[] = [
  {
    label: "import TabWorkspace",
    find: 'import { RightRail } from "@/components/RightRail";',
    replace: [
      'import { RightRail } from "@/components/RightRail";',
      'import { TabWorkspace } from "@/components/TabWorkspace";',
    ].join("\n"),
  },
  {
    label: "destructure tabWorkspace dari useEditorTabs",
    find: [
      "  const {",
      "    tabs,",
      "    setTabs,",
      "    tabsRef,",
      "    activeTabId,",
      "    setActiveTabId,",
      "    focusTab,",
      "    patchTab,",
      "    closeTab,",
      "    openSingleton,",
      "  } = useEditorTabs(setMenu, currentId);",
    ].join("\n"),
    replace: [
      "  const {",
      "    tabs,",
      "    setTabs,",
      "    tabsRef,",
      "    activeTabId,",
      "    setActiveTabId,",
      "    focusTab,",
      "    patchTab,",
      "    closeTab,",
      "    openSingleton,",
      "    // Split view ala VS Code: grup editor + strip per pane + aksi split.",
      "    tabWorkspace,",
      "  } = useEditorTabs(setMenu, currentId);",
    ].join("\n"),
  },
  {
    label: "strip lama + area konten diganti TabWorkspace",
    find: [
      "        <TabsBar tabs={tabs} activeId={activeTabId} onSelect={selectTab} onClose={closeTab} />",
      "",
      "        <div",
      "          className={cn(",
      '            "min-h-0 flex-1",',
      '            activeTab?.kind === "file" ||',
      '              activeTab?.kind === "review" ||',
      '              activeTab?.kind === "git" ||',
      '              activeTab?.kind === "workflow" ||',
      '              activeTab?.kind === "workflow-docs" ||',
      '              activeTab?.kind === "cron" ||',
      '              activeTab?.kind === "cron-docs" ||',
      '              activeTab?.kind === "document" ||',
      '              activeTab?.kind === "ticket" ||',
      '              activeTab?.kind === "settings" ||',
      '              activeTab?.kind === "global"',
      '              ? "overflow-hidden"',
      '              : "overflow-y-auto p-6",',
      "          )}",
      "        >",
      '          {activeTab ? renderTab(activeTab) : <Empty text="Buka menu dari activity bar di kiri." />}',
      "        </div>",
    ].join("\n"),
    replace: [
      "        <TabWorkspace",
      "          workspace={tabWorkspace}",
      "          renderTab={renderTab}",
      '          fallback={<Empty text="Buka menu dari activity bar di kiri." />}',
      "        />",
    ].join("\n"),
  },
];

/** Blok yang wajib selamat; kalau hilang, penulisan dibatalkan. */
const ANCHORS = [
  "export default function App()",
  "function Empty(",
  "function FileTab(",
  "function DocumentTab(",
  "function TicketTab(",
  "function SettingsTab(",
  '<div className="flex h-full flex-col">',
  '<div className="flex min-h-0 flex-1">',
  "<RightRail",
  "<ChatSidebar",
];

const NEXT_STEPS = [
  "lanjutkan:",
  "  1. cd web && npx tsc --noEmit",
  "  2. cd web && npx vitest run",
  "  3. deno task build:web  (pastikan chunk utama tetap ≤ 400 KB)",
  "  4. hapus import `TabsBar`/`cn` di App.tsx bila tak terpakai (opsional)",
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
    .filter((line) => line.length > 0)
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function fail(message: string): never {
  console.error(`\n! ${message}\n`);
  Deno.exit(1);
}

async function main(): Promise<void> {
  const write = Deno.args.includes("--write");
  const source = await Deno.readTextFile(APP_URL);
  const mode = write ? "WRITE" : "dry-run (pakai --write untuk menerapkan)";

  console.log(`mode: ${mode}\n`);
  console.log(`== web/src/App.tsx (${kb(source)})`);

  if (source.includes("<TabWorkspace") && source.includes("workspace={tabWorkspace}")) {
    console.log("   sudah diterapkan — tidak ada yang perlu diubah.");
    return;
  }

  for (const anchor of ANCHORS) {
    if (!source.includes(anchor)) {
      fail(`prasyarat hilang: ${JSON.stringify(anchor)} tidak ditemukan di App.tsx`);
    }
  }

  let next = source;
  for (const step of STEPS) {
    const count = occurrences(next, step.find);
    if (count !== 1) {
      fail(`${step.label}: anchor harus cocok 1x, ditemukan ${count}x`);
    }
    console.log(`\n   · ${step.label}`);
    console.log(indent(step.find, "     - "));
    console.log(indent(step.replace, "     + "));
    // `split/join` (bukan `replace`) supaya `$` di teks pengganti tidak ditafsirkan.
    next = next.split(step.find).join(step.replace);
  }

  // Verifikasi akhir: split view hanya sekali, strip lama sudah hilang.
  const problems: string[] = [];
  if (occurrences(next, "<TabWorkspace") !== 1) {
    problems.push("`<TabWorkspace` harus muncul tepat 1x");
  }
  if (occurrences(next, "workspace={tabWorkspace}") !== 1) {
    problems.push("prop `workspace={tabWorkspace}` harus muncul tepat 1x");
  }
  if (occurrences(next, "    tabWorkspace,") !== 1) {
    problems.push("destructure `tabWorkspace` harus muncul tepat 1x");
  }
  if (occurrences(next, "<TabsBar") !== 0) {
    problems.push("strip lama `<TabsBar` harus sudah tidak ada");
  }
  for (const anchor of ANCHORS) {
    if (!next.includes(anchor)) problems.push(`anchor hilang setelah patch: ${anchor}`);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`   ! ${problem}`);
    fail("verifikasi gagal, App.tsx tidak ditulis");
  }

  console.log(`\n   ukuran: ${kb(source)} -> ${kb(next)}`);
  if (occurrences(next, "cn(") === 0) {
    console.log("   catatan: `cn(` tidak dipakai lagi di App.tsx — import `@/lib/utils`");
    console.log("   boleh dihapus manual (tidak wajib; tidak ada noUnusedLocals).");
  }
  if (occurrences(next, "<TabsBar") === 0) {
    console.log("   catatan: import `TabsBar` di App.tsx tidak terpakai lagi");
    console.log("   (opsional dibersihkan; tidak ada noUnusedLocals).");
  }

  if (next === source) {
    console.log("   tidak ada perubahan.");
    return;
  }
  if (!write) {
    console.log("\n   DRY-RUN: tinjau perubahan di atas, lalu jalankan ulang dengan --write.");
    return;
  }

  const tmp = `${APP_URL.pathname}.tab-split.tmp`;
  await Deno.writeTextFile(tmp, next);
  await Deno.rename(tmp, APP_URL.pathname);
  console.log("\n   ditulis: web/src/App.tsx");
  console.log(`\n${NEXT_STEPS}`);
}

if (import.meta.main) await main();
