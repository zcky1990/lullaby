/**
 * Patch ber-anchor untuk memperbaiki 5 test yang gagal (temuan `deno task test`):
 *
 * 1. `src/server/terminal-sessions.ts` → `terminalPreview()`: `read({ tailLines })`
 *    menghitung newline terakhir sebagai baris kosong, jadi `lines: 1` pada output
 *    yang diakhiri `\n` menghasilkan string kosong.
 * 2. `src/server/docstudio/templates.ts` → outline PRD: `Success Metrics` jadi
 *    bagian sendiri (dipakai prompt finalize).
 * 3. `test/integrations.test.ts` → `startMock()`: `port: 0` bisa `AddrInUse`
 *    (flaky); pakai port acak + retry seperti test lain.
 * 4. `test/desktop-tray-panel.test.ts` → guard route panel: `/panel/*` sekarang
 *    punya dua halaman (sesi + dialog params workflow, BG-11); yang dikunci tetap
 *    "shell aplikasi tidak dirender di panel".
 *
 * Idempoten: langkah yang sudah diterapkan (anchor hilang, teks pengganti ada)
 * dilewati. Anchor yang cocok 0x **dan** pengganti tidak ada = gagal (tidak menulis).
 *
 * Pemakaian: deno run -A scripts/apply-fix-tests.ts [--write]
 */

const root = new URL("../", import.meta.url);

interface Step {
  file: string;
  label: string;
  find: string;
  replace: string;
}

const STEPS: Step[] = [
  {
    file: "src/server/terminal-sessions.ts",
    label: "terminalPreview: buang baris kosong di ujung",
    find: [
      "export function terminalPreview(session: TerminalSession, lines = 3, maxChars = 240): string {",
      "  const preview = session.buffer.read({ tailLines: lines, maxChars }).output.trim();",
      "  return preview.length > maxChars ? preview.slice(preview.length - maxChars) : preview;",
      "}",
    ].join("\n"),
    replace: [
      "export function terminalPreview(session: TerminalSession, lines = 3, maxChars = 240): string {",
      "  const count = Math.max(1, Math.floor(lines));",
      "  /**",
      "   * `read({ tailLines })` menghitung newline terakhir sebagai baris kosong (dipakai",
      "   * replay xterm), jadi preview meminta satu baris ekstra lalu membuang baris",
      '   * kosong di ujung: `lines: 1` pada `"lama\\nbaru\\n"` harus berisi `baru`.',
      "   */",
      "  const preview = session.buffer",
      "    .read({ tailLines: count + 1, maxChars })",
      "    .output",
      '    .replace(/\\n+$/, "")',
      '    .split("\\n")',
      "    .slice(-count)",
      '    .join("\\n")',
      "    .trim();",
      "  return preview.length > maxChars ? preview.slice(preview.length - maxChars) : preview;",
      "}",
    ].join("\n"),
  },
  {
    file: "src/server/docstudio/templates.ts",
    label: "outline PRD: Goals + Success Metrics terpisah",
    find: '      "Problem",\n      "Goals & Success Metrics",\n      "Target Users",',
    replace: '      "Problem",\n      "Goals",\n      "Success Metrics",\n      "Target Users",',
  },
  {
    file: "test/integrations.test.ts",
    label: "startMock: port acak + retry (hindari AddrInUse)",
    find: [
      "function startMock(handler: (req: Request) => Response | Promise<Response>) {",
      "  let resolvePort!: (port: number) => void;",
      "  const portPromise = new Promise<number>((resolve) => (resolvePort = resolve));",
      "  const server = Deno.serve(",
      '    { port: 0, hostname: "127.0.0.1", onListen: ({ port }) => resolvePort(port) },',
      "    handler,",
      "  );",
      "  return { server, port: portPromise };",
      "}",
    ].join("\n"),
    replace: [
      "/**",
      " * Mock server lokal untuk integrasi HTTP.",
      " *",
      " * `port: 0` bisa gagal (`AddrInUse`) di sebagian mesin/versi Deno (sama seperti",
      " * catatan di `test/background-runs.test.ts`), jadi port diacak lalu di-retry.",
      " */",
      "function startMock(handler: (req: Request) => Response | Promise<Response>) {",
      "  let lastError: unknown = null;",
      "  for (let attempt = 0; attempt < 10; attempt++) {",
      "    const port = 20000 + Math.floor(Math.random() * 20000);",
      "    let resolvePort!: (bound: number) => void;",
      "    const portPromise = new Promise<number>((resolve) => (resolvePort = resolve));",
      "    try {",
      "      const server = Deno.serve(",
      '        { port, hostname: "127.0.0.1", onListen: ({ port: bound }) => resolvePort(bound) },',
      "        handler,",
      "      );",
      "      return { server, port: portPromise };",
      "    } catch (error) {",
      "      lastError = error;",
      "      if (!/Address already in use|AddrInUse/.test(String(error))) throw error;",
      "    }",
      "  }",
      "  throw lastError instanceof Error",
      "    ? lastError",
      '    : new Error("Tidak ada port lokal yang bebas untuk test.");',
      "}",
    ].join("\n"),
  },
  {
    file: "test/desktop-tray-panel.test.ts",
    label: "guard route panel: dua halaman /panel/* (BG-9 + BG-11)",
    find: [
      "  ok(",
      '    mainSource.includes("{PANEL ? <SessionsPanel /> : ("),',
      '    "shell aplikasi tidak dirender di panel (popover 360×480 harus murah)",',
      "  );",
    ].join("\n"),
    replace: [
      "  // BG-11: `/panel/*` punya dua halaman (sesi + dialog params workflow). Yang",
      "  // dikunci tetap sama: hanya path non-panel yang merender shell aplikasi.",
      '  const flat = mainSource.replace(/\\s+/g, " ");',
      "  ok(",
      "    flat.includes(",
      '      "{PANEL ? (WORKFLOW_PARAMS ? <WorkflowParamsPanel /> : <SessionsPanel />) : ( <EventsProvider> <App /> </EventsProvider> )}",',
      "    ),",
      '    "shell aplikasi tidak dirender di panel (popover 360×480 harus murah)",',
      "  );",
    ].join("\n"),
  },
];

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

if (import.meta.main) {
  const write = Deno.args.includes("--write");
  let failures = 0;
  for (const step of STEPS) {
    const url = new URL(step.file, root);
    const source = await Deno.readTextFile(url);
    const count = occurrences(source, step.find);
    if (count === 0 && occurrences(source, step.replace) === 1) {
      console.log(`sudah diterapkan ${step.file} — ${step.label}`);
      continue;
    }
    if (count !== 1) {
      console.error(`! ${step.file} — ${step.label}: anchor cocok ${count}x (harus 1x)`);
      failures += 1;
      continue;
    }
    const next = source.split(step.find).join(step.replace);
    console.log(`${write ? "tulis" : "dry-run"} ${step.file} — ${step.label}`);
    if (write) await Deno.writeTextFile(url, next);
  }
  if (failures > 0) Deno.exit(1);
}
