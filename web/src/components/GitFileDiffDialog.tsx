import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import MonacoDiffEditor from "@/components/MonacoDiffEditor";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

export interface GitFileDiffDialogProps {
  projectId: string | null;
  /** Path file relatif terhadap workspace. */
  path: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "empty" }
  | { status: "ready"; original: string; modified: string };

/**
 * VSX-8 (LOCAL-EC43A3) — diff dua kolom untuk file yang sedang dibuka di editor.
 *
 * Dipicu tombol kecil di pojok editor (muncul hanya bila file punya perubahan
 * menurut `git diff`). Isi kedua sisi diambil dari `/git/file-view` supaya
 * diff editor Monaco bisa menampilkan seluruh file dengan syntax highlight.
 * Modul ini ikut chunk lazy `MonacoViewer`.
 */
export function GitFileDiffDialog({
  projectId,
  path,
  open,
  onOpenChange,
}: GitFileDiffDialogProps) {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    if (!open || !projectId || !path) return;
    let cancelled = false;
    setState({ status: "loading" });
    api
      .gitFileView(projectId, path, false)
      .then((res) => {
        if (cancelled) return;
        if (res.binary || res.truncated) {
          setState({ status: "error", message: t("git.tab.diffEditorFallback") });
          return;
        }
        if (res.original === res.modified) {
          setState({ status: "empty" });
          return;
        }
        setState({ status: "ready", original: res.original, modified: res.modified });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: "error", message: (error as Error).message });
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId, path, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[80vh] max-w-[min(1400px,92vw)] flex-col gap-2 sm:max-w-[min(1400px,92vw)]">
        <DialogHeader>
          <DialogTitle>{t("git.gutter.dialogTitle")}</DialogTitle>
          <DialogDescription>
            {t("git.gutter.dialogDescription", { path })}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
          {state.status === "loading" ? (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              {t("git.gutter.dialogLoading")}
            </div>
          ) : state.status === "error" ? (
            <p className="p-4 text-xs text-destructive">{state.message}</p>
          ) : state.status === "empty" ? (
            <p className="p-4 text-xs text-muted-foreground">
              {t("git.gutter.dialogEmpty")}
            </p>
          ) : (
            <MonacoDiffEditor
              path={path}
              original={state.original}
              modified={state.modified}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default GitFileDiffDialog;
