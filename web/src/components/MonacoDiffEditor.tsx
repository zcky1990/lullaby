import { useEffect, useMemo, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
// VSX-8: impor nilai (bukan hanya tipe) supaya `loader.config({ monaco })`
// dijalankan dan kontribusi diff editor terdaftar sebelum editor dibuat.
// Modul ini hanya dipakai dari chunk lazy (MonacoViewer + GitTab), jadi
// Monaco tetap tidak masuk chunk utama.
import { ensureMonacoDiffEditor, ensureMonacoReady } from "@/lib/monaco";
import { Skeleton } from "@/components/ui/skeleton";
import { languageForPath } from "@/lib/languages";
import { EDITOR_FONT_STACKS, useTheme } from "@/components/ThemeProvider";
import { toMonacoEditorOptions, useMonacoEditorOptions } from "@/lib/monaco-settings";

export interface MonacoDiffEditorProps {
  /** Path file relatif: menentukan bahasa + nama model diff. */
  path: string;
  /** Isi sisi kiri (versi lama: HEAD / index). */
  original: string;
  /** Isi sisi kanan (versi baru: index / working tree). */
  modified: string;
  height?: string;
  /** `true` = dua kolom berdampingan (default), `false` = inline. */
  sideBySide?: boolean;
  readOnly?: boolean;
}

/** Tipe opsi `DiffEditor` dari `@monaco-editor/react` (tanpa impor tipe monaco). */
type DiffEditorOptions = NonNullable<Parameters<typeof DiffEditor>[0]["options"]>;

/** Awalan URI model supaya tidak bertabrakan dengan model editor file yang sama. */
export function diffModelPaths(path: string): { original: string; modified: string } {
  return {
    original: `git-diff/original/${path}`,
    modified: `git-diff/modified/${path}`,
  };
}

/**
 * Diff editor Monaco (side-by-side + syntax highlight) untuk tab Git dan dialog
 * diff dari editor. Dimuat lazily oleh pemakainya (`lazy(() => import(...))`).
 */
export default function MonacoDiffEditor({
  path,
  original,
  modified,
  height = "100%",
  sideBySide = true,
  readOnly = true,
}: MonacoDiffEditorProps) {
  const { resolvedEditorTheme, editorFont, editorFontSize } = useTheme();
  const editorOptions = useMonacoEditorOptions();
  const [ready, setReady] = useState(false);
  const language = languageForPath(path);
  const models = useMemo(() => diffModelPaths(path), [path]);

  // PERF-3 + VSX-8: layanan bahasa + kontribusi diff editor harus terdaftar
  // sebelum editor pertama dibuat; kegagalan memuat kontribusi tidak boleh
  // memblokir diff editor (widget-nya sendiri datang dari `editor.api`).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await ensureMonacoReady().catch(() => undefined);
      await ensureMonacoDiffEditor().catch(() => undefined);
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const options = useMemo(
    () =>
      ({
        readOnly,
        renderSideBySide: sideBySide,
        originalEditable: false,
        automaticLayout: true,
        scrollBeyondLastLine: false,
        fontFamily: EDITOR_FONT_STACKS[editorFont],
        fontSize: editorFontSize,
        scrollbar: { alwaysConsumeMouseWheel: false },
        ...toMonacoEditorOptions(editorOptions),
      }) as unknown as DiffEditorOptions,
    [readOnly, sideBySide, editorFont, editorFontSize, editorOptions],
  );

  if (!ready) {
    return <Skeleton className="w-full rounded-none" style={{ height }} />;
  }

  return (
    <DiffEditor
      height={height}
      language={language}
      original={original}
      modified={modified}
      originalModelPath={models.original}
      modifiedModelPath={models.modified}
      theme={resolvedEditorTheme}
      loading={<Skeleton className="h-full w-full rounded-none" />}
      options={options}
    />
  );
}
