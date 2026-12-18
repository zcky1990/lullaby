import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Command, Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import {
  api,
  type Project,
  type Role,
  type SkillInfo,
  type WorkflowSummary,
} from "@/lib/api";
import { readActiveProjectId } from "@/lib/active-project";
import { runCommand } from "@/lib/commands";
import {
  buildCommandItems,
  buildProjectItems,
  buildRoleItems,
  buildSkillItems,
  buildWorkflowItems,
  filterPaletteItems,
  type PaletteItem,
} from "@/lib/command-palette-items";
import { getKeybindingOverrides } from "@/lib/keybindings";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * NEXT-13 (LOCAL-F7E518) — Command Palette (`Cmd/Ctrl+Shift+P`).
 *
 * Implementasi (dialog + pencarian + daftar aksi). Dibungkus `CommandPalette.tsx`
 * yang lazy supaya chunk-nya tidak ikut chunk utama (pola sama dengan QuickOpen).
 *
 * Isi daftar = command statis (`COMMANDS`) + item dinamis yang diambil saat
 * palette dibuka: project, workflow, role, skill. Eksekusi lewat
 * `runCommand(id, args)` (`lib/commands.ts`) sehingga pemilik state shell tetap
 * `App.tsx` / `lib/command-actions.ts`.
 */

export interface CommandPaletteProps {
  onClose: () => void;
}

export function CommandPalette({ onClose }: CommandPaletteProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<Project[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const projectId = readActiveProjectId();
    const tasks: Promise<unknown>[] = [
      api.listProjects()
        .then((res) => {
          if (!cancelled) setProjects(res.projects);
        })
        .catch(() => {}),
      api.listRoles()
        .then((res) => {
          if (!cancelled) setRoles(res.roles);
        })
        .catch(() => {}),
    ];
    if (projectId) {
      tasks.push(
        api.listWorkflows(projectId)
          .then((res) => {
            if (!cancelled) setWorkflows(res.workflows);
          })
          .catch(() => {}),
        api.getSkills(projectId)
          .then((res) => {
            if (!cancelled) setSkills(res.skills);
          })
          .catch(() => {}),
      );
    }
    void Promise.allSettled(tasks).then(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const run = useCallback(
    async (id: string, args?: Record<string, unknown>) => {
      setError(undefined);
      try {
        await runCommand(id, args);
        onClose();
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        setError(t("palette.error", { message }));
      }
    },
    [onClose, t],
  );

  const items = useMemo<PaletteItem[]>(() => {
    const overrides = getKeybindingOverrides();
    return [
      ...buildCommandItems(t, run, overrides),
      ...buildProjectItems(t, projects, run),
      ...buildWorkflowItems(t, workflows, run),
      ...buildRoleItems(t, roles, run),
      ...buildSkillItems(t, skills, run),
    ];
  }, [projects, roles, run, skills, t, workflows]);

  const results = useMemo(() => filterPaletteItems(items, query), [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const item = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    item?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        className="top-[12%] translate-y-0 gap-0 p-0 sm:max-w-xl"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">{t("palette.title")}</DialogTitle>
        <div className="flex items-center gap-2 border-b px-3">
          <Command className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((index) => Math.min(index + 1, Math.max(results.length - 1, 0)));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((index) => Math.max(index - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                const item = results[activeIndex];
                if (item) void item.run();
              }
            }}
            placeholder={t("palette.placeholder")}
            className="h-11 w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            aria-label={t("palette.searchAria")}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">
            esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-80 overflow-y-auto py-1">
          {loading && results.length === 0
            ? (
              <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
                <Spinner />
                {t("palette.loading")}
              </div>
            )
            : results.length === 0
            ? <p className="px-3 py-3 text-xs text-muted-foreground">{t("palette.empty")}</p>
            : results.map((item, index) => (
              <button
                key={item.id}
                type="button"
                data-index={index}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => void item.run()}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs",
                  index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
                )}
              >
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{item.title}</span>
                  {item.detail
                    ? (
                      <span className="ml-2 text-xs text-muted-foreground">{item.detail}</span>
                    )
                    : null}
                </span>
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {item.category}
                </span>
                {item.chord
                  ? (
                    <kbd className="shrink-0 rounded border px-1 font-mono text-[10px] text-muted-foreground">
                      {item.chord}
                    </kbd>
                  )
                  : null}
              </button>
            ))}
        </div>

        <div className="flex items-center justify-between gap-2 border-t px-3 py-1.5 text-[10px] text-muted-foreground">
          <span className="truncate text-destructive">{error ?? ""}</span>
          <span className="shrink-0">{t("palette.hint")}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
