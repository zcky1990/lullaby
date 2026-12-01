/**
 * Patch ber-anchor untuk `web/src/App.tsx` — LOCAL-8A470B.
 *
 * Kenapa script, bukan edit langsung?
 * `read_file` memotong berkas > ±50.000 karakter dan `write_file` menimpa
 * seluruh isi berkas; ekor `App.tsx` (±20 KB: sisa `DocumentTab`, `TicketTab`,
 * `SettingsTab`) tidak pernah terbaca dari chat, jadi menulis ulang berkas akan
 * menghapus komponen tersebut. Script ini membaca/menulis berkas secara utuh di
 * runtime dan hanya melakukan penggantian teks ber-anchor.
 *
 * Yang dilakukan (3 langkah, semuanya harus cocok **tepat 1x**):
 *   1. `import { WindowToolbar } from "@/components/WindowToolbar";`
 *      → `import { RightRail } from "@/components/RightRail";`
 *   2. hapus render `<WindowToolbar … />` di atas shell (posisi top bar lama),
 *   3. sisipkan `<RightRail … />` setelah `<ChatSidebar />`, jadi elemen terakhir
 *      baris `div.flex.min-h-0.flex-1` (flex sibling: ActivityBar · panel · main
 *      · ChatSidebar · RightRail).
 *
 * Kalau ada anchor yang tidak cocok (0 atau >1), script berhenti tanpa menulis.
 * Penulisan atomik (`*.right-rail.tmp` → rename) dan hanya dengan `--write`.
 *
 * Pemakaian:
 *   deno task ui:right-rail            # dry-run + laporan
 *   deno task ui:right-rail --write    # terapkan
 *
 * Setelah `--write`:
 *   1. `web/src/components/WindowToolbar.tsx` (alias) boleh dihapus,
 *   2. blok "TRANSISI LOCAL-8A470B" di `web/src/index.css` boleh dihapus,
 *   3. jalankan `cd web && npx vitest run src/lib/chrome-rail.test.ts`.
 */

const APP_URL = new URL("../web/src/App.tsx", import.meta.url);

interface Step {
  label: string;
  find: string;
  replace: string;
}

/** Baris shell tempat rail menjadi flex sibling (baris ini harus sudah ada). */
const SHELL_ROW = '<div className="flex min-h-0 flex-1">';

const STEPS: Step[] = [
  {
    label: "import RightRail",
    find: 'import { WindowToolbar } from "@/components/WindowToolbar";',
    replace: 'import { RightRail } from "@/components/RightRail";',
  },
  {
    label: "hapus render WindowToolbar di posisi top bar lama",
    find: [
      "      <WindowToolbar",
      "        projectName={detail?.project.name}",
      "        workspace={detail?.project.workspace_path}",
      "        chatOpen={chatOpen}",
      "        onToggleChat={() => setChatOpen((open) => !open)}",
      "      />",
      "",
    ].join("\n"),
    replace: "",
  },
  {
    label: "sisipkan RightRail setelah ChatSidebar",
    find: [
      "        onTicketsChanged={() => currentId && loadTickets(currentId)}",
      "        hidden={!chatOpen}",
      "      />",
    ].join("\n"),
    replace: [
      "        onTicketsChanged={() => currentId && loadTickets(currentId)}",
      "        hidden={!chatOpen}",
      "      />",
      "",
      "      <RightRail",
      "        chatOpen={chatOpen}",
      "        onToggleChat={() => setChatOpen((open) => !open)}",
      "        projectName={detail?.project.name}",
      "        workspace={detail?.project.workspace_path}",
      "      />",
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
  SHELL_ROW,
];

const NEXT_STEPS = [
  "lanjutkan:",
  "  1. hapus web/src/components/WindowToolbar.tsx (alias satu rilis),",
  '  2. hapus blok "TRANSISI LOCAL-8A470B" di web/src/index.css,',
  "  3. jalankan: cd web && npx vitest run src/lib/chrome-rail.test.ts",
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

  if (source.includes("<RightRail") && !source.includes("<WindowToolbar")) {
    console.log("   sudah diterapkan — tidak ada yang perlu diubah.");
    return;
  }

  for (const anchor of ANCHORS) {
    if (!source.includes(anchor)) {
      fail(`prasyarat hilang: ${JSON.stringify(anchor)} tidak ditemukan di App.tsx`);
    }
  }
  if (occurrences(source, SHELL_ROW) !== 1) {
    fail(`anchor baris shell harus tunggal: ${JSON.stringify(SHELL_ROW)}`);
  }

  let next = source;
  for (const step of STEPS) {
    const count = occurrences(next, step.find);
    if (count !== 1) {
      fail(`${step.label}: anchor harus cocok 1x, ditemukan ${count}x`);
    }
    console.log(`\n   · ${step.label}`);
    if (step.find.length > 0) {
      console.log(indent(step.find.replace(/\n$/, ""), "     - "));
    }
    if (step.replace.length > 0) {
      console.log(indent(step.replace, "     + "));
    }
    // `split/join` (bukan `replace`) supaya `$` di teks pengganti tidak ditafsirkan.
    next = next.split(step.find).join(step.replace);
  }

  // Verifikasi akhir: rail tepat satu, alias lama tidak dipakai lagi.
  const problems: string[] = [];
  if (occurrences(next, "<RightRail") !== 1) {
    problems.push("`<RightRail` harus muncul tepat 1x");
  }
  if (occurrences(next, "<WindowToolbar") !== 0) {
    problems.push("render `<WindowToolbar` masih ada");
  }
  if (next.includes('from "@/components/WindowToolbar"')) {
    problems.push('import "@/components/WindowToolbar" masih ada');
  }
  for (const anchor of ANCHORS) {
    if (!next.includes(anchor)) problems.push(`anchor hilang setelah patch: ${anchor}`);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`   ! ${problem}`);
    fail("verifikasi gagal, App.tsx tidak ditulis");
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

  const tmp = `${APP_URL.pathname}.right-rail.tmp`;
  await Deno.writeTextFile(tmp, next);
  await Deno.rename(tmp, APP_URL.pathname);
  console.log("\n   ditulis: web/src/App.tsx");
  console.log(`\n${NEXT_STEPS}`);
}

if (import.meta.main) await main();
