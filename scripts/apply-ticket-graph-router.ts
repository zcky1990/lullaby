/**
 * Patch ber-anchor untuk `src/server/router.ts` — PROD-8 (LOCAL-8703B4).
 *
 * Kenapa script, bukan `write_file` langsung?
 * `read_file` memotong berkas > ±50.000 karakter; `router.ts` ±83 KB sehingga
 * ekornya (sisa `getTicketHandler`, `transitionTicketHandler`, dan tabel
 * dispatch route) tidak pernah terbaca utuh dari chat. Menulis ulang berkas
 * akan menghapus bagian itu. Script ini membaca/menulis berkas secara utuh di
 * runtime dan hanya melakukan penggantian teks ber-anchor — semua anchor harus
 * cocok **tepat 1x**.
 *
 * Yang dilakukan (4 langkah):
 *   1. import `parseDependsOn`, `validateDependencies`, `validateParentLink`
 *      dari `../tickets/graph.ts` (setelah blok import `../db/db.ts`),
 *   2. `localTicketSummary()` membawa `parentId` + `dependsOn`
 *      (`localTicketDetail()` mewarisinya lewat spread `...localTicketSummary`),
 *   3. `createLocalTicketHandler()` memvalidasi `parentId`/`dependsOn` sebelum
 *      `createLocalTicket` (id placeholder `"new-ticket"` hanya untuk deteksi
 *      siklus, karena UUID asli dibuat di dalam `createLocalTicket`),
 *   4. `updateLocalTicketHandler()` memvalidasi `parentId`/`dependsOn` sebelum
 *      `updateLocalTicket` dengan id tiket yang sedang diedit.
 *
 * Kalau ada anchor yang tidak cocok (0 atau >1), atau ditemukan pemakaian
 * `parent_id` / `depends_on` / `sync_status` lain di berkas (artinya ada situs
 * serialisasi/update tiket lokal lain di ekor berkas), script berhenti tanpa
 * menulis dan melaporkan nomor barisnya. Penulisan atomik
 * (`*.ticket-graph.tmp` → rename) dan hanya dengan `--write`.
 *
 * Pemakaian:
 *   deno task prod8:router              # dry-run + laporan
 *   deno task prod8:router --write      # terapkan
 *
 * Setelah `--write`: `deno task check && deno task test`.
 */

const ROUTER_URL = new URL("../src/server/router.ts", import.meta.url);

const GRAPH_IMPORT =
  'import { parseDependsOn, validateDependencies, validateParentLink } from "../tickets/graph.ts";';

interface Step {
  label: string;
  find: string;
  replace: string;
}

const STEPS: Step[] = [
  {
    label: "import helper graf tiket dari ../tickets/graph.ts",
    find: ['  upsertIntegration,', '} from "../db/db.ts";'].join("\n"),
    replace: [
      '  upsertIntegration,',
      '} from "../db/db.ts";',
      GRAPH_IMPORT,
    ].join("\n"),
  },
  {
    label: "localTicketSummary: tambah parentId + dependsOn",
    find: [
      "    localId: row.id,",
      "    syncStatus: row.sync_status,",
      "    syncProvider: row.sync_provider ?? undefined,",
      "    syncError: row.sync_error ?? undefined,",
      "  };",
    ].join("\n"),
    replace: [
      "    localId: row.id,",
      "    syncStatus: row.sync_status,",
      "    syncProvider: row.sync_provider ?? undefined,",
      "    syncError: row.sync_error ?? undefined,",
      "    parentId: row.parent_id ?? null,",
      "    dependsOn: parseDependsOn(row.depends_on),",
      "  };",
    ].join("\n"),
  },
  {
    label: "createLocalTicketHandler: validasi parentId + dependsOn",
    find: [
      "  const parsed = LocalTicketInput.safeParse(await readJson(req));",
      "  if (!parsed.success) {",
      '    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);',
      "  }",
      "  const ticket = await createLocalTicket(projectId, parsed.data);",
    ].join("\n"),
    replace: [
      "  const parsed = LocalTicketInput.safeParse(await readJson(req));",
      "  if (!parsed.success) {",
      '    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);',
      "  }",
      "  if (parsed.data.parentId !== undefined || parsed.data.dependsOn !== undefined) {",
      "    const rows = await listLocalTickets(projectId);",
      "    const nodes = rows.map((row) => ({",
      "      id: row.id,",
      "      key: row.jira_key ?? `LOCAL-${row.id.slice(0, 6).toUpperCase()}`,",
      "      parentId: row.parent_id ?? null,",
      "      dependsOn: parseDependsOn(row.depends_on),",
      "    }));",
      "    // `createLocalTicket` membuat UUID sendiri; validasi hanya butuh id",
      '    // "baru" yang tidak mungkin bertabrakan untuk mendeteksi siklus.',
      '    const newId = "new-ticket";',
      "    if (parsed.data.parentId !== undefined) {",
      "      const check = validateParentLink(nodes, newId, parsed.data.parentId);",
      "      if (!check.ok) return json({ error: check.error }, 400);",
      "    }",
      "    if (parsed.data.dependsOn !== undefined) {",
      "      const check = validateDependencies(nodes, newId, parsed.data.dependsOn);",
      "      if (!check.ok) return json({ error: check.error }, 400);",
      "    }",
      "  }",
      "  const ticket = await createLocalTicket(projectId, parsed.data);",
    ].join("\n"),
  },
  {
    label: "updateLocalTicketHandler: validasi parentId + dependsOn",
    find: [
      "  const parsed = LocalTicketUpdateInput.safeParse(await readJson(req));",
      "  if (!parsed.success) {",
      '    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);',
      "  }",
      "  const updated = await updateLocalTicket(id, parsed.data);",
    ].join("\n"),
    replace: [
      "  const parsed = LocalTicketUpdateInput.safeParse(await readJson(req));",
      "  if (!parsed.success) {",
      '    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);',
      "  }",
      "  if (parsed.data.parentId !== undefined || parsed.data.dependsOn !== undefined) {",
      "    const rows = await listLocalTickets(projectId);",
      "    const nodes = rows.map((row) => ({",
      "      id: row.id,",
      "      key: row.jira_key ?? `LOCAL-${row.id.slice(0, 6).toUpperCase()}`,",
      "      parentId: row.parent_id ?? null,",
      "      dependsOn: parseDependsOn(row.depends_on),",
      "    }));",
      "    if (parsed.data.parentId !== undefined) {",
      "      const check = validateParentLink(nodes, id, parsed.data.parentId);",
      "      if (!check.ok) return json({ error: check.error }, 400);",
      "    }",
      "    if (parsed.data.dependsOn !== undefined) {",
      "      const check = validateDependencies(nodes, id, parsed.data.dependsOn);",
      "      if (!check.ok) return json({ error: check.error }, 400);",
      "    }",
      "  }",
      "  const updated = await updateLocalTicket(id, parsed.data);",
    ].join("\n"),
  },
];

/** Prasyarat: harus sudah ada sebelum patch (kalau hilang, kode sudah berubah). */
const REQUIRED = [
  "  listLocalTickets,",
  "async function createLocalTicketHandler(",
  "async function updateLocalTicketHandler(",
  "function localTicketSummary(",
  "function localTicketDetail(",
];

/**
 * Penanda yang tidak boleh muncul sebelum patch. Kalau muncul, ada situs
 * serialisasi/update tiket lokal lain (mis. di ekor berkas) yang perlu
 * ditangani terpisah.
 */
const FORBIDDEN_BEFORE = ["parent_id", "depends_on", "from \"../tickets/graph.ts\""];

/** Jumlah kemunculan yang diharapkan setelah patch. */
const EXPECTED_AFTER: Array<[string, number]> = [
  [GRAPH_IMPORT, 1],
  ["await createLocalTicket(", 1],
  ["await updateLocalTicket(", 1],
  ["row.parent_id", 3],
  ["row.depends_on", 3],
  ["parseDependsOn(", 3],
  ["validateParentLink(", 2],
  ["validateDependencies(", 2],
];

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

function lineNumbers(source: string, needle: string): number[] {
  const out: number[] = [];
  let from = 0;
  while (from <= source.length) {
    const index = source.indexOf(needle, from);
    if (index < 0) return out;
    out.push(source.slice(0, index).split("\n").length);
    from = index + needle.length;
  }
  return out;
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
  const source = await Deno.readTextFile(ROUTER_URL);
  const mode = write ? "WRITE" : "dry-run (pakai --write untuk menerapkan)";

  console.log(`mode: ${mode}\n`);
  console.log(`== src/server/router.ts (${kb(source)})`);

  if (source.includes(GRAPH_IMPORT) && source.includes("parentId: row.parent_id ?? null,")) {
    console.log("   sudah diterapkan — tidak ada yang perlu diubah.");
    return;
  }

  for (const anchor of REQUIRED) {
    if (!source.includes(anchor)) {
      fail(`prasyarat hilang: ${JSON.stringify(anchor)} tidak ditemukan di router.ts`);
    }
  }
  for (const forbidden of FORBIDDEN_BEFORE) {
    const lines = lineNumbers(source, forbidden);
    if (lines.length > 0) {
      fail(
        `${JSON.stringify(forbidden)} sudah ada di router.ts (baris ${lines.join(", ")}); ` +
          "kemungkinan ada situs tiket lokal lain yang harus ditangani terpisah.",
      );
    }
  }
  for (const call of ["await createLocalTicket(", "await updateLocalTicket("]) {
    const lines = lineNumbers(source, call);
    if (lines.length !== 1) {
      fail(
        `${JSON.stringify(call)} harus muncul tepat 1x, ditemukan ${lines.length}x ` +
          `(baris ${lines.join(", ") || "-"}).`,
      );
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
  for (const [needle, expected] of EXPECTED_AFTER) {
    const actual = occurrences(next, needle);
    if (actual !== expected) {
      problems.push(`${JSON.stringify(needle)}: diharapkan ${expected}x, hasil ${actual}x`);
    }
  }
  for (const anchor of REQUIRED) {
    if (!next.includes(anchor)) problems.push(`anchor hilang setelah patch: ${anchor}`);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`   ! ${problem}`);
    fail("verifikasi gagal, router.ts tidak ditulis");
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

  const tmp = `${ROUTER_URL.pathname}.ticket-graph.tmp`;
  await Deno.writeTextFile(tmp, next);
  await Deno.rename(tmp, ROUTER_URL.pathname);
  console.log("\n   ditulis: src/server/router.ts");
  console.log("\nlanjutkan: deno task check && deno task test");
}

if (import.meta.main) await main();
