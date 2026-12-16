/**
 * PROD-6 (LOCAL-4D2FF6): lengkapi deskripsi tool chat tiket supaya menyebut
 * **Linear**.
 *
 * Enum `provider`/`source` sudah menerima `linear`, tetapi deskripsi
 * `list_tickets`/`get_ticket` masih menulis "Jira/ClickUp". Deskripsi inilah
 * yang dibaca model saat memilih `source`/`provider`, jadi menyebut Linear
 * membuat provider ketiga ikut terpakai.
 *
 * Jalankan: `deno run -A scripts/apply-linear-tool-descriptions.ts`
 *
 * Idempotent dan bedah — tidak menulis ulang seluruh `src/server/chat/tools.ts`.
 */

const PATH = "src/server/chat/tools.ts";

const REPLACEMENTS: Array<{ from: string; to: string }> = [
  // CHAT_TOOL_CATALOG → list_tickets
  {
    from: '"List local backlog tickets merged with Jira and/or ClickUp issues when configured."',
    to: '"List local backlog tickets merged with Jira, ClickUp, or Linear issues when configured."',
  },
  // CHAT_TOOL_CATALOG → get_ticket
  {
    from: '"Get a local ticket by id or a Jira/ClickUp issue by key (optional source)."',
    to: '"Get a local ticket by id or a Jira/ClickUp/Linear issue by key (optional source)."',
  },
  // TICKET_READ_TOOLS → list_tickets
  {
    from: '"List local backlog tickets merged with Jira issues when configured."',
    to: '"List local backlog tickets merged with Jira, ClickUp, or Linear issues when configured."',
  },
  // TICKET_READ_TOOLS → get_ticket (deskripsi + parameter key)
  {
    from: '"Get a local ticket by UUID/LOCAL- prefix or a Jira/ClickUp issue by key."',
    to: '"Get a local ticket by UUID/LOCAL- prefix or a Jira/ClickUp/Linear issue by key."',
  },
  {
    from: 'key: { type: "string", description: "Jira issue key or ClickUp task id." },',
    to: 'key: { type: "string", description: "Jira key, ClickUp task id, or Linear id." },',
  },
  // create_ticket: deskripsi + pesan hasil
  {
    from: '"Jira/ClickUp; use sync_ticket later or let the user sync manually."',
    to: '"Jira/ClickUp/Linear; use sync_ticket later or let the user sync manually."',
  },
  {
    from: '"It is stored locally and NOT synced to Jira/ClickUp yet."',
    to: '"It is stored locally and NOT synced to Jira/ClickUp/Linear yet."',
  },
];

const text = await Deno.readTextFile(PATH);
let next = text;
let changed = 0;
const missing: string[] = [];

for (const { from, to } of REPLACEMENTS) {
  if (next.includes(from)) {
    next = next.replace(from, to);
    changed += 1;
    continue;
  }
  if (!next.includes(to)) missing.push(to);
}

if (missing.length > 0) {
  console.error(`[linear-tools] ${missing.length} string tidak ditemukan di ${PATH}:`);
  for (const item of missing) console.error(`  - ${item}`);
  Deno.exit(1);
}

if (next === text) {
  console.log("[linear-tools] Sudah sesuai, tidak ada perubahan.");
} else {
  await Deno.writeTextFile(PATH, next);
  console.log(`[linear-tools] ${changed} deskripsi tool diperbarui di ${PATH}.`);
}
