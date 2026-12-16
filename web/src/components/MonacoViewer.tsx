import { useEffect, useMemo, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import type { editor as MonacoEditor } from "monaco-editor";
import type * as MonacoNS from "monaco-editor";
// PERF-3: `ensureMonacoReady()` mendaftarkan layanan TypeScript secara kondisional,
// jadi modul ini diimpor sebagai nilai (efek sampingnya tetap berjalan).
import {
  ensureMonacoFeature,
  ensureMonacoReady,
  isMonacoFeatureRegistered,
  requiredMonacoFeatures,
} from "@/lib/monaco";
import { Skeleton } from "@/components/ui/skeleton";
import { languageForPath } from "@/lib/languages";
import { EDITOR_FONT_STACKS, useTheme } from "@/components/ThemeProvider";
import { registerFinder } from "@/lib/find";
import { registerFormatTarget } from "@/lib/format-on-save";
import { fileUri, type LspStatusEvent } from "@/lib/lsp";
import { registerSelectionProvider } from "@/lib/selection-to-chat";
// VSX-5: opsi editor (word wrap, tab size, minimap, dst) dibaca dari
// localStorage lewat `lib/monaco-settings`, sama seperti opsi TS service.
import { toMonacoEditorOptions, useMonacoEditorOptions } from "@/lib/monaco-settings";
// VSX-2: marker lintas model dikumpulkan untuk panel Problems + status bar.
import { ensureProblemMarkersSubscription } from "@/lib/problems";
// VSX-8 (LOCAL-EC43A3): penanda gutter dari `git diff` + tombol buka diff.
// Dialog ikut chunk lazy modul ini (bukan chunk utama).
import { GitFileDiffDialog } from "@/components/GitFileDiffDialog";
import { readActiveProjectId } from "@/lib/active-project";
import { isDirtyPath } from "@/lib/dirty-paths";
import { buildGutterDecorations, fetchGitLineRanges, gutterSummary } from "@/lib/git-gutter";
import type { GitLineRange } from "@/lib/git-hunks";
import { useDirtyPaths } from "@/hooks/useDirtyPaths";
import { useI18n } from "@/lib/i18n";
import { GitCompareArrows } from "lucide-react";

export interface MonacoLspConfig {
  projectId: string;
  workspacePath: string;
  absolutePath: string;
  initializationOptions?: Record<string, unknown>;
}

interface Props {
  path: string;
  content: string;
  theme: string;
  height?: string;
  language?: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
  lsp?: MonacoLspConfig;
  onLspStatus?: (event: LspStatusEvent) => void;
  line?: number;
}

function lspSessionKey(lsp: MonacoLspConfig | undefined, languageId: string): string {
  if (!lsp) return "";
  let init = "";
  try {
    init = lsp.initializationOptions ? JSON.stringify(lsp.initializationOptions) : "";
  } catch {
    init = "";
  }
  return `${lsp.projectId}|${lsp.workspacePath}|${lsp.absolutePath}|${languageId}|${init}`;
}

export default function MonacoViewer({
  path,
  content,
  theme,
  height = "100%",
  language,
  readOnly = true,
  onChange,
  lsp,
  onLspStatus,
  line,
}: Props) {
  const { t } = useI18n();
  const { editorFont, editorFontSize } = useTheme();
  const editorOptions = useMonacoEditorOptions();
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoNS | null>(null);
  const disposeLspRef = useRef<(() => Promise<void>) | null>(null);
  // VSX-4: LSP aktif = ada formatter LSP untuk file ini (format on save).
  const lspActiveRef = useRef(false);
  const onLspStatusRef = useRef(onLspStatus);
  onLspStatusRef.current = onLspStatus;
  const lspRef = useRef(lsp);
  lspRef.current = lsp;
  const [editorReady, setEditorReady] = useState(0);
  const [monacoReady, setMonacoReady] = useState(false);
  // VSX-5: fitur opsional (sticky scroll / inlay hints) yang baru didaftarkan
  // setelah editor ter-mount butuh editor baru, jadi `Editor` di-remount.
  const [featureEpoch, setFeatureEpoch] = useState(0);
  const languageId = language ?? languageForPath(path);
  const modelPath = lsp ? fileUri(lsp.absolutePath) : path;
  const sessionKey = lspSessionKey(lsp, languageId);

  // VSX-8: gutter git. Project diambil dari konfigurasi LSP bila ada, kalau
  // tidak dari project aktif di localStorage (pola `lib/active-project`) —
  // jadi shell tidak perlu mengoper prop baru ke komponen ini.
  const projectId = lsp?.projectId ?? readActiveProjectId();
  const dirtyPaths = useDirtyPaths();
  const dirty = isDirtyPath(dirtyPaths, path);
  const [gutterRanges, setGutterRanges] = useState<GitLineRange[]>([]);
  const gutterDecorationsRef = useRef<MonacoEditor.IEditorDecorationsCollection | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);

  // PERF-3: tunggu registrasi layanan bahasa sebelum model pertama dibuat,
  // supaya model tidak jatuh ke plaintext saat layanan TypeScript dimatikan.
  useEffect(() => {
    let cancelled = false;
    void ensureMonacoReady().then(() => {
      if (!cancelled) setMonacoReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!lsp) onLspStatusRef.current?.({ status: "off" });
  }, [lsp]);

  /**
   * VSX-8: rentang baris berubah dari `git diff --unified=0`.
   *
   * Diambil ulang saat project/path berganti dan setelah file disimpan
   * (`dirty` kembali false). Sengaja **tidak** bergantung pada `content`:
   * nilainya berubah setiap ketikan, sedangkan diff git hanya berubah saat
   * file ditulis ke disk (atau aksi git di panel Git).
   */
  useEffect(() => {
    let cancelled = false;
    void fetchGitLineRanges(projectId, path).then((ranges) => {
      if (!cancelled) setGutterRanges(ranges);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, path, dirty]);

  /** Terapkan rentang sebagai dekorasi gutter (satu koleksi, di-`set` ulang). */
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const decorations = buildGutterDecorations(gutterRanges);
    if (gutterDecorationsRef.current) {
      gutterDecorationsRef.current.set(decorations);
      return;
    }
    gutterDecorationsRef.current = editor.createDecorationsCollection(decorations);
  }, [gutterRanges, editorReady]);

  /**
   * VSX-5: `stickyScroll`/`inlayHints` dimuat lewat `import()` saat opsinya
   * dinyalakan. Kontribusi editor dibaca waktu editor dibuat, jadi editor yang
   * sudah ter-mount di-remount sekali setelah modulnya terdaftar. Buffer tidak
   * hilang: `onChange` sudah menyimpan isi terbaru di parent, dan model baru
   * dibuat dari prop `content`; hanya posisi kursor/scroll yang kembali awal.
   */
  useEffect(() => {
    if (editorReady === 0) return; // editor belum ada: `ensureMonacoReady()` sudah menangani
    const pending = requiredMonacoFeatures().filter(
      (feature) => !isMonacoFeatureRegistered(feature),
    );
    if (pending.length === 0) return;
    let cancelled = false;
    void Promise.all(
      pending.map((feature) => ensureMonacoFeature(feature).then(() => true, () => false)),
    ).then((loaded) => {
      if (cancelled) return;
      // Gagal memuat modul = jangan remount, supaya tidak terjadi remount berulang.
      if (!loaded.every(Boolean)) return;
      setFeatureEpoch((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [editorReady, editorOptions.stickyScroll, editorOptions.inlayHints]);

  // VSX-5: opsi editor berlaku tanpa reload. `tabSize`/`insertSpaces` adalah
  // opsi model, jadi model aktif ikut diperbarui.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.updateOptions(toMonacoEditorOptions(editorOptions));
    editor.getModel()?.updateOptions({
      tabSize: editorOptions.tabSize,
      indentSize: editorOptions.tabSize,
      insertSpaces: editorOptions.insertSpaces,
    });
  }, [editorOptions, editorReady, featureEpoch]);

  useEffect(() => {
    if (!editorReady) return;
    return registerFinder((context) => {
      if (context.preferTerminal) return false;
      const editor = editorRef.current;
      const dom = editor?.getDomNode();
      if (!editor || !dom?.isConnected) return false;
      const rect = dom.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return false;
      editor.focus();
      void editor.getAction("actions.find")?.run();
      return true;
    });
  }, [editorReady]);

  /**
   * Seleksi aktif dipakai dua fitur:
   * - `Cmd/Ctrl+L` "Add to chat" (`lib/selection-to-chat.ts`).
   * - Paste ringkas di composer: kalau isi clipboard sama dengan seleksi ini,
   *   chat hanya menampilkan `path/file.ts:1-10` (lihat `lib/editor-snippet.ts`).
   * Karena itu rentang baris ikut dilaporkan.
   */
  useEffect(() => {
    if (!editorReady) return;
    return registerSelectionProvider(() => {
      const editor = editorRef.current;
      const dom = editor?.getDomNode();
      if (!editor || !dom?.isConnected) return null;
      const rect = dom.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return null;
      // Multi-kursor: rentang tidak tunggal, jadi tidak bisa diringkas.
      const selections = editor.getSelections();
      if (!selections || selections.length !== 1) return null;
      const selection = selections[0];
      if (!selection || selection.isEmpty()) return null;
      const text = editor.getModel()?.getValueInRange(selection) ?? "";
      if (!text.trim()) return null;
      return {
        text,
        focused: editor.hasTextFocus() || dom.contains(document.activeElement),
        sourceLabel: path,
        path,
        startLine: selection.startLineNumber,
        endLine: selection.endLineNumber,
      };
    });
  }, [editorReady, path]);

  useEffect(() => {
    let disposed = false;

    const disposeCurrent = async () => {
      const dispose = disposeLspRef.current;
      disposeLspRef.current = null;
      lspActiveRef.current = false;
      if (dispose) await dispose();
    };

    void (async () => {
      await disposeCurrent();
      if (disposed) return;

      const current = lspRef.current;
      const editor = editorRef.current;
      const monacoApi = monacoRef.current;
      if (!current || !sessionKey || !editor || !monacoApi) {
        if (!current) onLspStatusRef.current?.({ status: "off" });
        return;
      }

      const { connectLsp } = await import("@/lib/lsp");
      if (disposed) return;

      const dispose = await connectLsp(monacoApi, editor, {
        projectId: current.projectId,
        workspacePath: current.workspacePath,
        absolutePath: current.absolutePath,
        language: languageId,
        initializationOptions: current.initializationOptions,
        onStatus: (event) => {
          if (disposed) return;
          lspActiveRef.current = event.status === "ready";
          onLspStatusRef.current?.(event);
        },
      });

      if (disposed) {
        await dispose();
        return;
      }
      disposeLspRef.current = dispose;
    })();

    return () => {
      disposed = true;
      void disposeCurrent();
    };
  }, [sessionKey, languageId, editorReady]);

  // VSX-4: editor ini jadi target format on save untuk path-nya.
  useEffect(() => {
    if (!editorReady) return;
    return registerFormatTarget(path, () => {
      const editor = editorRef.current;
      const dom = editor?.getDomNode();
      if (!editor || !dom?.isConnected) return null;
      return { editor, language: languageId, lspActive: lspActiveRef.current };
    });
  }, [editorReady, path, languageId]);

  // Opsi statis + opsi user; objek stabil supaya `Editor` tidak memanggil
  // `updateOptions` di setiap render (perubahan opsi ditangani efek di atas).
  const options = useMemo(
    () => ({
      readOnly,
      fontFamily: EDITOR_FONT_STACKS[editorFont],
      fontSize: editorFontSize,
      scrollBeyondLastLine: false,
      automaticLayout: true,
      scrollbar: { alwaysConsumeMouseWheel: false },
      ...toMonacoEditorOptions(editorOptions),
    }),
    [readOnly, editorFont, editorFontSize, editorOptions],
  );

  // VSX-8: ringkasan `+n ~n -n` untuk tooltip tombol buka diff.
  const gutterTotals = useMemo(() => gutterSummary(gutterRanges), [gutterRanges]);
  const gutterLabel = gutterTotals.added || gutterTotals.modified || gutterTotals.deleted
    ? t("git.gutter.summary", gutterTotals)
    : "";

  if (!monacoReady) {
    return <Skeleton className="w-full rounded-none" style={{ height }} />;
  }

  return (
    <div className="relative" style={{ height }}>
      <Editor
        // Remount hanya saat modul fitur opsional baru terdaftar (VSX-5).
        key={featureEpoch}
        height="100%"
        path={modelPath}
        language={languageId}
        value={content}
        theme={theme}
        line={line}
        loading={<Skeleton className="h-full w-full rounded-none" />}
        onMount={(editor, monacoApi) => {
          editorRef.current = editor;
          monacoRef.current = monacoApi as unknown as typeof MonacoNS;
          // Koleksi dekorasi terikat ke model editor yang baru dibuat.
          gutterDecorationsRef.current = null;
          // VSX-2: satu listener marker global untuk semua model (panel Problems
          // + hitungan di status bar). Cukup dipasang sekali.
          ensureProblemMarkersSubscription(monacoApi, () => lspRef.current?.workspacePath);
          setEditorReady((value) => value + 1);
        }}
        onChange={(value) => onChange?.(value ?? "")}
        options={options}
      />
      {gutterRanges.length > 0 ? (
        <button
          type="button"
          onClick={() => setDiffOpen(true)}
          title={gutterLabel
            ? `${t("git.gutter.openDiff", { path })} · ${gutterLabel}`
            : t("git.gutter.openDiff", { path })}
          aria-label={t("git.gutter.openDiff", { path })}
          data-vsx8-gutter-button
          className="absolute right-5 bottom-4 z-20 flex items-center gap-1 rounded-md border border-border/60 bg-background/85 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground shadow-xs backdrop-blur transition-colors hover:text-foreground"
        >
          <GitCompareArrows className="size-3" aria-hidden />
          {gutterLabel ? <span>{gutterLabel}</span> : null}
        </button>
      ) : null}
      <GitFileDiffDialog
        projectId={projectId}
        path={path}
        open={diffOpen}
        onOpenChange={setDiffOpen}
      />
    </div>
  );
}
