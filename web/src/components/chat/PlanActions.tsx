import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import { Check, CircleAlert, Eye, Hammer, Save, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { formatApiError } from "@/lib/api-error";
import {
  buildPlanMarkdown,
  PLAN_DOCS_DIR,
  planDocPath,
  planTitle,
  uniquePlanPath,
} from "@/lib/chat-plan";
import { useI18n } from "@/lib/i18n";
import { dispatchPlanBuild } from "@/lib/plan-events";
import { dispatchChangesApplied } from "@/lib/review-events";
import { cn } from "@/lib/utils";

// MarkdownView (±159 KB dengan react-markdown) tetap lazy, sama seperti di
// transkrip chat: dialog plan hanya diunduh saat pertama kali dibuka.
const MarkdownView = lazy(() => import("@/components/MarkdownView"));

type SaveState = "idle" | "saving" | "saved" | "failed";

export interface PlanActionsProps {
  /** Id entri transkrip (guard dobel klik + diagnostik event). */
  entryId: string;
  /** Project aktif; `null` = belum ada project (aksi simpan/build dimatikan). */
  projectId: string | null;
  /** Isi plan mentah (Markdown). */
  content: string;
  className?: string;
}

/**
 * Aksi untuk satu jawaban **Plan mode** (pola Cursor):
 *
 * - **Lihat plan** → dialog berisi plan penuh (tanpa scroll balik transkrip),
 * - **Build** → lanjut ke mode Build memakai plan ini sebagai konteks
 *   (`PLAN_BUILD_EVENT` ditangani `ChatSidebar`),
 * - **Simpan ke docs/plan** → arsip Markdown di `docs/plan/<stamp>-<slug>.md`,
 *   lalu tab file-nya langsung dibuka.
 *
 * Komponen ini tidak menyentuh state induk, jadi `ChatMessageItem` tetap `memo`
 * (kontrak PERF-2) dan klik di sini tidak me-render ulang pesan lain.
 */
export function PlanActions({ entryId, projectId, content, className }: PlanActionsProps) {
  const { t } = useI18n();
  const [viewOpen, setViewOpen] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const title = useMemo(() => planTitle(content), [content]);

  const handleBuild = useCallback(() => {
    if (!projectId) return;
    dispatchPlanBuild({ projectId, entryId, title, content });
    setViewOpen(false);
  }, [content, entryId, projectId, title]);

  const handleSave = useCallback(async () => {
    if (!projectId || !content.trim() || saveState === "saving") return;
    setSaveState("saving");
    setError(null);
    const now = new Date();
    try {
      // Indeks dipakai hanya untuk menghindari nama file bentrok; kalau gagal
      // dibaca, simpan tetap jalan dengan nama berbasis cap waktu.
      const index = await api.listFileIndex(projectId).catch(() => ({ files: [] as string[] }));
      const path = uniquePlanPath(planDocPath(title, now), index.files);
      await api.writeFile(projectId, path, buildPlanMarkdown(content, { title, date: now }));
      setSavedPath(path);
      setSaveState("saved");
      // Buka tab file hasil simpan (handler `CHANGES_APPLIED_EVENT` di App).
      dispatchChangesApplied([path]);
    } catch (e) {
      setSaveState("failed");
      setError(formatApiError(e));
    }
  }, [content, projectId, saveState, title]);

  const saveLabel = saveState === "saved"
    ? t("chat.plan.saved")
    : saveState === "saving"
    ? t("chat.plan.saving")
    : saveState === "failed"
    ? t("chat.plan.saveFailed")
    : t("chat.plan.save", { dir: PLAN_DOCS_DIR });

  return (
    <div className={cn("mt-1 flex flex-wrap items-center gap-1", className)}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
        aria-label={t("chat.plan.viewHint")}
        title={t("chat.plan.viewHint")}
        onClick={() => setViewOpen(true)}
      >
        <Eye className="size-3.5" />
        <span>{t("chat.plan.view")}</span>
      </Button>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-6 gap-1 px-1.5 text-[11px]"
        aria-label={t("chat.plan.buildHint")}
        title={projectId ? t("chat.plan.buildHint") : t("chat.error.pickProjectFirst")}
        disabled={!projectId || !content.trim()}
        onClick={handleBuild}
      >
        <Hammer className="size-3.5" />
        <span>{t("chat.plan.build")}</span>
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn(
          "h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground",
          saveState === "saved" && "text-emerald-600 dark:text-emerald-500",
          saveState === "failed" && "text-destructive",
        )}
        aria-label={saveLabel}
        title={savedPath ?? saveLabel}
        disabled={!projectId || !content.trim() || saveState === "saving"}
        onClick={handleSave}
      >
        {saveState === "saving"
          ? <Spinner className="size-3.5" />
          : saveState === "saved"
          ? <Check className="size-3.5" />
          : saveState === "failed"
          ? <CircleAlert className="size-3.5" />
          : <Save className="size-3.5" />}
        <span>{saveLabel}</span>
      </Button>

      {error ? (
        <span className="flex items-center gap-1 text-[11px] text-destructive" title={error}>
          <TriangleAlert className="size-3" />
          {error}
        </span>
      ) : null}

      <Dialog open={viewOpen} onOpenChange={setViewOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="pr-6 text-sm">{title}</DialogTitle>
            <DialogDescription>
              {savedPath
                ? t("chat.plan.savedTo", { path: savedPath })
                : t("chat.plan.dialogHint", { dir: PLAN_DOCS_DIR })}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto rounded-md border bg-muted/20 p-3 text-sm">
            <Suspense fallback={<Skeleton className="h-24 w-full" />}>
              <MarkdownView content={content} />
            </Suspense>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={handleSave}
              disabled={!projectId || !content.trim() || saveState === "saving"}
            >
              <Save className="size-3.5" />
              {saveLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={handleBuild}
              disabled={!projectId || !content.trim()}
            >
              <Hammer className="size-3.5" />
              {t("chat.plan.build")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
