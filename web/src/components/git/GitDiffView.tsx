import { useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { parseUnifiedDiff } from "@/lib/git-hunks";
import { cn } from "@/lib/utils";

export interface GitHunkAction {
  label: string;
  icon: ReactNode;
  variant?: "destructive";
  /** `hunk` = index hunk pada patch yang sedang ditampilkan. */
  run: (hunk: number) => void;
}

export interface GitDiffViewProps {
  diff: string;
  /** Aksi partial staging per hunk; kosong = hanya baca. */
  actions?: GitHunkAction[];
  /** Index hunk yang sedang diproses (spinner + disabled). */
  busyHunk?: number | null;
}

/**
 * Render patch unified diff. Selain baris berwarna, hunk bisa diberi aksi
 * (stage / unstage / discard) seperti SourceTree — tombol muncul saat hover
 * header hunk supaya tampilan tetap bersih.
 */
export function GitDiffView({ diff, actions = [], busyHunk = null }: GitDiffViewProps) {
  const parsed = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const showActions = actions.length > 0 && parsed.partialAllowed;

  if (parsed.hunks.length === 0) {
    return (
      <div className="bg-background py-1 font-mono text-[11px] leading-4">
        {diff.split("\n").map((line, index) => <DiffLine key={index} line={line} />)}
      </div>
    );
  }

  return (
    <div className="bg-background py-1 font-mono text-[11px] leading-4">
      {parsed.header.map((line, index) => <DiffLine key={`header-${index}`} line={line} />)}
      {parsed.hunks.map((hunk) => (
        <div key={hunk.index} className="group/hunk">
          <div className="flex items-center gap-1 bg-sky-500/10 px-2 py-0.5">
            <span className="min-w-0 flex-1 truncate text-sky-600 dark:text-sky-400">
              {hunk.header}
            </span>
            {showActions
              ? actions.map((action) => (
                <Button
                  key={action.label}
                  size="sm"
                  variant="ghost"
                  className={cn(
                    "h-5 shrink-0 px-1.5 text-[10px] opacity-0 group-hover/hunk:opacity-100 focus-visible:opacity-100",
                    action.variant === "destructive" && "text-destructive",
                  )}
                  disabled={busyHunk === hunk.index}
                  onClick={() => action.run(hunk.index)}
                  title={action.label}
                  aria-label={`${action.label} ${hunk.header}`}
                >
                  {busyHunk === hunk.index ? <Spinner /> : action.icon}
                  {action.label}
                </Button>
              ))
              : null}
          </div>
          {hunk.lines.map((line, index) => <DiffLine key={index} line={line} />)}
        </div>
      ))}
    </div>
  );
}

function DiffLine({ line }: { line: string }) {
  const added = line.startsWith("+") && !line.startsWith("+++");
  const removed = line.startsWith("-") && !line.startsWith("---");
  const hunkHeader = line.startsWith("@@");
  return (
    <div
      className={cn(
        "flex whitespace-pre-wrap break-all px-2",
        added && "bg-emerald-500/10",
        removed && "bg-red-500/10",
        hunkHeader && "bg-sky-500/10",
        line.startsWith("diff ") && "mt-2 bg-muted/40 font-semibold",
      )}
    >
      <span className="w-5 shrink-0 text-center text-muted-foreground/60 select-none">
        {added ? "+" : removed ? "-" : ""}
      </span>
      <span
        className={cn(
          added && "text-emerald-600 dark:text-emerald-400",
          removed && "text-red-600 dark:text-red-400",
          hunkHeader && "text-sky-600 dark:text-sky-400",
          !added && !removed && !hunkHeader && "text-muted-foreground",
        )}
      >
        {added || removed ? line.slice(1) : line}
      </span>
    </div>
  );
}
