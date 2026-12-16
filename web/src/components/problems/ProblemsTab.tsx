import { useMemo, type ComponentType } from "react";
import { CircleX, FileCode2, Info, Lightbulb, TriangleAlert } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { useI18n } from "@/lib/i18n";
import {
  countProblems,
  groupProblems,
  useProblems,
  type ProblemSeverity,
} from "@/lib/problems";
import { cn } from "@/lib/utils";

export interface ProblemsTabProps {
  onOpenFile: (path: string, line: number) => void;
}

type SeverityIcon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const SEVERITY_ICON: Record<ProblemSeverity, SeverityIcon> = {
  error: CircleX,
  warning: TriangleAlert,
  info: Info,
  hint: Lightbulb,
};

const SEVERITY_CLASS: Record<ProblemSeverity, string> = {
  error: "text-destructive",
  warning: "text-amber-600 dark:text-amber-400",
  info: "text-sky-600 dark:text-sky-400",
  hint: "text-muted-foreground",
};

/**
 * Panel Problems (VSX-2): daftar diagnostics Monaco + LSP, dikelompokkan per
 * file. Klik satu baris = buka file di baris itu (mekanisme `line` yang sama
 * dengan Find).
 */
export function ProblemsTab({ onOpenFile }: ProblemsTabProps) {
  const { t } = useI18n();
  const problems = useProblems();
  const counts = useMemo(() => countProblems(problems), [problems]);
  const groups = useMemo(() => groupProblems(problems), [problems]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title={t("problems.title")} count={problems.length} />
      <div className="flex shrink-0 items-center gap-3 border-b px-3 py-1.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <CircleX
            className={cn(
              "size-3.5",
              counts.errors > 0 ? SEVERITY_CLASS.error : "opacity-60",
            )}
            aria-hidden
          />
          {t("problems.errors", { count: counts.errors })}
        </span>
        <span className="inline-flex items-center gap-1">
          <TriangleAlert
            className={cn(
              "size-3.5",
              counts.warnings > 0 ? SEVERITY_CLASS.warning : "opacity-60",
            )}
            aria-hidden
          />
          {t("problems.warnings", { count: counts.warnings })}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {problems.length === 0
          ? <p className="p-3 text-xs text-muted-foreground">{t("problems.empty")}</p>
          : (
            <div className="flex flex-col gap-3">
              {groups.map((group) => (
                <div key={group.path} className="flex flex-col">
                  <div className="flex items-center gap-2 px-2 py-1 text-xs font-medium">
                    <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{group.path}</span>
                    <span className="text-muted-foreground">({group.problems.length})</span>
                  </div>
                  {group.problems.map((problem, index) => {
                    const Icon = SEVERITY_ICON[problem.severity];
                    return (
                      <button
                        key={`${problem.path}:${problem.line}:${problem.column}:${index}`}
                        type="button"
                        onClick={() => onOpenFile(problem.path, problem.line)}
                        title={problem.message}
                        aria-label={t("problems.openAt", {
                          path: problem.path,
                          line: problem.line,
                          message: problem.message,
                        })}
                        className="flex items-start gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent"
                      >
                        <Icon
                          className={cn(
                            "mt-0.5 size-3.5 shrink-0",
                            SEVERITY_CLASS[problem.severity],
                          )}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1 truncate">{problem.message}</span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {problem.source ? `${problem.source} ` : ""}
                          {problem.line}:{problem.column}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
