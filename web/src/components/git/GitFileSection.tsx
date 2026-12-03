import { Check, Minus, Plus, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { GitFile } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface GitFileSectionProps {
  title: string;
  files: GitFile[];
  staged?: boolean;
  selected: { path: string; staged: boolean } | null;
  onSelect: (file: GitFile, staged: boolean) => void;
  /** Stage / unstage satu file (tombol hover & menu klik kanan). */
  onAction: (paths: string[]) => void;
  /** Reset (tracked) atau hapus (untracked) satu file. */
  onDiscard: (file: GitFile) => void;
  actionLabel: string;
  onAll: () => void;
}

/**
 * Satu bagian daftar file Git (Staged / Unstaged / Untracked).
 * Klik kanan pada file membuka menu SourceTree-like: stage/unstage + reset
 * perubahan (atau hapus untuk file untracked).
 */
export function GitFileSection({
  title,
  files,
  staged,
  selected,
  onSelect,
  onAction,
  onDiscard,
  actionLabel,
  onAll,
}: GitFileSectionProps) {
  const { t } = useI18n();
  if (files.length === 0) return null;
  const isStaged = Boolean(staged);

  return (
    <div className="flex flex-col border-b">
      <div className="sticky top-0 z-[1] flex items-center justify-between gap-2 bg-[var(--sidebar)] px-2 py-1.5">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          {t("git.tab.sectionTitle", { title, count: files.length })}
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          onClick={onAll}
          data-icon="inline-start"
        >
          {isStaged ? <Minus /> : <Plus />}
          {t("git.tab.actionAll", { action: actionLabel })}
        </Button>
      </div>
      {files.map((file) => {
        const active = selected?.path === file.path && selected.staged === isStaged;
        return (
          <ContextMenu key={`${file.path}:${isStaged ? "s" : "w"}`}>
            <ContextMenuTrigger asChild>
              <div
                onContextMenu={() => onSelect(file, isStaged)}
                className={cn(
                  "group flex items-center gap-1 px-1 py-0.5 text-xs hover:bg-accent/70",
                  active && "bg-accent",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(file, isStaged)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left"
                  title={file.path}
                >
                  <span
                    className={cn(
                      "w-4 shrink-0 text-center font-mono text-[10px] font-semibold",
                      file.untracked && "text-amber-600 dark:text-amber-400",
                      !file.untracked && isStaged && "text-emerald-600 dark:text-emerald-400",
                      !file.untracked && !isStaged && "text-sky-600 dark:text-sky-400",
                    )}
                  >
                    {file.status.trim() || (file.untracked ? "?" : "M")}
                  </span>
                  <span className="truncate">{file.path}</span>
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6 shrink-0 opacity-0 group-hover:opacity-100"
                  onClick={() => onAction([file.path])}
                  aria-label={`${actionLabel} ${file.path}`}
                  title={actionLabel}
                >
                  {isStaged ? <Minus /> : <Check />}
                </Button>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-52">
              <ContextMenuItem onSelect={() => onAction([file.path])}>
                {isStaged ? <Minus /> : <Check />}
                {isStaged ? t("git.tab.menuUnstageFile") : t("git.tab.menuStageFile")}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" onSelect={() => onDiscard(file)}>
                {file.untracked ? <Trash2 /> : <Undo2 />}
                {file.untracked ? t("git.tab.menuDeleteFile") : t("git.tab.menuDiscardFile")}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
    </div>
  );
}
