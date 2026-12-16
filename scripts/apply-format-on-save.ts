/**
 * Patch ber-anchor — LOCAL-ED2D61 (VSX-4: format on save).
 *
 * Kenapa script, bukan edit langsung?
 * `read_file` memotong berkas > ±50.000 karakter (`web/src/App.tsx`,
 * `src/server/router.ts`) dan `write_file` menimpa seluruh isi berkas, jadi
 * berkas besar hanya aman diubah lewat penggantian teks ber-anchor.
 *
 * Yang diubah (setiap anchor harus cocok **tepat 1x**):
 *   1. `src/config/schema.ts` — `EditorSettingsInput`.
 *   2. `src/server/routes/settings.ts` — key `editor_format_on_save` + handler
 *      `GET/PUT /api/settings/editor`.
 *   3. `src/server/router.ts` — impor + mount `/api/settings/editor`.
 *   4. `web/src/lib/api.ts` — `getEditorSettings` / `saveEditorSettings`.
 *   5. `web/src/components/MonacoViewer.tsx` — daftar editor hidup sebagai
 *      target format (registry `lib/format-on-save`).
 *   6. `web/src/components/GlobalSettingsView.tsx` — toggle di
 *      Global Settings → Appearance → Editor.
 *   7. `web/src/lib/i18n/messages/{en,id}/settings.ts` — label toggle + pesan gagal.
 *   8. `web/src/App.tsx` — `saveFile` memformat dulu sebelum `PUT /files/content`.
 *
 * Kalau ada anchor yang tidak cocok (0 atau >1), script berhenti tanpa menulis.
 * Penulisan atomik (`*.fmt-save.tmp` → rename) dan hanya dengan `--write`.
 *
 * Pemakaian:
 *   deno task ui:format-on-save            # dry-run + laporan
 *   deno task ui:format-on-save --write    # terapkan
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

const PATCHES: FilePatch[] = [
  {
    path: "src/config/schema.ts",
    steps: [
      {
        label: "schema: EditorSettingsInput",
        find: [
          "export const AutomationSettingsInput = z.object({",
          "  autoBuildOnInProgress: z.boolean().default(false),",
          "});",
          "export type AutomationSettingsInput = z.infer<typeof AutomationSettingsInput>;",
        ].join("\n"),
        replace: [
          "export const AutomationSettingsInput = z.object({",
          "  autoBuildOnInProgress: z.boolean().default(false),",
          "});",
          "export type AutomationSettingsInput = z.infer<typeof AutomationSettingsInput>;",
          "",
          "export const EditorSettingsInput = z.object({",
          "  /** VSX-4: format dokumen sebelum konten ditulis ke disk. */",
          "  formatOnSave: z.boolean().default(false),",
          "});",
          "export type EditorSettingsInput = z.infer<typeof EditorSettingsInput>;",
        ].join("\n"),
      },
    ],
  },
  {
    path: "src/server/routes/settings.ts",
    steps: [
      {
        label: "settings route: impor EditorSettingsInput",
        find: [
          "  ChatToolsSettingsInput,",
          "  LspProbeInput,",
        ].join("\n"),
        replace: [
          "  ChatToolsSettingsInput,",
          "  EditorSettingsInput,",
          "  LspProbeInput,",
        ].join("\n"),
      },
      {
        label: "settings route: key app_settings",
        find: 'const AUTO_BUILD_KEY = "auto_build_on_in_progress";',
        replace: [
          'const AUTO_BUILD_KEY = "auto_build_on_in_progress";',
          'const EDITOR_FORMAT_ON_SAVE_KEY = "editor_format_on_save";',
        ].join("\n"),
      },
      {
        label: "settings route: handler editor",
        find: "export async function getWorkflowSettingsHandler(): Promise<Response> {",
        replace: [
          "export async function getEditorSettingsHandler(): Promise<Response> {",
          '  const formatOnSave = (await getAppSetting(EDITOR_FORMAT_ON_SAVE_KEY)) === "true";',
          "  return json({ formatOnSave });",
          "}",
          "",
          "export async function saveEditorSettingsHandler(req: Request): Promise<Response> {",
          "  const parsed = EditorSettingsInput.safeParse(await readJson(req));",
          "  if (!parsed.success) {",
          '    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);',
          "  }",
          "  const formatOnSave = parsed.data.formatOnSave;",
          '  await setAppSetting(EDITOR_FORMAT_ON_SAVE_KEY, formatOnSave ? "true" : "false");',
          '  await record("settings.editor_updated", { formatOnSave });',
          "  return json({ formatOnSave });",
          "}",
          "",
          "export async function getWorkflowSettingsHandler(): Promise<Response> {",
        ].join("\n"),
      },
    ],
  },
  {
    path: "src/server/router.ts",
    steps: [
      {
        label: "router: impor getEditorSettingsHandler",
        find: [
          "  getChatToolsSettingsHandler,",
          "  getLspSettingsHandler,",
        ].join("\n"),
        replace: [
          "  getChatToolsSettingsHandler,",
          "  getEditorSettingsHandler,",
          "  getLspSettingsHandler,",
        ].join("\n"),
      },
      {
        label: "router: impor saveEditorSettingsHandler",
        find: [
          "  saveChatToolsSettingsHandler,",
          "  saveLspSettingsHandler,",
        ].join("\n"),
        replace: [
          "  saveChatToolsSettingsHandler,",
          "  saveEditorSettingsHandler,",
          "  saveLspSettingsHandler,",
        ].join("\n"),
      },
      {
        label: "router: mount /api/settings/editor",
        find: [
          '    if (pathname === "/api/settings/automation") {',
          '      if (method === "GET") return await getAutomationSettingsHandler();',
          '      if (method === "PUT" || method === "POST") return await saveAutomationSettingsHandler(req);',
          "    }",
        ].join("\n"),
        replace: [
          '    if (pathname === "/api/settings/automation") {',
          '      if (method === "GET") return await getAutomationSettingsHandler();',
          '      if (method === "PUT" || method === "POST") return await saveAutomationSettingsHandler(req);',
          "    }",
          '    if (pathname === "/api/settings/editor") {',
          '      if (method === "GET") return await getEditorSettingsHandler();',
          '      if (method === "PUT" || method === "POST") return await saveEditorSettingsHandler(req);',
          "    }",
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/lib/api.ts",
    steps: [
      {
        label: "api: getEditorSettings / saveEditorSettings",
        find: [
          "  saveAutomationSettings: (payload: { autoBuildOnInProgress: boolean }) =>",
          "    request<{ autoBuildOnInProgress: boolean }>(",
          '      "/api/settings/automation",',
          '      jsonInit("PUT", payload),',
          "    ),",
        ].join("\n"),
        replace: [
          "  saveAutomationSettings: (payload: { autoBuildOnInProgress: boolean }) =>",
          "    request<{ autoBuildOnInProgress: boolean }>(",
          '      "/api/settings/automation",',
          '      jsonInit("PUT", payload),',
          "    ),",
          "  // VSX-4: format on save (`app_settings.editor_format_on_save`).",
          '  getEditorSettings: () => request<{ formatOnSave: boolean }>("/api/settings/editor"),',
          "  saveEditorSettings: (payload: { formatOnSave: boolean }) =>",
          "    request<{ formatOnSave: boolean }>(",
          '      "/api/settings/editor",',
          '      jsonInit("PUT", payload),',
          "    ),",
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/components/MonacoViewer.tsx",
    steps: [
      {
        label: "MonacoViewer: impor registry format",
        find: 'import { registerFinder } from "@/lib/find";',
        replace: [
          'import { registerFinder } from "@/lib/find";',
          'import { registerFormatTarget } from "@/lib/format-on-save";',
        ].join("\n"),
      },
      {
        label: "MonacoViewer: ref status LSP",
        find: "  const disposeLspRef = useRef<(() => Promise<void>) | null>(null);",
        replace: [
          "  const disposeLspRef = useRef<(() => Promise<void>) | null>(null);",
          "  // VSX-4: LSP aktif = ada formatter LSP untuk file ini (format on save).",
          "  const lspActiveRef = useRef(false);",
        ].join("\n"),
      },
      {
        label: "MonacoViewer: reset status LSP saat dispose",
        find: [
          "    const disposeCurrent = async () => {",
          "      const dispose = disposeLspRef.current;",
          "      disposeLspRef.current = null;",
          "      if (dispose) await dispose();",
          "    };",
        ].join("\n"),
        replace: [
          "    const disposeCurrent = async () => {",
          "      const dispose = disposeLspRef.current;",
          "      disposeLspRef.current = null;",
          "      lspActiveRef.current = false;",
          "      if (dispose) await dispose();",
          "    };",
        ].join("\n"),
      },
      {
        label: "MonacoViewer: catat status LSP",
        find: [
          "        onStatus: (event) => {",
          "          if (disposed) return;",
          "          onLspStatusRef.current?.(event);",
          "        },",
        ].join("\n"),
        replace: [
          "        onStatus: (event) => {",
          "          if (disposed) return;",
          '          lspActiveRef.current = event.status === "ready";',
          "          onLspStatusRef.current?.(event);",
          "        },",
        ].join("\n"),
      },
      {
        label: "MonacoViewer: daftar target format",
        find: "  // Opsi statis + opsi user; objek stabil supaya `Editor` tidak memanggil",
        replace: [
          "  // VSX-4: editor ini jadi target format on save untuk path-nya.",
          "  useEffect(() => {",
          "    if (!editorReady) return;",
          "    return registerFormatTarget(path, () => {",
          "      const editor = editorRef.current;",
          "      const dom = editor?.getDomNode();",
          "      if (!editor || !dom?.isConnected) return null;",
          "      return { editor, language: languageId, lspActive: lspActiveRef.current };",
          "    });",
          "  }, [editorReady, path, languageId]);",
          "",
          "  // Opsi statis + opsi user; objek stabil supaya `Editor` tidak memanggil",
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/components/GlobalSettingsView.tsx",
    steps: [
      {
        label: "GlobalSettingsView: impor setelan simpan",
        find: 'import { useI18n } from "@/lib/i18n";',
        replace: [
          'import { useI18n } from "@/lib/i18n";',
          "import {",
          "  loadEditorSaveSettings,",
          "  setEditorFormatOnSave,",
          "  useEditorSaveSettings,",
          '} from "@/lib/editor-save-settings";',
        ].join("\n"),
      },
      {
        label: "GlobalSettingsView: baca setelan format on save",
        find: [
          "  const options = useSyncExternalStore(",
          "    subscribeMonacoSettings,",
          "    readMonacoEditorOptions,",
          "    readMonacoEditorOptions,",
          "  );",
          "  return (",
        ].join("\n"),
        replace: [
          "  const options = useSyncExternalStore(",
          "    subscribeMonacoSettings,",
          "    readMonacoEditorOptions,",
          "    readMonacoEditorOptions,",
          "  );",
          "  // VSX-4: format on save ada di `app_settings` (server), bukan localStorage.",
          "  const saveSettings = useEditorSaveSettings();",
          "  useEffect(() => {",
          "    void loadEditorSaveSettings();",
          "  }, []);",
          "  return (",
        ].join("\n"),
      },
      {
        label: "GlobalSettingsView: toggle format on save",
        find: [
          "          <SwitchField",
          '            id="monaco-font-ligatures"',
          '            label={t("settings.global.editor.fontLigaturesLabel")}',
          '            hint={t("settings.global.editor.fontLigaturesHint")}',
          "            checked={options.fontLigatures}",
          '            onChange={(checked) => setMonacoEditorOption("fontLigatures", checked)}',
          "          />",
        ].join("\n"),
        replace: [
          "          <SwitchField",
          '            id="monaco-font-ligatures"',
          '            label={t("settings.global.editor.fontLigaturesLabel")}',
          '            hint={t("settings.global.editor.fontLigaturesHint")}',
          "            checked={options.fontLigatures}",
          '            onChange={(checked) => setMonacoEditorOption("fontLigatures", checked)}',
          "          />",
          "          <SwitchField",
          '            id="editor-format-on-save"',
          '            label={t("settings.global.editor.formatOnSaveLabel")}',
          '            hint={t("settings.global.editor.formatOnSaveHint")}',
          "            checked={saveSettings.formatOnSave}",
          "            onChange={(checked) => {",
          "              void setEditorFormatOnSave(checked).catch(() => {});",
          "            }}",
          "          />",
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/lib/i18n/messages/en/settings.ts",
    steps: [
      {
        label: "i18n en: kunci format on save",
        find: [
          '  "settings.global.editor.fontLigaturesHint":',
          '    "Only affects fonts that ship ligatures (e.g. Fira Code, JetBrains Mono).",',
        ].join("\n"),
        replace: [
          '  "settings.global.editor.fontLigaturesHint":',
          '    "Only affects fonts that ship ligatures (e.g. Fira Code, JetBrains Mono).",',
          "",
          "  // VSX-4: format on save (Global Settings → Appearance → Editor)",
          '  "settings.global.editor.formatOnSaveLabel": "Format file on save",',
          '  "settings.global.editor.formatOnSaveHint":',
          '    "Runs Monaco\'s Format Document before Cmd/Ctrl+S writes the file. Markdown and languages without a formatter are skipped; if formatting fails the file is saved as-is.",',
          '  "editor.formatOnSaveFailed": "Format on save failed — the file was saved as-is.",',
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/lib/i18n/messages/id/settings.ts",
    steps: [
      {
        label: "i18n id: kunci format on save",
        find: [
          '  "settings.global.editor.fontLigaturesHint":',
          '    "Hanya berlaku untuk font yang punya ligatur (mis. Fira Code, JetBrains Mono).",',
        ].join("\n"),
        replace: [
          '  "settings.global.editor.fontLigaturesHint":',
          '    "Hanya berlaku untuk font yang punya ligatur (mis. Fira Code, JetBrains Mono).",',
          "",
          "  // VSX-4: format on save (Global Settings → Appearance → Editor)",
          '  "settings.global.editor.formatOnSaveLabel": "Format file saat menyimpan",',
          '  "settings.global.editor.formatOnSaveHint":',
          '    "Menjalankan Format Document Monaco sebelum Cmd/Ctrl+S menulis file. Markdown dan bahasa tanpa formatter dilewati; kalau format gagal file tetap disimpan apa adanya.",',
          '  "editor.formatOnSaveFailed": "Format saat menyimpan gagal — file disimpan apa adanya.",',
        ].join("\n"),
      },
    ],
  },
  {
    path: "web/src/App.tsx",
    steps: [
      {
        label: "App: impor formatContentForSave",
        find: 'import { triggerFind } from "@/lib/find";',
        replace: [
          'import { triggerFind } from "@/lib/find";',
          'import { formatContentForSave } from "@/lib/format-on-save";',
        ].join("\n"),
      },
      {
        label: "App: format sebelum menulis file",
        find: [
          "  const saveFile = useCallback(",
          "    async (path: string, content: string) => {",
          "      if (!currentId) return;",
          "      await api.writeFile(currentId, path, content);",
          "      patchTab(`file:${currentId}:${path}`, { content, dirty: false });",
          "    },",
          "    [currentId, patchTab],",
          "  );",
        ].join("\n"),
        replace: [
          "  const saveFile = useCallback(",
          "    async (path: string, content: string) => {",
          "      if (!currentId) return;",
          "      // VSX-4: format on save (opsional). Gagal format = simpan apa adanya.",
          "      const next = await formatContentForSave(path, content);",
          "      await api.writeFile(currentId, path, next);",
          "      patchTab(`file:${currentId}:${path}`, { content: next, dirty: false });",
          "    },",
          "    [currentId, patchTab],",
          "  );",
        ].join("\n"),
      },
    ],
  },
];

/** Penanda bahwa patch sudah diterapkan (idempoten). */
const DONE_MARKERS: Array<{ path: string; marker: string }> = [
  { path: "src/server/routes/settings.ts", marker: "editor_format_on_save" },
  { path: "web/src/lib/api.ts", marker: "/api/settings/editor" },
  { path: "web/src/components/GlobalSettingsView.tsx", marker: "editor-format-on-save" },
  { path: "web/src/lib/i18n/messages/en/settings.ts", marker: "editor.formatOnSaveFailed" },
  { path: "web/src/lib/i18n/messages/id/settings.ts", marker: "editor.formatOnSaveFailed" },
  { path: "web/src/App.tsx", marker: "formatContentForSave(path, content)" },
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
    const tmp = `${url.pathname}.fmt-save.tmp`;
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
