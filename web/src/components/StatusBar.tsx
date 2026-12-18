import { lazy, Suspense, useMemo } from "react";
import { Activity, Braces, CircleX, GitBranch, TriangleAlert } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { LspStatusEvent } from "@/lib/lsp";
import { countProblems, toggleProblemsPanel, useProblems } from "@/lib/problems";
import { setReportsDialogOpen, useReportsDialogOpen } from "@/lib/reports-dialog";
import { cn } from "@/lib/utils";

/**
 * Dialog laporan dimuat terpisah (Gelombang 1 roadmap: timeline aktivitas,
 * ringkasan harian, dan rotasi backup) supaya tidak menambah chunk utama.
 */
const ReportsDialog = lazy(() =>
  import("@/components/ReportsDialog").then((module) => ({ default: module.ReportsDialog }))
);

interface Props {
  projectName?: string;
  workspacePath?: string | null;
  activeTitle?: string;
  branch?: string;
  lspStatus?: LspStatusEvent;
  lspLanguage?: string;
}

function lspLabel(
  status: LspStatusEvent["status"],
  t: (key: string) => string,
): string | null {
  switch (status) {
    case "connecting":
      return t("status.lsp.connecting");
    case "ready":
      return t("status.lsp.ready");
    case "error":
      return t("status.lsp.error");
    default:
      return null;
  }
}

export function StatusBar({
  projectName,
  workspacePath,
  activeTitle,
  branch,
  lspStatus,
  lspLanguage,
}: Props) {
  const { t } = useI18n();
  // NEXT-13: state dialog Reports pindah ke store (`lib/reports-dialog`) supaya
  // aksi Command Palette "buka Reports" bisa membukanya.
  const reportsOpen = useReportsDialogOpen();
  const setReportsOpen = setReportsDialogOpen;
  // VSX-2: hitungan diagnostics Monaco + LSP. Store eksternal, jadi hanya
  // status bar yang ikut render — transkrip chat tidak tersentuh.
  const problems = useProblems();
  const counts = useMemo(() => countProblems(problems), [problems]);
  const lspText = lspStatus ? lspLabel(lspStatus.status, t) : null;
  const lspTitle = [lspText, lspLanguage, lspStatus?.message].filter(Boolean).join(" · ");
  const problemsTitle = t("problems.status.title", {
    errors: counts.errors,
    warnings: counts.warnings,
  });

  return (
    <footer
      data-status-bar
      className="flex h-7 shrink-0 items-center justify-between gap-4 border-t border-border/50 bg-[var(--activitybar)]/70 px-3 text-[11px] text-muted-foreground backdrop-blur-xl"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex items-center gap-1">
          <GitBranch className="size-3.5" />
          {branch || "main"}
        </span>
        <span className="truncate opacity-90">{projectName ?? t("status.noProject")}</span>
        {workspacePath ? <span className="truncate opacity-75">{workspacePath}</span> : null}
      </div>
      <div className="flex shrink-0 items-center gap-3 opacity-90">
        {activeTitle ? <span className="max-w-48 truncate">{activeTitle}</span> : null}
        {lspText ? (
          <span
            title={lspTitle}
            aria-label={lspTitle}
            className={cn(
              "inline-flex items-center",
              lspStatus?.status === "ready" && "text-emerald-600 dark:text-emerald-400",
              lspStatus?.status === "connecting" && "text-amber-600 dark:text-amber-400",
              lspStatus?.status === "error" && "text-destructive",
            )}
          >
            <Braces className="size-3.5" aria-hidden />
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => toggleProblemsPanel()}
          title={problemsTitle}
          aria-label={problemsTitle}
          data-status-problems
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CircleX
            className={cn(
              "size-3.5",
              counts.errors > 0 ? "text-destructive" : "opacity-60",
            )}
            aria-hidden
          />
          <span
            title={t("problems.status.errors", { count: counts.errors })}
            className={cn(counts.errors > 0 && "text-foreground")}
          >
            {counts.errors}
          </span>
          <TriangleAlert
            className={cn(
              "size-3.5",
              counts.warnings > 0 ? "text-amber-600 dark:text-amber-400" : "opacity-60",
            )}
            aria-hidden
          />
          <span
            title={t("problems.status.warnings", { count: counts.warnings })}
            className={cn(counts.warnings > 0 && "text-foreground")}
          >
            {counts.warnings}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setReportsOpen(true)}
          title={t("reports.open")}
          aria-label={t("reports.open")}
          aria-haspopup="dialog"
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Activity className="size-3.5" aria-hidden />
        </button>
        <span>UTF-8</span>
        <span>LF</span>
        <span>Lullaby</span>
      </div>
      {reportsOpen ? (
        <Suspense fallback={null}>
          <ReportsDialog open={reportsOpen} onOpenChange={setReportsOpen} />
        </Suspense>
      ) : null}
    </footer>
  );
}
