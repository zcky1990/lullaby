/**
 * Patch ber-anchor untuk integrasi shell Menu API — LOCAL-3730A9.
 *
 * Kenapa script, bukan edit langsung?
 * `web/src/App.tsx` ±73,8 KB (di atas batas baca tool ±50.000 karakter), jadi
 * tidak bisa ditulis ulang utuh tanpa menghapus ekornya. Script ini membaca dan
 * menulis berkas **utuh** di runtime dan hanya mengganti teks ber-anchor.
 *
 * Aturan:
 * - setiap anchor harus cocok **tepat 1x**; 0 atau >1 → abort tanpa menulis,
 * - `--write` untuk menerapkan; default dry-run,
 * - tulis ke `.tmp` lalu rename (atomik),
 * - anchor penting diverifikasi ulang setelah patch.
 *
 * Cakupan: menu + tab + singleton API di `App.tsx`, plus kabel backend
 * (`schema.ts`, `bootstrap.ts`, `backup.ts`, `router.ts`, `main.ts`,
 * `workspace.ts`, `useEditorTabs.ts`).
 *
 * Pemakaian:
 *   deno task api:patch            # dry-run + laporan
 *   deno task api:patch --write    # terapkan
 */
const ROOT = new URL("../", import.meta.url);

interface Step {
  file: string;
  label: string;
  find: string;
  replace: string;
}

const APP = "web/src/App.tsx";
const SCHEMA = "src/config/schema.ts";
const BOOTSTRAP = "src/core/bootstrap.ts";
const BACKUP = "src/server/backup.ts";
const ROUTER = "src/server/router.ts";
const MAIN = "main.ts";
const WORKSPACE = "src/fs/workspace.ts";
const TABS = "web/src/hooks/useEditorTabs.ts";

const STEPS: Step[] = [
  // ---------------------------------------------------------------- schema.ts
  {
    file: SCHEMA,
    label: "re-export skema Menu API",
    find: 'import { z } from "zod";\n',
    replace: 'import { z } from "zod";\n\nexport * from "./schema-api.ts";\n',
  },

  // ------------------------------------------------------------- bootstrap.ts
  {
    file: BOOTSTRAP,
    label: "import installer tabel Menu API",
    find: 'import { ensureChatSessionTombstones } from "../db/chat-tombstones.ts";\n',
    replace: 'import { ensureChatSessionTombstones } from "../db/chat-tombstones.ts";\n' +
      'import { ensureApiClientTables } from "../db/api-client.ts";\n',
  },
  {
    file: BOOTSTRAP,
    label: "pasang tabel Menu API saat bootstrap",
    find: "  try {\n" +
      "    // Trigger tombstone: sesi chat Cursor yang dihapus user tidak di-import ulang\n",
    replace: "  try {\n" +
      "    // Tabel Menu API (api_collections/api_requests/api_environments) — LOCAL-9223A1.\n" +
      "    await ensureApiClientTables();\n" +
      "  } catch (error) {\n" +
      '    log.warn("api client tables skipped", { error: String(error) });\n' +
      "  }\n" +
      "  try {\n" +
      "    // Trigger tombstone: sesi chat Cursor yang dihapus user tidak di-import ulang\n",
  },

  // ---------------------------------------------------------------- backup.ts
  {
    file: BACKUP,
    label: "tabel Menu API masuk bundle backup",
    find: '  { name: "workflow_schedules", keys: ["project_id", "workflow_slug"] },\n];',
    replace: '  { name: "workflow_schedules", keys: ["project_id", "workflow_slug"] },\n' +
      '  { name: "api_collections", keys: ["id"] },\n' +
      '  { name: "api_requests", keys: ["id"] },\n' +
      '  { name: "api_environments", keys: ["id"] },\n];',
  },
  {
    file: BACKUP,
    label: "urutan wipe global",
    find: '  "local_documents",\n  "local_tickets",\n',
    replace: '  "local_documents",\n  "local_tickets",\n' +
      '  "api_requests",\n  "api_environments",\n  "api_collections",\n',
  },
  {
    file: BACKUP,
    label: "wipe tabel Menu API per project",
    find: '  "DELETE FROM local_tickets WHERE project_id = ?",\n',
    replace: '  "DELETE FROM local_tickets WHERE project_id = ?",\n' +
      '  "DELETE FROM api_requests WHERE collection_id IN " +\n' +
      '  "(SELECT id FROM api_collections WHERE project_id = ?)",\n' +
      '  "DELETE FROM api_environments WHERE collection_id IN " +\n' +
      '  "(SELECT id FROM api_collections WHERE project_id = ?)",\n' +
      '  "DELETE FROM api_collections WHERE project_id = ?",\n',
  },

  // ---------------------------------------------------------------- router.ts
  {
    file: ROUTER,
    label: "import matcher Menu API",
    find: 'import { handleTerminal, readTerminalShellSetting } from "./terminal.ts";\n',
    replace: 'import { handleTerminal, readTerminalShellSetting } from "./terminal.ts";\n' +
      'import { matchApiClientRoute } from "./routes/api-client.ts";\n',
  },
  {
    file: ROUTER,
    label: "registrasi route Menu API sebelum not_found",
    find: '    if (pathname.startsWith("/api/")) {\n' +
      '      return json({ error: "not_found", path: pathname }, 404);\n' +
      "    }\n",
    replace: "    // Menu API (LOCAL-5EC259): satu matcher, tetap di belakang gate auth /api/*.\n" +
      "    const apiClientResponse = await matchApiClientRoute(pathname, req, url);\n" +
      "    if (apiClientResponse) return apiClientResponse;\n\n" +
      '    if (pathname.startsWith("/api/")) {\n' +
      '      return json({ error: "not_found", path: pathname }, 404);\n' +
      "    }\n",
  },

  // ------------------------------------------------------------------- main.ts
  {
    file: MAIN,
    label: "import setAppAddress",
    find: 'import { bootstrap, bootstrapBackground } from "./src/core/bootstrap.ts";\n',
    replace: 'import { bootstrap, bootstrapBackground } from "./src/core/bootstrap.ts";\n' +
      'import { setAppAddress } from "./src/server/api-client/send.ts";\n',
  },
  {
    file: MAIN,
    label: "tangkap server handle (untuk guard SSRF)",
    find: "Deno.serve(\n  opts,\n",
    replace: "const server = Deno.serve(\n  opts,\n",
  },
  {
    file: MAIN,
    label: "daftarkan alamat aplikasi ke guard SSRF",
    find: "      await handleCoreRequest(req);\n  },\n);\n",
    replace: "      await handleCoreRequest(req);\n  },\n);\n\n" +
      "// Guard SSRF (LOCAL-7AD9D7): API aplikasi sendiri selalu diblok sebagai target.\n" +
      'if (server.addr.transport === "tcp") {\n' +
      "  setAppAddress({ hostname: server.addr.hostname, port: server.addr.port });\n" +
      "}\nbootstrapBackground();\n",
  },

  // -------------------------------------------------------------- workspace.ts
  {
    file: WORKSPACE,
    label: "workspace memakai helper FS ber-root",
    find: 'import { dirname, resolve, sep } from "node:path";\n',
    replace: 'import { dirname, sep } from "node:path";\n' +
      'import { resolveWithinRoot } from "./paths-root.ts";\n',
  },
  {
    file: WORKSPACE,
    label: "resolveWithin jadi delegator resolveWithinRoot",
    find: "  const rootAbs = resolve(root);\n" +
      "  let realRoot: string;\n" +
      "  try {\n" +
      "    realRoot = Deno.realPathSync(rootAbs);\n" +
      "  } catch {\n" +
      "    return null;\n" +
      "  }\n\n" +
      '  const target = resolve(rootAbs, rel && rel.length > 0 ? rel : ".");\n' +
      "  if (target !== rootAbs && !target.startsWith(rootAbs + sep)) return null;\n\n" +
      "  let probe = target;\n" +
      "  while (true) {\n" +
      "    try {\n" +
      "      const realProbe = Deno.realPathSync(probe);\n" +
      "      if (realProbe === realRoot || realProbe.startsWith(realRoot + sep)) return target;\n" +
      "      return null;\n" +
      "    } catch {\n" +
      "      const parent = dirname(probe);\n" +
      "      if (parent === probe) return null;\n" +
      "      probe = parent;\n" +
      "    }\n" +
      "  }\n" +
      "}\n",
    replace: "  // Perilaku lama dipertahankan; implementasi generik ada di `paths-root.ts`\n" +
      "  // supaya worktree Menu API (root di luar workspace) bisa memakainya juga.\n" +
      "  return resolveWithinRoot(root, rel);\n" +
      "}\n",
  },

  // ------------------------------------------------------------ useEditorTabs
  {
    file: TABS,
    label: "PANEL_FOR_KIND.api",
    find: '  "cron-docs": "cron",\n};',
    replace: '  "cron-docs": "cron",\n  api: "api",\n};',
  },

  // ------------------------------------------------------------------ App.tsx
  {
    file: APP,
    label: "import apiTabKey",
    find: 'import { useEventSubscription } from "@/lib/events-provider";\n',
    replace: 'import { useEventSubscription } from "@/lib/events-provider";\n' +
      'import { apiTabKey } from "@/lib/api-tab";\n',
  },
  {
    file: APP,
    label: "lazy import ApiPanel + ApiRequestTab",
    find: "const WorkflowTabComponent = lazy(() =>\n" +
      '  import("@/components/WorkflowTab").then((module) => ({\n' +
      "    default: module.WorkflowTab,\n" +
      "  }))\n" +
      ");\n",
    replace: "const WorkflowTabComponent = lazy(() =>\n" +
      '  import("@/components/WorkflowTab").then((module) => ({\n' +
      "    default: module.WorkflowTab,\n" +
      "  }))\n" +
      ");\n" +
      "// Menu API (LOCAL-3730A9): panel & tab request tetap chunk terpisah.\n" +
      "const ApiPanel = lazy(() =>\n" +
      '  import("@/components/ApiPanel").then((module) => ({ default: module.ApiPanel }))\n' +
      ");\n" +
      "const ApiRequestTab = lazy(() =>\n" +
      '  import("@/components/api/ApiRequestTab").then((module) => ({\n' +
      "    default: module.ApiRequestTab,\n" +
      "  }))\n" +
      ");\n",
  },
  {
    file: APP,
    label: "callback openApiRequest",
    find: "  const openCronDocs = useCallback(() => {\n" +
      "    if (!currentId) return;\n" +
      "    focusTab({\n" +
      "      id: `cron-docs:${currentId}`,\n" +
      '      kind: "cron-docs",\n' +
      '      title: "Cron Docs",\n' +
      "    });\n" +
      "  }, [currentId, focusTab]);\n",
    replace: "  const openCronDocs = useCallback(() => {\n" +
      "    if (!currentId) return;\n" +
      "    focusTab({\n" +
      "      id: `cron-docs:${currentId}`,\n" +
      '      kind: "cron-docs",\n' +
      '      title: "Cron Docs",\n' +
      "    });\n" +
      "  }, [currentId, focusTab]);\n\n" +
      "  // Menu API: buka tab request (key stabil lewat apiTabKey).\n" +
      "  const openApiRequest = useCallback(\n" +
      "    (collectionId: string, slug: string, title?: string) => {\n" +
      "      if (!currentId) return;\n" +
      "      focusTab({\n" +
      "        id: apiTabKey(currentId, collectionId, slug),\n" +
      '        kind: "api",\n' +
      "        title: title ?? slug,\n" +
      "        ref: slug,\n" +
      "        apiCollectionId: collectionId,\n" +
      "        apiSlug: slug,\n" +
      "      });\n" +
      "    },\n" +
      "    [currentId, focusTab],\n" +
      "  );\n",
  },
  {
    file: APP,
    label: "Menu API di onMenuChange",
    find: '} else if (next === "git") openSingleton("git", "Git");\n',
    replace: '} else if (next === "git") openSingleton("git", "Git");\n' +
      '    else if (next === "api") openSingleton("api", "API");\n',
  },
  {
    file: APP,
    label: "panel API ikut daftar aside",
    find: '            menu === "workflow" ||\n            menu === "cron" ||\n',
    replace:
      '            menu === "workflow" ||\n            menu === "api" ||\n            menu === "cron" ||\n',
  },
  {
    file: APP,
    label: "render ApiPanel di aside",
    find: '              {menu === "workflow" && (\n                <WorkflowPanel\n',
    replace: '              {menu === "api" && (\n' +
      "                <ApiPanel\n" +
      "                  projectId={currentId}\n" +
      "                  onOpenRequest={openApiRequest}\n" +
      "                />\n" +
      "              )}\n" +
      '              {menu === "workflow" && (\n                <WorkflowPanel\n',
  },
  {
    file: APP,
    label: 'case "api" di renderTab',
    find: '      case "git":\n        return (\n          <GitTab\n',
    replace: '      case "api":\n' +
      "        return (\n" +
      "          <Suspense\n" +
      '            fallback={<Skeleton className="h-full w-full rounded-none" />}\n' +
      "          >\n" +
      "            <ApiRequestTab\n" +
      "              projectId={currentId}\n" +
      "              collectionId={tab.apiCollectionId ?? null}\n" +
      "              slug={tab.apiSlug ?? tab.ref ?? null}\n" +
      "            />\n" +
      "          </Suspense>\n" +
      "        );\n" +
      '      case "git":\n        return (\n          <GitTab\n',
  },
];

/** Anchor yang wajib selamat (kalau hilang, penulisan dibatalkan). */
const MUST_SURVIVE = [
  "export default function App()",
  "function FileTab(",
  "function DocumentTab(",
  "function TicketTab(",
  "function SettingsTab(",
  '<div className="flex h-full flex-col">',
];

const VERIFY = [
  { file: APP, text: "<ApiPanel\n" },
  { file: APP, text: 'case "api":' },
  { file: APP, text: "apiTabKey(currentId, collectionId, slug)" },
  { file: ROUTER, text: "matchApiClientRoute(pathname, req, url)" },
  { file: BOOTSTRAP, text: "ensureApiClientTables()" },
  { file: BACKUP, text: '{ name: "api_collections", keys: ["id"] }' },
];

function occurrences(source: string, needle: string): number {
  return needle.length === 0 ? 0 : source.split(needle).length - 1;
}

async function read(rel: string): Promise<string> {
  return await Deno.readTextFile(new URL(rel, ROOT));
}

function fail(message: string): never {
  console.error(`\n! ${message}\n`);
  Deno.exit(1);
}

async function main(): Promise<void> {
  const write = Deno.args.includes("--write");
  const originals = new Map<string, string>();
  const files = [...new Set(STEPS.map((step) => step.file))];
  for (const file of files) originals.set(file, await read(file));
  const next = new Map(originals);

  console.log(`mode: ${write ? "WRITE" : "dry-run (pakai --write untuk menerapkan)"}\n`);

  for (const step of STEPS) {
    const source = next.get(step.file)!;
    // Idempotensi: hasil patch sudah ada → jangan sisipkan dua kali.
    if (step.replace.length > 0 && source.includes(step.replace)) {
      console.log(`   · ${step.file} — ${step.label}: sudah diterapkan, dilewati`);
      continue;
    }
    const count = occurrences(source, step.find);
    if (count === 0) {
      fail(`${step.file} — ${step.label}: anchor tidak ditemukan (0x)`);
    }
    if (count > 1) {
      fail(`${step.file} — ${step.label}: anchor harus cocok 1x, ditemukan ${count}x`);
    }
    next.set(step.file, source.split(step.find).join(step.replace));
    console.log(`   · ${step.file} — ${step.label} ✓`);
  }

  const app = next.get(APP)!;
  for (const anchor of MUST_SURVIVE) {
    if (!app.includes(anchor)) fail(`verifikasi gagal: anchor hilang di App.tsx: ${anchor}`);
  }
  for (const check of VERIFY) {
    if (!next.get(check.file)!.includes(check.text)) {
      fail(`verifikasi gagal: ${check.file} tidak memuat ${JSON.stringify(check.text)}`);
    }
  }

  let changed = 0;
  for (const file of files) {
    const before = originals.get(file)!;
    const after = next.get(file)!;
    if (before === after) continue;
    changed += 1;
    const delta = after.length - before.length;
    console.log(
      `\n   ${file}: ${before.length} → ${after.length} char (${delta >= 0 ? "+" : ""}${delta})`,
    );
    if (write) {
      const url = new URL(file, ROOT);
      const tmp = `${url.pathname}.api-menu.tmp`;
      await Deno.writeTextFile(tmp, after);
      await Deno.rename(tmp, url.pathname);
    }
  }

  if (changed === 0) {
    console.log("\n   tidak ada perubahan.");
    return;
  }
  if (!write) {
    console.log(`\n   DRY-RUN: ${changed} berkas akan berubah. Jalankan ulang dengan --write.`);
    return;
  }
  console.log(`\n   ditulis: ${changed} berkas.`);
}

if (import.meta.main) await main();
