/**
 * NEXT-11 (LOCAL-A270CD): galeri template workflow.
 *
 * Setiap template adalah YAML siap pakai yang sudah lolos validator server
 * (`src/server/workflow/parse.ts`) — lihat `test/workflow-webhook.test.ts`
 * yang mem-parse semua template. Modul ini sengaja tanpa import supaya bisa
 * dipakai klien (Vite) maupun test Deno.
 */
export interface WorkflowTemplate {
  id: string;
  /** Nama workflow sekaligus slug dasar (server men-slug-kan nama ini). */
  name: string;
  description: string;
  yaml: string;
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "pr-quality-gate",
    name: "PR Quality Gate",
    description:
      "Dipicu webhook PR: install, lint, test, lalu review AI dan kirim notifikasi.",
    yaml: `name: pr-quality-gate
description: Lint + test + review AI setiap kali webhook PR masuk.
trigger: webhook
params:
  - name: PR_NUMBER
    type: string
    default: "0"
    description: Nomor PR (diisi dari payload webhook)
  - name: PR_TITLE
    type: string
    default: ""
    description: Judul PR (payload webhook)
  - name: PR_BRANCH
    type: string
    default: ""
    description: Branch PR (payload webhook)
env:
  CI: "1"
defaults:
  timeout_sec: 900
steps:
  - id: install
    run: |
      if [ -f deno.json ]; then echo "deno project"; elif [ -f package.json ]; then npm ci; fi
  - id: lint
    depends: install
    run: |
      if [ -f deno.json ]; then deno lint; elif [ -f package.json ]; then npm run lint --if-present; fi
  - id: test
    depends: install
    run: |
      if [ -f deno.json ]; then deno test -A; elif [ -f package.json ]; then npm test --if-present; fi
  - id: review
    depends: [lint, test]
    action: chat.completion
    with:
      system: Kamu reviewer senior. Jawab ringkas dan actionable.
      prompt: |
        PR #\${params.PR_NUMBER} - \${params.PR_TITLE}
        Branch: \${params.PR_BRANCH}
        Sebutkan 3 risiko utama perubahan ini beserta perbaikannya.
      temperature: 0.2
    output: REVIEW
  - id: notify
    depends: review
    action: notification
    with:
      channel: default
      message: |
        PR Quality Gate #\${params.PR_NUMBER} selesai.
        \${REVIEW}
`,
  },
  {
    id: "nightly-bug-triage",
    name: "Nightly Bug Triage",
    description:
      "Tiap malam mengumpulkan TODO/FIXME lalu meminta agent membuat tiket perbaikan.",
    yaml: `name: nightly-bug-triage
description: Kumpulkan TODO/FIXME tiap malam dan buat tiket perbaikan lewat agent.
schedule:
  cron: "0 2 * * *"
  enabled: true
params:
  - name: MAX_FINDINGS
    type: integer
    default: 10
    description: Jumlah maksimum temuan yang dipindai
steps:
  - id: scan
    run: |
      grep -rIn --exclude-dir=.git --exclude-dir=node_modules -E "TODO|FIXME|HACK" . | head -n \${params.MAX_FINDINGS} || true
    output: FINDINGS
  - id: triage
    depends: scan
    action: agent
    with:
      mode: plan
      prompt: |
        Berikut temuan TODO/FIXME di workspace:
        \${FINDINGS}
        Buat tiket lokal (create_ticket) untuk temuan terpenting, maksimal 3 tiket.
      max_steps: 6
    output: TRIAGE
  - id: notify
    depends: triage
    action: notification
    with:
      channel: default
      message: |
        Nightly Bug Triage selesai.
        \${TRIAGE}
`,
  },
  {
    id: "auto-backup-notify",
    name: "Auto Backup + Notify",
    description:
      "Arsipkan workspace ke folder backup tiap malam, lalu kirim notifikasi hasilnya.",
    yaml: `name: auto-backup-notify
description: Arsipkan workspace ke folder backup lalu kirim notifikasi.
schedule:
  cron: "0 3 * * *"
  enabled: true
steps:
  - id: backup
    run: |
      mkdir -p "$HOME/.lullaby-backups"
      STAMP=$(date +%Y%m%d-%H%M%S)
      tar -czf "$HOME/.lullaby-backups/workspace-$STAMP.tar.gz" \\
        --exclude .git --exclude node_modules . 2>/dev/null || true
      ls -lh "$HOME/.lullaby-backups" | tail -n 3
    output: BACKUP_LOG
  - id: notify
    depends: backup
    action: notification
    with:
      channel: default
      message: |
        Backup selesai:
        \${BACKUP_LOG}
`,
  },
  {
    id: "docs-to-tickets",
    name: "Docs-to-Tickets Sync",
    description:
      "Baca dokumen PRD lokal lalu pecah menjadi tiket lokal dengan agent.",
    yaml: `name: docs-to-tickets-sync
description: Baca dokumen lokal lalu pecah menjadi tiket lokal lewat agent.
params:
  - name: DOC_PATH
    type: string
    default: docs/PRD.md
    description: Path dokumen (relatif workspace)
steps:
  - id: read
    run: |
      if [ -f "\${params.DOC_PATH}" ]; then cat "\${params.DOC_PATH}"; else echo "(dokumen belum ada)"; fi
    output: DOC
  - id: breakdown
    depends: read
    action: agent
    with:
      mode: build
      prompt: |
        Dari dokumen berikut, buat tiket lokal (create_ticket) untuk setiap item yang belum dikerjakan.
        \${DOC}
      max_steps: 8
    output: TICKETS
  - id: done
    depends: breakdown
    run: echo "Selesai: \${TICKETS}"
`,
  },
  {
    id: "dependency-audit",
    name: "Dependency Audit",
    description:
      "Audit dependensi mingguan (Deno/npm) lalu ringkas temuannya dengan AI.",
    yaml: `name: dependency-audit
description: Audit dependensi mingguan lalu ringkas temuan keamanan dengan AI.
schedule:
  cron: "0 4 * * 1"
  enabled: true
steps:
  - id: audit
    run: |
      if [ -f deno.json ]; then echo "deno.json terdeteksi"; fi
      if [ -f package.json ]; then npm audit --omit=dev || true; fi
    output: AUDIT
    continue_on: failure
  - id: summary
    depends: audit
    action: chat.completion
    with:
      system: Kamu security engineer. Urutkan temuan dari risiko tertinggi.
      prompt: |
        Ringkas hasil audit dependensi berikut:
        \${AUDIT}
      temperature: 0.1
    output: SUMMARY
  - id: notify
    depends: summary
    action: notification
    with:
      channel: default
      message: |
        Dependency Audit selesai.
        \${SUMMARY}
`,
  },
];

/** Cermin `slugName()` di server (dipakai untuk cek tabrakan slug). */
export function slugifyWorkflowName(value: string): string {
  const clean = value
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return clean || "workflow";
}

/** Nama unik untuk workflow baru: `PR Quality Gate`, `PR Quality Gate 2`, … */
export function uniqueWorkflowName(name: string, existingSlugs: string[]): string {
  const taken = new Set(existingSlugs);
  if (!taken.has(slugifyWorkflowName(name))) return name;
  for (let index = 2; index < 100; index++) {
    const candidate = `${name} ${index}`;
    if (!taken.has(slugifyWorkflowName(candidate))) return candidate;
  }
  return `${name} ${Date.now()}`;
}

export function findWorkflowTemplate(id: string): WorkflowTemplate | undefined {
  return WORKFLOW_TEMPLATES.find((template) => template.id === id);
}

/**
 * Ganti baris `name:` pertama YAML dengan slug nama yang dipakai membuat file,
 * supaya workflow kedua (`… 2`) tidak tampil dengan nama yang sama persis.
 */
export function renameTemplateYaml(yaml: string, name: string): string {
  return yaml.replace(/^name:.*$/m, `name: ${slugifyWorkflowName(name)}`);
}
