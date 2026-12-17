/**
 * Patch ber-anchor untuk `src/desktop/window.ts` — **fix BG-11 "tray tidak
 * muncul"** (LOCAL-9B86D8).
 *
 * Kenapa script, bukan edit langsung? Sama seperti `scripts/apply-bg11-window.ts`:
 * berkasnya ±61 KB sedangkan `read_file` agent memotong di ±50.000 karakter,
 * jadi `write_file` (yang menimpa seluruh berkas) tidak aman. Script ini
 * membaca/menulis utuh di runtime dan hanya mengganti teks ber-anchor.
 *
 * Yang dilakukan (semua anchor harus cocok **tepat 1x**):
 *   1. `createTray()` tidak lagi memanggil `setMenu` mentah-mentah, melainkan
 *      `applyTrayMenu()` (tangga fallback di `src/desktop/tray-menu-safe.ts`):
 *      bentuk menu yang ditolak backend tidak boleh membuat `createTray()`
 *      mengembalikan `null` (ikon tray hilang total).
 *   2. `refreshTrayMenu()` memakai `applyTrayMenu()` yang sama.
 *   3. `ensureSessionsPanel()` tidak lagi dipanggil **di dalam** blok
 *      `try/catch` pembuatan tray; diganti `scheduleSessionsPanel()` (ditunda
 *      satu tick + dibungkus `try/catch`, dan dilewati di mode daemon supaya
 *      daemon headless tidak membuat window — BG-5).
 *
 * Verifikasi sesudah patch menghitung **call site** (`callSites()`), bukan
 * sekadar substring: `ensureSessionsPanel()` juga muncul di baris definisi dan
 * di komentar, sehingga hitungan substring mentah selalu salah dan membuat
 * patch ditolak ("verifikasi gagal, window.ts tidak ditulis") walau semua
 * sisipan cocok.
 *
 * Pemakaian:
 *   deno task bg11:tray            # dry-run + laporan
 *   deno task bg11:tray --write    # terapkan
 */

const WINDOW_URL = new URL("../src/desktop/window.ts", import.meta.url);

interface Step {
  label: string;
  find: string;
  replace: string;
}

const SCHEDULE_HELPER = [
  "let sessionsPanelScheduled = false;",
  "",
  "/**",
  " * BG-11 (fix): pasang panel popover **di luar** jalur kritis pembuatan tray.",
  " *",
  " * Ditunda satu tick + dibungkus `try/catch` supaya kegagalan `attachPanel()`",
  " * (atau error apa pun saat menyiapkan panel) tidak pernah membatalkan tray",
  " * yang baru jadi — sebelumnya `createTray()` memanggil `ensureSessionsPanel()`",
  " * di dalam `try/catch`-nya, sehingga kegagalan panel = `createTray()`",
  " * mengembalikan `null` = ikon tray tidak muncul sama sekali.",
  " *",
  " * Mode daemon dilewati: daemon headless tidak boleh membuat window (BG-5) dan",
  " * window startup implisitnya sengaja disembunyikan supaya tidak diadopsi",
  " * `attachPanel()`. Di sana panel tetap dipasang malas pada klik tray (BG-9).",
  " */",
  "function scheduleSessionsPanel(): void {",
  "  if (daemonMode) return;",
  "  if (sessionsPanelScheduled || sessionsPanel || sessionsPanelUnavailable) return;",
  "  sessionsPanelScheduled = true;",
  "  setTimeout(() => {",
  "    sessionsPanelScheduled = false;",
  "    try {",
  "      ensureSessionsPanel();",
  "    } catch {",
  "      // panel opsional: klik tray tetap memakai menu native",
  "    }",
  "  }, 0);",
  "}",
  "",
  "/**",
  " * Pasang popover panel (BG-9). `null` = tidak didukung: `attachPanel` tidak ada,",
].join("\n");

const STEPS: Step[] = [
  {
    label: "import applyTrayMenu",
    find: 'import { trayWorkflowSubmenu } from "./tray-workflow-menu.ts";',
    replace: [
      'import { trayWorkflowSubmenu } from "./tray-workflow-menu.ts";',
      'import { applyTrayMenu } from "./tray-menu-safe.ts";',
    ].join("\n"),
  },
  {
    label: "createTray(): setMenu lewat tangga fallback",
    find: "    created.setMenu?.(trayMenuItems());",
    replace: [
      "    // BG-11 (fix): bentuk menu yang ditolak backend tidak boleh membatalkan tray.",
      "    applyTrayMenu(created, trayMenuItems());",
    ].join("\n"),
  },
  {
    label: "createTray(): panel dipasang di luar jalur kritis",
    find: [
      "    tray = created;",
      "    // BG-11: popover panel dipasang sejak tray dibuat supaya klik tunggal ikon",
      '    // tray langsung membuka panel (bukan "Show window" seperti BG-9).',
      "    ensureSessionsPanel();",
      "    return created;",
    ].join("\n"),
    replace: [
      "    tray = created;",
      "    // BG-11 (fix): panel dipasang setelah tray + menunya siap, di luar jalur",
      "    // kritis pembuatan tray (lihat `scheduleSessionsPanel()`).",
      "    scheduleSessionsPanel();",
      "    return created;",
    ].join("\n"),
  },
  {
    label: "refreshTrayMenu(): setMenu + panel lewat jalur aman",
    find: [
      "  // BG-11: `instance.json` baru ditulis setelah `Deno.serve` siap, jadi panel",
      "  // dipasang ulang di sini begitu base URL server diketahui.",
      "  ensureSessionsPanel();",
      "  try {",
      "    tray?.setMenu?.(trayMenuItems());",
    ].join("\n"),
    replace: [
      "  // BG-11: `instance.json` baru ditulis setelah `Deno.serve` siap, jadi panel",
      "  // dipasang ulang di sini begitu base URL server diketahui.",
      "  scheduleSessionsPanel();",
      "  try {",
      "    // BG-11 (fix): menu tray tidak pernah gagal total (lihat tray-menu-safe.ts).",
      "    applyTrayMenu(tray, trayMenuItems());",
    ].join("\n"),
  },
  {
    label: "helper scheduleSessionsPanel()",
    find: [
      "/**",
      " * Pasang popover panel (BG-9). `null` = tidak didukung: `attachPanel` tidak ada,",
    ].join("\n"),
    replace: SCHEDULE_HELPER,
  },
];

/** Penanda idempoten: patch ini dianggap sudah diterapkan bila semuanya ada. */
const MARKERS = [
  "function scheduleSessionsPanel(",
  "applyTrayMenu(created, trayMenuItems())",
  "applyTrayMenu(tray, trayMenuItems())",
];

/** Blok yang wajib selamat; kalau hilang, penulisan dibatalkan. */
const ANCHORS = [
  "export function createMainWindow(",
  "export function createSecondaryWindow(",
  "export function ensureDaemonTray(",
  "function createTray(",
  "function trayMenuItems(): unknown[]",
  "function refreshTrayMenu(): void {",
  "function handleTrayMenuAction(",
  "function handleDaemonTrayAction(",
  "function toggleSessionsPanel(",
  "function ensureSessionsPanel(): TrayPanelHandle | null {",
];

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

/**
 * Jumlah **call site** `name()`: baris non-komentar yang memuat `name()`,
 * mengecualikan baris deklarasi (`function name(...)`). Dipakai supaya
 * penyebutan di komentar/JSDoc dan definisi fungsi tidak ikut terhitung.
 */
function callSites(source: string, name: string): number {
  const needle = `${name}()`;
  return source.split("\n").filter((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) {
      return false;
    }
    if (trimmed.startsWith("function ")) return false;
    return trimmed.includes(needle);
  }).length;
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
  console.log(`mode: ${write ? "WRITE" : "dry-run (pakai --write untuk menerapkan)"}\n`);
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
    if (count !== 1) fail(`${step.label}: anchor harus cocok 1x, ditemukan ${count}x`);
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
  if (occurrences(next, "setMenu?.(trayMenuItems())") !== 0) {
    problems.push("masih ada pemanggilan setMenu mentah untuk menu tray");
  }
  const scheduleCalls = callSites(next, "scheduleSessionsPanel");
  if (scheduleCalls !== 2) {
    problems.push(
      `scheduleSessionsPanel() harus dipanggil 2x (createTray + refreshTrayMenu), ditemukan ${scheduleCalls}x`,
    );
  }
  const ensureCalls = callSites(next, "ensureSessionsPanel");
  if (ensureCalls !== 2) {
    // toggleSessionsPanel() (klik tray) + di dalam scheduleSessionsPanel()
    problems.push(
      `ensureSessionsPanel() hanya boleh dipanggil dari scheduleSessionsPanel() + toggleSessionsPanel(), ditemukan ${ensureCalls}x`,
    );
  }
  for (const anchor of ANCHORS) {
    if (!next.includes(anchor)) problems.push(`anchor hilang setelah patch: ${anchor}`);
  }
  if (!next.includes('import { applyTrayMenu } from "./tray-menu-safe.ts";')) {
    problems.push("import applyTrayMenu tidak ada");
  }
  if (occurrences(next, "function scheduleSessionsPanel(") !== 1) {
    problems.push("helper scheduleSessionsPanel() harus ada tepat 1x");
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`   ! ${problem}`);
    fail("verifikasi gagal, window.ts tidak ditulis");
  }

  console.log(`\n   ukuran: ${kb(source)} -> ${kb(next)}`);
  console.log(
    `   call site: scheduleSessionsPanel ${scheduleCalls}x, ensureSessionsPanel ${ensureCalls}x`,
  );
  if (next === source) {
    console.log("   tidak ada perubahan.");
    return;
  }
  if (!write) {
    console.log("\n   DRY-RUN: tinjau perubahan di atas, lalu jalankan ulang dengan --write.");
    return;
  }

  const tmp = `${WINDOW_URL.pathname}.bg11tray.tmp`;
  await Deno.writeTextFile(tmp, next);
  await Deno.rename(tmp, WINDOW_URL.pathname);
  console.log("\n   ditulis: src/desktop/window.ts");
  console.log("\nlanjutkan:\n  deno task check\n  deno task lint\n  deno task test");
}

if (import.meta.main) await main();
