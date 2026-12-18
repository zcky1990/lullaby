import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
// NEXT-5 (LOCAL-C20B45): widget inline AI edit (`Cmd/Ctrl+K`) + Quick Fix
// Problems. Perubahan hasil AI masuk antrean Review (`api.chatChangeAll`),
// bukan ditulis langsung ke disk.
import { InlineAiEditWidget, type InlineAiEditPhase } from "@/components/InlineAiEditWidget";
import { api } from "@/lib/api";
import { dispatchChangesApplied } from "@/lib/review-events";
import {
  consumeInlineQuickFix,
  decideInlineEditApply,
  inlineEditDiffLines,
  inlineEditSummary,
  subscribeInlineQuickFix,
  type InlineDiffLine,
  type InlineQuickFixRequest,
} from "@/lib/inline-ai-edit";
import { requestInlineEdit, type InlineEditResponse } from "@/lib/inline-edit-api";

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

interface InlineEditState {
  phase: InlineAiEditPhase;
  /** Rentang baris (1-based, inklusif) yang diganti AI. */
  range: { startLine: number; endLine: number };
  instruction: string;
  /** true = instruksi lanjutan untuk percobaan sebelumnya. */
  followUp: boolean;
  /** Diff sementara dari hunk Review (belum ada yang ditulis ke disk). */
  diff: InlineDiffLine[];
  summary?: string;
  error?: string;
  busy?: boolean;
  pending?: InlineEditResponse;
  attempt?: { instruction: string; replacement: string };
  anchor: { top: number; left: number };
}

/** Posisi widget di atas baris target (relatif ke pembungkus editor). */
function inlineEditAnchor(
  editor: MonacoEditor.IStandaloneCodeEditor,
  startLine: number,
): { top: number; left: number } {
  const info = editor.getLayoutInfo();
  const visible = editor.getScrolledVisiblePosition({ lineNumber: startLine, column: 1 });
  const top = Math.max(4, Math.min((visible?.top ?? 0) + 26, Math.max(4, info.height - 190)));
  const left = Math.max(8, Math.min(visible?.left ?? 8, Math.max(8, info.width - 340)));
  return { top, left };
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

  // NEXT-5: widget inline AI edit (`Cmd/Ctrl+K` / Quick Fix panel Problems).
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null);
  const inlineEditRef = useRef<InlineEditState | null>(null);
  inlineEditRef.current = inlineEdit;
  const inlineEditDisposeRef = useRef<{ dispose(): void } | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const inlineOpen = inlineEdit !== null;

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

  /**
   * NEXT-5: buka widget inline AI edit. Rentang default = seleksi aktif (kursor
   * tanpa seleksi = barisnya sendiri); Quick Fix panel Problems mengoper rentang
   * + instruksi eksplisit lewat `lib/inline-ai-edit`.
   */
  const openInlineEdit = useCallback(
    (
      options: {
        range?: { startLine: number; endLine: number };
        instruction?: string;
      } = {},
    ) => {
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (!editor || !model) return;
      const selection = editor.getSelection();
      const startLine = options.range?.startLine ?? selection?.startLineNumber ?? 1;
      const endLine = options.range?.endLine ?? selection?.endLineNumber ?? startLine;
      const range = {
        startLine: Math.min(startLine, model.getLineCount()),
        endLine: Math.min(Math.max(endLine, startLine), model.getLineCount()),
      };
      editor.revealLineInCenterIfOutsideViewport(range.startLine);
      setInlineEdit({
        phase: "input",
        range,
        instruction: options.instruction ?? "",
        followUp: false,
        diff: [],
        anchor: inlineEditAnchor(editor, range.startLine),
      });
      requestAnimationFrame(() => {
        document.querySelector<HTMLInputElement>("[data-inline-ai-edit-input]")?.focus();
      });
    },
    [],
  );

  /** Minta edit ke server (belum menulis apa pun) lalu tampilkan diff sementara. */
  const submitInlineEdit = useCallback(async () => {
    const state = inlineEditRef.current;
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!state || !editor || !model) return;
    const instruction = state.instruction.trim();
    if (!instruction) return;
    const projectId = lspRef.current?.projectId ?? readActiveProjectId();
    if (!projectId) {
      setInlineEdit({ ...state, error: tRef.current("review.inline.error.noProject") });
      return;
    }
    const followUp = state.followUp && state.attempt ? state.attempt : undefined;
    setInlineEdit({ ...state, phase: "loading", busy: true, error: undefined });
    if (state.pending) {
      // Follow-up: buang pending change sebelumnya supaya antrean Review bersih.
      await api.chatChangeAll({ runId: state.pending.runId, accept: false }).catch(() => undefined);
    }
    try {
      const response = await requestInlineEdit(projectId, {
        path,
        instruction,
        startLine: state.range.startLine,
        endLine: state.range.endLine,
        content: model.getValue(),
        ...(followUp ? { followUp } : {}),
      });
      setInlineEdit({
        ...state,
        phase: "diff",
        busy: false,
        instruction: "",
        error: undefined,
        pending: response,
        attempt: { instruction, replacement: response.replacement },
        diff: inlineEditDiffLines(response.hunks),
        summary: inlineEditSummary(response.added, response.removed),
      });
    } catch (error) {
      setInlineEdit({
        ...state,
        phase: "input",
        busy: false,
        error: (error as Error).message,
      });
    }
  }, [path]);

  /**
   * Accept: perubahan di-approve lewat API Review (`chatChangeAll`) — server
   * yang menulis file — lalu buffer Monaco disamakan (kalau belum tersinkron
   * oleh auto-reload VSX-3).
   */
  const acceptInlineEdit = useCallback(async () => {
    const state = inlineEditRef.current;
    const editor = editorRef.current;
    const pending = state?.pending;
    if (!state || !editor || !pending) return;
    setInlineEdit({ ...state, busy: true, error: undefined });
    try {
      const response = await api.chatChangeAll({ runId: pending.runId, accept: true });
      if (response.status === "error") {
        setInlineEdit({ ...state, busy: false, error: response.error });
        return;
      }
    } catch (error) {
      setInlineEdit({ ...state, busy: false, error: (error as Error).message });
      return;
    }
    const model = editor.getModel();
    if (model) {
      const decision = decideInlineEditApply({
        current: model.getValue(),
        before: pending.before,
        after: pending.after,
      });
      if (decision === "apply") {
        const endLine = Math.min(pending.endLine, model.getLineCount());
        const startLine = Math.min(pending.startLine, endLine);
        editor.pushUndoStop();
        editor.executeEdits("lullaby.inline-ai-edit", [{
          range: {
            startLineNumber: startLine,
            startColumn: 1,
            endLineNumber: endLine,
            endColumn: model.getLineMaxColumn(endLine),
          },
          text: pending.replacement,
          forceMoveMarkers: true,
        }]);
        editor.pushUndoStop();
      }
    }
    // Sama seperti Review chat: shell me-reload tab dari disk (isi + baseline
    // dirty ikut sinkron, jadi penanda "belum disimpan" hilang).
    dispatchChangesApplied([path]);
    setInlineEdit(null);
  }, [path]);

  /** Reject / tutup: pending change ditolak di Review, buffer tidak disentuh. */
  const rejectInlineEdit = useCallback(async () => {
    const pending = inlineEditRef.current?.pending;
    setInlineEdit(null);
    if (!pending) return;
    await api.chatChangeAll({ runId: pending.runId, accept: false }).catch(() => undefined);
  }, []);

  const followUpInlineEdit = useCallback(() => {
    setInlineEdit((state) =>
      state ? { ...state, phase: "input", followUp: true, instruction: "" } : state
    );
    requestAnimationFrame(() => {
      document.querySelector<HTMLInputElement>("[data-inline-ai-edit-input]")?.focus();
    });
  }, []);

  /** `Cmd/Ctrl+K` → widget inline edit (aksi ini menggantikan chord bawaan). */
  useEffect(() => {
    if (!editorReady) return;
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    if (!editor || !monacoApi) return;
    inlineEditDisposeRef.current?.dispose();
    inlineEditDisposeRef.current = editor.addAction({
      id: "lullaby.inlineAiEdit",
      label: tRef.current("review.inline.action.open"),
      keybindings: [monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.KeyK],
      contextMenuGroupId: "1_modification",
      run: () => {
        openInlineEdit();
      },
    });
    // Monaco memakai `Ctrl+K` sebagai prefiks chord (mis. `Ctrl+K Ctrl+C`), jadi
    // listener capture di DOM editor menjamin shortcut tetap membuka widget.
    const dom = editor.getDomNode();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      event.stopPropagation();
      openInlineEdit();
    };
    dom?.addEventListener("keydown", onKeyDown, true);
    return () => {
      dom?.removeEventListener("keydown", onKeyDown, true);
      inlineEditDisposeRef.current?.dispose();
      inlineEditDisposeRef.current = null;
    };
  }, [editorReady, openInlineEdit]);

  /** Quick Fix dari panel Problems: buka widget untuk file + baris masalah itu. */
  useEffect(() => {
    if (!editorReady) return;
    const handle = (request: InlineQuickFixRequest) => {
      if (request.path !== path) return;
      const pending = consumeInlineQuickFix(request.path);
      if (!pending) return;
      openInlineEdit({
        range: { startLine: pending.line, endLine: pending.endLine ?? pending.line },
        instruction: pending.instruction,
      });
    };
    const pending = consumeInlineQuickFix(path);
    if (pending) {
      openInlineEdit({
        range: { startLine: pending.line, endLine: pending.endLine ?? pending.line },
        instruction: pending.instruction,
      });
    }
    return subscribeInlineQuickFix(handle);
  }, [editorReady, path, openInlineEdit]);

  /** Widget ikut posisi baris saat editor di-scroll selama widget terbuka. */
  useEffect(() => {
    if (!editorReady || !inlineOpen) return;
    const editor = editorRef.current;
    if (!editor) return;
    const subscription = editor.onDidScrollChange(() => {
      const range = inlineEditRef.current?.range;
      if (!range) return;
      setInlineEdit((state) =>
        state ? { ...state, anchor: inlineEditAnchor(editor, range.startLine) } : state
      );
    });
    return () => subscription.dispose();
  }, [editorReady, inlineOpen]);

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
      {inlineEdit
        ? (
          <InlineAiEditWidget
            path={path}
            range={inlineEdit.range}
            phase={inlineEdit.phase}
            instruction={inlineEdit.instruction}
            onInstructionChange={(value) =>
              setInlineEdit((state) => (state ? { ...state, instruction: value } : state))}
            onSubmit={() => void submitInlineEdit()}
            onAccept={() => void acceptInlineEdit()}
            onReject={() => void rejectInlineEdit()}
            onFollowUp={followUpInlineEdit}
            onClose={() => void rejectInlineEdit()}
            diff={inlineEdit.diff}
            summary={inlineEdit.summary}
            error={inlineEdit.error}
            busy={inlineEdit.busy}
            followUpMode={inlineEdit.followUp}
            style={{ top: inlineEdit.anchor.top, left: inlineEdit.anchor.left }}
          />
        )
        : null}
    </div>
  );
}
