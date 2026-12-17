/**
 * Patch ber-anchor untuk `src/desktop/window.ts` — **BG-11** (LOCAL-9B86D8).
 *
 * Kenapa script, bukan edit langsung?
 * `src/desktop/window.ts` ±61 KB, sedangkan `read_file` agent memotong di
 * ±50.000 karakter dan `write_file` menimpa seluruh isi berkas — ekor berkas
 * (`createSecondaryWindow()`) tidak pernah terbaca utuh dari chat, jadi menulis
 * ulang berkas akan menghapus fungsi tersebut. Script ini membaca/menulis
 * berkas secara utuh di runtime dan hanya melakukan penggantian teks ber-anchor
 * (pola yang sama dengan `scripts/apply-right-rail.ts`).
 *
 * Yang dilakukan (semua anchor harus cocok **tepat 1x**):
 *   1. import helper BG-11 (`tray-workflow-menu.ts`, `tray-workflow-source.ts`,
 *      `tray-workflow-actions.ts`),
 *   2. `trayMenuItems()`: sisipkan submenu **Workflows** (item id `workflow::`)
 *      sebelum `Running sessions`,
 *   3. `createTray()`: pasang popover panel sejak tray dibuat
 *      (`ensureSessionsPanel()`), jadi klik tunggal ikon tray langsung membuka
 *      panel — bukan "Show window" (perilaku BG-9),
 *   4. `refreshTrayMenu()`: coba pasang panel lagi (URL server baru diketahui
 *      setelah `Deno.serve` menulis `instance.json`),
 *   5. `ensureTrayChatRefresh()`: mulai poll snapshot daftar workflow,
 *   6. `handleTrayMenuAction()`: id `workflow::…` → jalankan / dialog params
 *      (`{ allowWindow: true }`),
 *   7. `handleDaemonTrayAction()`: id `workflow::…` → `{ allowWindow: false }`
 *      (daemon tidak punya window; dialog params dibuka thin client).
 *
 * Kalau ada anchor yang tidak cocok (0 atau >1), script berhenti tanpa menulis.
 * Penulisan atomik (`*.bg11.tmp` → rename) dan hanya dengan `--write`.
 *
 * Pemakaian:
 *   deno task bg11:window            # dry-run + laporan
 *   deno task bg11:window --write    # terapkan
 *
 * Setelah `--write`: `deno task verify` (check + lint + fmt + test).
 */

const WINDOW_URL = new URL("../src/desktop/window.ts", import.meta.url);

interface Step {
  label: string;
  find: string;
  replace: string;
}

const STEPS: Step[] = [
  {
    label: "import helper BG-11",
    find: 'import { applyMacTrayIcon, usesNativeMacTrayIcon } from "./tray-icon-mac.ts";',
    replace: [
      "import {",
      "  handleTrayWorkflowAction,",
      "  isTrayWorkflowMenuId,",
      '} from "./tray-workflow-actions.ts";',
      'import { trayWorkflowSubmenu } from "./tray-workflow-menu.ts";',
      "import {",
      "  startTrayWorkflowRefresh,",
      "  trayWorkflowSnapshot,",
      '} from "./tray-workflow-source.ts";',
      'import { applyMacTrayIcon, usesNativeMacTrayIcon } from "./tray-icon-mac.ts";',
    ].join("\n"),
  },
  {
    label: 'trayMenuItems(): submenu "Workflows"',
    find: [
      '    ...(projects.length > 0 ? ["separator", ...projects] : []),',
      '    "separator",',
      "    { item: { label: `Running sessions (${count})`, id: \"sessions\", enabled: count > 0 } },",
    ].join("\n"),
    replace: [
      '    ...(projects.length > 0 ? ["separator", ...projects] : []),',
      '    "separator",',
      "    // BG-11: submenu Workflows — kontrak data sama dengan panel BG-10",
      "    // (`GET /api/tray/workflows`, item id `workflow::<projectId>::<slug>`).",
      "    trayWorkflowSubmenu(trayWorkflowSnapshot()),",
      '    "separator",',
      "    { item: { label: `Running sessions (${count})`, id: \"sessions\", enabled: count > 0 } },",
    ].join("\n"),
  },
  {
    label: "createTray(): pasang popover panel sejak tray dibuat",
    find: [
      '    created.addEventListener?.("dblclick", () => {',
      '      action("sessions");',
      "    });",
      "    tray = created;",
    ].join("\n"),
    replace: [
      '    created.addEventListener?.("dblclick", () => {',
      '      action("sessions");',
      "    });",
      "    tray = created;",
      "    // BG-11: popover panel dipasang sejak tray dibuat supaya klik tunggal ikon",
      '    // tray langsung membuka panel (bukan "Show window" seperti BG-9).',
      "    ensureSessionsPanel();",
    ].join("\n"),
  },
  {
    label: "refreshTrayMenu(): coba pasang panel lagi setelah URL server diketahui",
    find: [
      "function refreshTrayMenu(): void {",
      "  try {",
      "    tray?.setMenu?.(trayMenuItems());",
    ].join("\n"),
    replace: [
      "function refreshTrayMenu(): void {",
      "  // BG-11: `instance.json` baru ditulis setelah `Deno.serve` siap, jadi panel",
      "  // dipasang ulang di sini begitu base URL server diketahui.",
      "  ensureSessionsPanel();",
      "  try {",
      "    tray?.setMenu?.(trayMenuItems());",
    ].join("\n"),
  },
  {
    label: "ensureTrayChatRefresh(): poll snapshot workflow",
    find: [
      "  if (trayChatTimer === undefined) {",
      "    trayChatTimer = setInterval(() => {",
      "      void refreshTrayChatSnapshot();",
      "    }, TRAY_CHAT_REFRESH_MS);",
      "  }",
      "  void refreshTrayChatSnapshot();",
    ].join("\n"),
    replace: [
      "  if (trayChatTimer === undefined) {",
      "    trayChatTimer = setInterval(() => {",
      "      void refreshTrayChatSnapshot();",
      "    }, TRAY_CHAT_REFRESH_MS);",
      "  }",
      '  // BG-11: snapshot daftar workflow untuk submenu "Workflows".',
      "  startTrayWorkflowRefresh(() => refreshTrayChrome());",
      "  void refreshTrayChatSnapshot();",
    ].join("\n"),
  },
  {
    label: "handleTrayMenuAction(): aksi item workflow",
    find: [
      "    default:",
      '      if (id?.startsWith("chat:")) showWindow(win);',
      "      break;",
    ].join("\n"),
    replace: [
      "    default:",
      '      if (id?.startsWith("chat:")) showWindow(win);',
      "      // BG-11: item submenu Workflows (tanpa params → langsung jalan).",
      "      else if (isTrayWorkflowMenuId(id)) {",
      "        void handleTrayWorkflowAction(id, { allowWindow: true });",
      "      }",
      "      break;",
    ].join("\n"),
  },
  {
    label: "handleDaemonTrayAction(): aksi item workflow",
    find: [
      "    default:",
      '      if (id?.startsWith("chat:")) openThinClientWindow();',
      "      break;",
    ].join("\n"),
    replace: [
      "    default:",
      '      if (id?.startsWith("chat:")) openThinClientWindow();',
      "      // BG-11: daemon tidak punya window → dialog params dibuka thin client.",
      "      else if (isTrayWorkflowMenuId(id)) {",
      "        void handleTrayWorkflowAction(id, { allowWindow: false });",
      "      }",
      "      break;",
    ].join("\n"),
  },
];

/** Penanda idempoten: patch ini dianggap sudah diterapkan bila ada. */
const MARKERS = ["trayWorkflowSubmenu(trayWorkflowSnapshot())"];

/** Blok yang wajib selamat; kalau hilang, penulisan dibatalkan. */
const ANCHORS = [
  "export function createMainWindow(",
  "export function createSecondaryWindow(",
  "export function ensureDaemonTray(",
  "function createTray(",
  "function trayMenuItems(): unknown[]",
  "function handleTrayMenuAction(",
  "function handleDaemonTrayAction(",
  "function toggleSessionsPanel(",
];

const NEXT_STEPS = [
  "lanjutkan:",
  "  1. deno task check        # deno check --desktop main.ts",
  "  2. deno task lint && deno task fmt --check",
  "  3. deno task test         # termasuk test/tray-workflow-menu.test.ts",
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
  const source = await Deno.readTextFile(WINDOW_URL);
  const mode = write ? "WRITE" : "dry-run (pakai --write untuk menerapkan)";

  console.log(`mode: ${mode}\n`);
  console.log(`== src/desktop/window.ts (${kb(source)})`);

  if (MARKERS.every((marker) => source.includes(marker))) {
    console.log("   sudah diterapkan — tidak ada yang perlu diubah.");
    return;
  }
  if (MARKERS.some((marker) => source.includes(marker))) {
    fail(`patch setengah jalan: penanda ${MARKERS.join(", ")} hanya sebagian ada`);
  }

  for (const anchor of ANCHORS) {
    if (!source.includes(anchor)) {
      fail(`prasyarat hilang: ${JSON.stringify(anchor)} tidak ditemukan di window.ts`);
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

  const problems: string[] = [];
  for (const marker of MARKERS) {
    if (!next.includes(marker)) problems.push(`penanda hilang setelah patch: ${marker}`);
  }
  if (occurrences(next, "isTrayWorkflowMenuId(id)") !== 2) {
    problems.push("aksi workflow harus terpasang di handler window + daemon");
  }
  if (occurrences(next, "ensureSessionsPanel()") < 3) {
    problems.push("ensureSessionsPanel() harus dipanggil di createTray + refreshTrayMenu");
  }
  for (const anchor of ANCHORS) {
    if (!next.includes(anchor)) problems.push(`anchor hilang setelah patch: ${anchor}`);
  }
  if (!next.includes("BG-11")) problems.push("komentar penanda BG-11 tidak ada");
  if (problems.length > 0) {
    for (const problem of problems) console.error(`   ! ${problem}`);
    fail("verifikasi gagal, window.ts tidak ditulis");
  }

  console.log(`\n   ukuran: ${kb(source)} -> ${kb(next)}`);

  if (next === source) {
    console.log("   tidak ada perubahan.");
    return;
  }
  if (!write) {
    console.log("\n   DRY-RUN: tinjau perubahan di atas, lalu jalankan ulang dengan --write.");
    return;
  }

  const tmp = `${WINDOW_URL.pathname}.bg11.tmp`;
  await Deno.writeTextFile(tmp, next);
  await Deno.rename(tmp, WINDOW_URL.pathname);
  console.log("\n   ditulis: src/desktop/window.ts");
  console.log(`\n${NEXT_STEPS}`);
}

if (import.meta.main) await main();
