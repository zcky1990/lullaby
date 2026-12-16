/**
 * Patch ber-anchor — LOCAL-82B8E0 (PROD-4: alur PR GitHub).
 *
 * Kenapa script, bukan edit langsung? `write_file` menimpa seluruh isi berkas,
 * jadi berkas besar (`web/src/components/git/GitTab.tsx` ±31 KB) hanya aman
 * diubah lewat penggantian teks ber-anchor. Setiap anchor harus cocok **tepat
 * 1x**; kalau tidak, script berhenti tanpa menulis apa pun.
 *
 * Yang diubah:
 *   1. `web/src/components/git/GitTab.tsx` — tombol **Buat PR** di toolbar.
 *   2. `web/src/components/ReviewTab.tsx` — tombol **Buat PR** setelah semua
 *      perubahan chat Build diterima (`applied`).
 *   3. `web/src/lib/i18n/messages/{en,id}/git.ts` — kunci `git.pr.*`.
 *
 * Berkas baru (ditulis terpisah, bukan oleh script ini):
 *   `src/integrations/github.ts`, `src/server/routes/github-pr.ts`,
 *   `web/src/lib/github-pr-api.ts`, `web/src/components/git/GitPrButton.tsx`.
 *
 * Pemakaian:
 *   deno task ui:github-pr            # dry-run + laporan
 *   deno task ui:github-pr --write    # terapkan
 */

interface Step {
  label: string;
  find: string;
  replace: string;
}

interface FilePatch {
  path: string;
  steps: Step[];
}

const PR_KEYS_EN = [
  '  // PROD-4: alur pull request GitHub (dialog "Buat PR")',
  '  "git.pr.button": "Create PR",',
  '  "git.pr.dialogTitle": "Create Pull Request",',
  '  "git.pr.dialogDescription":',
  '    "Opens a pull request on GitHub with the project\'s GitHub integration (the token needs the `repo` scope).",',
  '  "git.pr.titleLabel": "Title",',
  '  "git.pr.titlePlaceholder": "feat: add GitHub PR flow",',
  '  "git.pr.bodyLabel": "Description",',
  '  "git.pr.bodyPlaceholder": "What changed and why…",',
  '  "git.pr.headLabel": "Head branch",',
  '  "git.pr.baseLabel": "Base branch",',
  '  "git.pr.generateLabel": "Generate title & description from git diff (LLM)",',
  '  "git.pr.generateHint":',
  '    "One chat completion call. Skipped when no LLM provider is configured.",',
  '  "git.pr.submit": "Create PR",',
  '  "git.pr.creating": "Creating PR…",',
  '  "git.pr.cancel": "Cancel",',
  '  "git.pr.close": "Close",',
  '  "git.pr.created": "Pull request #{number} created.",',
  '  "git.pr.ticketUpdated": "PR link saved to ticket {key}.",',
  '  "git.pr.disabledHint": "Pick a project that already has a GitHub integration.",',
].join("\n");

const PR_KEYS_ID = [
  '  // PROD-4: alur pull request GitHub (dialog "Buat PR")',
  '  "git.pr.button": "Buat PR",',
  '  "git.pr.dialogTitle": "Buat Pull Request",',
  '  "git.pr.dialogDescription":',
  '    "Membuat pull request di GitHub memakai integrasi GitHub project (token butuh scope `repo`).",',
  '  "git.pr.titleLabel": "Judul",',
  '  "git.pr.titlePlaceholder": "feat: tambah alur PR GitHub",',
  '  "git.pr.bodyLabel": "Deskripsi",',
  '  "git.pr.bodyPlaceholder": "Apa yang berubah dan kenapa…",',
  '  "git.pr.headLabel": "Branch head",',
  '  "git.pr.baseLabel": "Branch base",',
  '  "git.pr.generateLabel": "Buat judul & deskripsi dari git diff (LLM)",',
  '  "git.pr.generateHint":',
  '    "Satu kali chat completion. Dilewati kalau belum ada provider LLM.",',
  '  "git.pr.submit": "Buat PR",',
  '  "git.pr.creating": "Membuat PR…",',
  '  "git.pr.cancel": "Batal",',
  '  "git.pr.close": "Tutup",',
  '  "git.pr.created": "Pull request #{number} dibuat.",',
  '  "git.pr.ticketUpdated": "Tautan PR disimpan ke tiket {key}.",',
  '  "git.pr.disabledHint": "Pilih project yang sudah punya integrasi GitHub.",',
].join("\n");

const PATCHES: FilePatch[] = [
  {
    path: "web/src/components/git/GitTab.tsx",
    steps: [
      {
        label: "GitTab: impor GitPrButton",
        find: [
          'import { GitDiffPane } from "@/components/git/GitDiffPane";',
          'import { GitFileSection } from "@/components/git/GitFileSection";',
        ].join("\n"),
        replace: [
          'import { GitDiffPane } from "@/components/git/GitDiffPane";',
          'import { GitFileSection } from "@/components/git/GitFileSection";',
          '// PROD-4: tombol "Buat PR" (dialog + panggilan integrasi GitHub project).',
          'import { GitPrButton } from "@/components/git/GitPrButton";',
        ].join("\n"),
      },
      {
        label: "GitTab: tombol Buat PR di toolbar",
        find: [
          "        <ToolbarButton",
          '          label="Push"',
          '          icon={actionBusy === "Push" ? <Spinner /> : <ArrowUpFromLine />}',
          "          disabled={busy}",
          '          onClick={() => void runRemoteAction("Push", () => api.gitPush(projectId!))}',
          "        />",
          '        <span className="mx-1 h-4 w-px bg-border" />',
        ].join("\n"),
        replace: [
          "        <ToolbarButton",
          '          label="Push"',
          '          icon={actionBusy === "Push" ? <Spinner /> : <ArrowUpFromLine />}',
          "          disabled={busy}",
          '          onClick={() => void runRemoteAction("Push", () => api.gitPush(projectId!))}',
          "        />",
          "        <GitPrButton",
          "          projectId={projectId}",
          "          branch={status?.branch}",
          "          disabled={busy}",
          "        />",
          '        <span className="mx-1 h-4 w-px bg-border" />',
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/components/ReviewTab.tsx",
    steps: [
      {
        label: "ReviewTab: impor GitPrButton + readActiveProjectId",
        find: [
          'import { CircleAlert, FileCode2, RefreshCw } from "lucide-react";',
          'import { Button } from "@/components/ui/button";',
        ].join("\n"),
        replace: [
          'import { CircleAlert, FileCode2, RefreshCw } from "lucide-react";',
          'import { GitPrButton } from "@/components/git/GitPrButton";',
          'import { Button } from "@/components/ui/button";',
          'import { readActiveProjectId } from "@/lib/active-project";',
        ].join("\n"),
      },
      {
        label: "ReviewTab: projectId untuk tombol PR",
        find: [
          "  const items: ReviewFileChange[] = review === undefined",
        ].join("\n"),
        replace: [
          "  // PROD-4: tombol Buat PR butuh projectId — dari run review atau project aktif.",
          "  const projectId = review?.projectId ?? readActiveProjectId();",
          "  const items: ReviewFileChange[] = review === undefined",
        ].join("\n"),
      },
      {
        label: "ReviewTab: tombol Buat PR setelah semua perubahan diterima",
        find: [
          '          <Button size="sm" variant="outline" onClick={() => decideAll(false)} disabled={busy}>',
          '            {t("review.tab.revertAll")}',
          "          </Button>",
          "        </div>",
        ].join("\n"),
        replace: [
          '          <Button size="sm" variant="outline" onClick={() => decideAll(false)} disabled={busy}>',
          '            {t("review.tab.revertAll")}',
          "          </Button>",
          "          {applied",
          "            ? (",
          "              // PROD-4: perubahan chat Build sudah diterima → buka PR.",
          "              <GitPrButton projectId={projectId} disabled={busy} />",
          "            )",
          "            : null}",
          "        </div>",
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/lib/i18n/messages/en/git.ts",
    steps: [
      {
        label: "i18n en: kunci git.pr.*",
        find: ['  "git.gutter.close": "Close",', "};"].join("\n"),
        replace: [PR_KEYS_EN, '  "git.gutter.close": "Close",', "};"].join("\n"),
      },
    ],
  },
  {
    path: "web/src/lib/i18n/messages/id/git.ts",
    steps: [
      {
        label: "i18n id: kunci git.pr.*",
        find: ['  "git.gutter.close": "Tutup",', "};"].join("\n"),
        replace: [PR_KEYS_ID, '  "git.gutter.close": "Tutup",', "};"].join("\n"),
      },
    ],
  },
];

/** Penanda bahwa patch sudah diterapkan (idempoten). */
const DONE_MARKERS: Array<{ path: string; marker: string }> = [
  { path: "web/src/components/git/GitTab.tsx", marker: "GitPrButton" },
  { path: "web/src/components/ReviewTab.tsx", marker: "GitPrButton" },
  { path: "web/src/lib/i18n/messages/en/git.ts", marker: '"git.pr.button"' },
  { path: "web/src/lib/i18n/messages/id/git.ts", marker: '"git.pr.button"' },
];

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

function fail(message: string): never {
  console.error(`\n! ${message}\n`);
  Deno.exit(1);
}

async function main(): Promise<void> {
  const write = Deno.args.includes("--write");
  console.log(`mode: ${write ? "WRITE" : "dry-run (pakai --write untuk menerapkan)"}\n`);

  let skipped = 0;
  for (const patch of PATCHES) {
    const url = new URL(`../${patch.path}`, import.meta.url);
    const source = await Deno.readTextFile(url);
    console.log(`== ${patch.path}`);

    if (DONE_MARKERS.some((item) => item.path === patch.path && source.includes(item.marker))) {
      console.log("   sudah diterapkan — dilewati.");
      skipped += 1;
      continue;
    }

    let next = source;
    for (const step of patch.steps) {
      const count = occurrences(next, step.find);
      if (count !== 1) {
        fail(`${patch.path} → ${step.label}: anchor harus cocok 1x, ditemukan ${count}x`);
      }
      console.log(`   · ${step.label}`);
      next = next.split(step.find).join(step.replace);
    }

    if (next === source) {
      console.log("   tidak ada perubahan.");
      skipped += 1;
      continue;
    }
    if (!write) {
      console.log("   (dry-run) akan ditulis.");
      continue;
    }
    const tmp = `${url.pathname}.github-pr.tmp`;
    await Deno.writeTextFile(tmp, next);
    await Deno.rename(tmp, url.pathname);
    console.log("   ditulis.");
  }

  console.log(
    `\n${skipped}/${PATCHES.length} berkas sudah sesuai.` +
      (write ? "" : "\nTinjau dry-run di atas, lalu jalankan ulang dengan --write."),
  );
}

if (import.meta.main) await main();
