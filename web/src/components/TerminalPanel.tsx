import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Eraser,
  Plus,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import type { TerminalHandle, TerminalStatus } from "@/components/TerminalSession";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { api, type TerminalShell } from "@/lib/api";
import { useI18n, type Translator } from "@/lib/i18n";
import { shortSessionId } from "@/lib/terminal-attach";
import { appTerminalApi, appTerminalSettingsApi, terminalApi } from "@/lib/terminal-api";
import { cn } from "@/lib/utils";

// PERF-7: xterm.js diangkut TerminalSession, jadi modulnya dimuat saat panel
// terminal pertama kali dipakai dan bukan ikut di chunk utama.
const TerminalSession = lazy(() =>
  import("@/components/TerminalSession").then((module) => ({ default: module.TerminalSession }))
);

const HEIGHT_KEY = "rnd.terminalHeight:v1";
const MIN_HEIGHT = 140;
const SHELLS: TerminalShell[] = ["zsh", "bash"];

interface Instance {
  /** Sekaligus menjadi id sesi server (dipakai untuk reattach/kill). */
  id: string;
  title: string;
  shell: TerminalShell;
}

interface Props {
  projectId: string | null;
  open: boolean;
  onClose: () => void;
}

function readHeight(): number {
  try {
    const value = Number(localStorage.getItem(HEIGHT_KEY));
    if (Number.isFinite(value) && value >= MIN_HEIGHT) return value;
  } catch {
    // ignore
  }
  return 280;
}

function statusLabel(status: TerminalStatus | undefined, t: Translator): string {
  switch (status) {
    case "ready":
      return t("terminal.status.ready");
    case "connecting":
      return t("terminal.status.connecting");
    case "reconnecting":
      return t("terminal.status.reconnecting");
    case "error":
      return t("terminal.status.error");
    case "closed":
      return t("terminal.status.closed");
    default:
      return "";
  }
}

export function TerminalPanel({ projectId, open, onClose }: Props) {
  const { t } = useI18n();
  const [instances, setInstances] = useState<Instance[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [height, setHeight] = useState(readHeight);
  const [statuses, setStatuses] = useState<
    Record<string, { status: TerminalStatus; detail?: string }>
  >({});
  const [resizing, setResizing] = useState(false);
  const [shell, setShell] = useState<TerminalShell>("zsh");
  const [defaultReady, setDefaultReady] = useState(false);
  // Terminal milik aplikasi (tanpa project): hanya aktif bila sakelarnya on.
  const [appEnabled, setAppEnabled] = useState(false);
  const handlesRef = useRef<Map<string, TerminalHandle>>(new Map());
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  /** Tanpa project terpilih → panel memakai sesi terminal milik aplikasi. */
  const appScope = projectId === null;
  const canUseTerminal = !appScope || appEnabled;

  const addInstance = useCallback((nextShell: TerminalShell = shell) => {
    const id = crypto.randomUUID();
    setInstances((current) => {
      const sameShell = current.filter((item) => item.shell === nextShell).length;
      const title = sameShell === 0 ? nextShell : `${nextShell} ${sameShell + 1}`;
      return [...current, { id, title, shell: nextShell }];
    });
    setActiveId(id);
    setShell(nextShell);
  }, [shell]);

  /**
   * Menutup tab = benar-benar mematikan sesi di server (PTY ikut mati).
   * Menutup panel (hide) atau refresh UI tidak mematikan sesi: shell tetap
   * hidup dan bisa di-reattach, serta bisa dibaca agent.
   */
  const removeInstance = (id: string) => {
    handlesRef.current.delete(id);
    if (projectId) {
      // Kegagalan kill tidak boleh memblokir UI (sesi mungkin sudah mati).
      void terminalApi.kill(projectId, id).catch(() => undefined);
    } else {
      // Sesi aplikasi; gagal (mis. sakelar sudah mati) juga tidak fatal.
      void appTerminalApi.kill(id).catch(() => undefined);
    }
    setInstances((current) => {
      const next = current.filter((item) => item.id !== id);
      setActiveId((active) => {
        if (active !== id) return active;
        return next[next.length - 1]?.id ?? null;
      });
      return next;
    });
    setStatuses((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  useEffect(() => {
    setInstances([]);
    setActiveId(null);
    setStatuses({});
    handlesRef.current.clear();
    setDefaultReady(false);
    let cancelled = false;
    api
      .getTerminalSettings()
      .then((res) => {
        if (!cancelled) setShell(res.shell);
      })
      .catch(() => {
        // keep zsh fallback
      });
    appTerminalSettingsApi
      .get()
      .then((res) => {
        if (!cancelled) setAppEnabled(res.enabled);
      })
      .catch(() => {
        // sakelar tidak terbaca → anggap mati
        if (!cancelled) setAppEnabled(false);
      })
      .finally(() => {
        if (!cancelled) setDefaultReady(true);
      });
    return () => {
      cancelled = true;
    };
    // Catatan: sesi server sengaja TIDAK dibunuh saat project berganti.
    // Sesi tanpa penonton dibersihkan `sweepTerminalSessions` (idle 2 jam).
  }, [projectId]);

  // Sakelar bisa diubah di Global Settings saat panel sudah ter-mount, jadi
  // baca ulang tiap panel dibuka (tanpa ini panel memakai nilai basi).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    appTerminalSettingsApi
      .get()
      .then((res) => {
        if (!cancelled) setAppEnabled(res.enabled);
      })
      .catch(() => {
        // biarkan nilai terakhir
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (open && canUseTerminal && defaultReady && instances.length === 0) addInstance(shell);
  }, [open, canUseTerminal, defaultReady, instances.length, addInstance, shell]);

  useEffect(() => {
    try {
      localStorage.setItem(HEIGHT_KEY, String(height));
    } catch {
      // ignore
    }
  }, [height]);

  useEffect(() => {
    if (!activeId) return;
    tabRefs.current.get(activeId)?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [activeId]);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;
    setResizing(true);

    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        Math.max(startHeight - (moveEvent.clientY - startY), MIN_HEIGHT),
        window.innerHeight * 0.75,
      );
      setHeight(next);
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const activeStatus = activeId ? statuses[activeId] : undefined;

  return (
    <div
      className={cn(
        "flex shrink-0 flex-col border-t border-border/60 bg-[var(--terminal,var(--background))]",
        !open && "hidden",
        resizing && "select-none",
      )}
      style={{ height }}
    >
      <div
        onPointerDown={startResize}
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("terminal.panel.resize")}
        className="group relative z-10 -mb-px flex h-1.5 shrink-0 cursor-row-resize items-center justify-center"
      >
        <span
          className={cn(
            "absolute inset-x-0 top-0 h-px bg-border/80 transition-colors group-hover:bg-primary/50",
            resizing && "bg-primary",
          )}
        />
      </div>

      <div className="flex h-[35px] shrink-0 items-stretch gap-1 border-b border-border/50 bg-[var(--tabbar)] px-1">
        <div className="flex min-w-0 flex-1 items-stretch">
          <div
            className="flex shrink-0 items-center px-1.5 text-muted-foreground"
            title={appScope ? t("terminal.panel.appTitle") : t("terminal.panel.title")}
          >
            <SquareTerminal className="size-3.5 shrink-0 opacity-80" aria-hidden />
            <span className="sr-only">{t("terminal.panel.title")}</span>
          </div>

          <div
            role="tablist"
            aria-label={t("terminal.panel.title")}
            className="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {instances.map((instance) => {
              const status = statuses[instance.id]?.status;
              const selected = instance.id === activeId;
              const label = statusLabel(status, t);
              return (
                <div
                  key={instance.id}
                  className="group relative flex h-full shrink-0 items-center gap-1 px-2.5 text-xs"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    ref={(node) => {
                      if (node) tabRefs.current.set(instance.id, node);
                      else tabRefs.current.delete(instance.id);
                    }}
                    onClick={() => setActiveId(instance.id)}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                      event.preventDefault();
                      const index = instances.findIndex((item) => item.id === instance.id);
                      if (index < 0) return;
                      const delta = event.key === "ArrowRight" ? 1 : -1;
                      const next = instances[(index + delta + instances.length) % instances.length];
                      if (!next) return;
                      setActiveId(next.id);
                      requestAnimationFrame(() => tabRefs.current.get(next.id)?.focus());
                    }}
                    className={cn(
                      "relative flex h-full max-w-44 items-center gap-1.5 outline-none",
                      "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-transparent",
                      selected
                        ? "text-foreground after:border-primary"
                        : "text-muted-foreground hover:text-foreground/90",
                    )}
                    title={t("terminal.panel.sessionTitle", {
                      title: instance.title,
                      id: shortSessionId(instance.id),
                    })}
                  >
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        status === "ready" && "bg-emerald-500",
                        status === "error" && "bg-destructive",
                        status === "closed" && "bg-muted-foreground/70",
                        (!status || status === "connecting" || status === "reconnecting") &&
                          "animate-pulse bg-amber-500",
                      )}
                      title={label || undefined}
                    />
                    <span className="truncate font-mono text-[12px] leading-none">
                      {instance.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => removeInstance(instance.id)}
                    aria-label={t("terminal.panel.closeTab", { title: instance.title })}
                    className={cn(
                      "rounded-sm p-0.5 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground",
                      selected
                        ? "opacity-70"
                        : "opacity-0 group-hover:opacity-70 focus-visible:opacity-70",
                    )}
                  >
                    <X className="size-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center pr-0.5">
            <Button
              size="icon"
              variant="ghost"
              className="size-7 text-muted-foreground hover:text-foreground"
              onClick={() => addInstance(shell)}
              aria-label={t("terminal.panel.newSession")}
              title={t("terminal.panel.newSessionTitle", { shell })}
              disabled={!canUseTerminal}
            >
              <Plus className="size-3.5" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 text-muted-foreground hover:text-foreground"
                  aria-label={t("terminal.panel.shellLabel")}
                  title={t("terminal.panel.shellLabel")}
                  disabled={!canUseTerminal}
                >
                  <ChevronDown className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-40">
                <DropdownMenuLabel className="text-[11px] text-muted-foreground">
                  {t("terminal.panel.shellLabel")}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {SHELLS.map((item) => (
                  <DropdownMenuItem
                    key={item}
                    className="font-mono text-xs"
                    onSelect={() => addInstance(item)}
                  >
                    {t("terminal.panel.newWithShell", { shell: item })}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 px-0.5">
          {activeStatus?.detail
            ? (
              <span
                className="mr-1 hidden max-w-56 truncate font-mono text-[11px] text-muted-foreground/80 md:inline"
                title={activeStatus.detail}
              >
                {activeStatus.detail.replace(/^\/Users\/[^/]+/, "~")}
              </span>
            )
            : null}
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-muted-foreground hover:text-foreground"
            disabled={!activeId}
            onClick={() => activeId && handlesRef.current.get(activeId)?.clear()}
            aria-label={t("terminal.panel.clearSession")}
            title={t("terminal.panel.clear")}
          >
            <Eraser className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-muted-foreground hover:text-foreground"
            disabled={!activeId}
            onClick={() => activeId && removeInstance(activeId)}
            aria-label={t("terminal.panel.killSession")}
            title={t("terminal.panel.killSession")}
          >
            <Trash2 className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-muted-foreground hover:text-foreground"
            onClick={onClose}
            aria-label={t("terminal.panel.hideSession")}
            title={t("terminal.panel.hide")}
          >
            <ChevronDown className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 bg-[var(--terminal,var(--background))]">
        {!canUseTerminal ? (
          <Empty className="h-full border-0 p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SquareTerminal />
              </EmptyMedia>
              <EmptyTitle>{t("terminal.panel.noProject")}</EmptyTitle>
              <EmptyDescription>{t("terminal.panel.noProjectHint")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : instances.length === 0 ? (
          <Empty className="h-full border-0 p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Plus />
              </EmptyMedia>
              <EmptyTitle>{t("terminal.panel.empty")}</EmptyTitle>
              <EmptyDescription>{t("terminal.panel.emptyHint")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="relative h-full w-full">
            {instances.map((instance) => {
              const status = statuses[instance.id]?.status;
              const selected = instance.id === activeId;
              return (
                <div
                  key={instance.id}
                  className={cn(
                    "absolute inset-0 h-full w-full",
                    !selected && "invisible pointer-events-none",
                  )}
                  aria-hidden={!selected}
                >
                  {status === "connecting" && selected ? (
                    <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center">
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-popover/95 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm">
                        <Spinner className="size-3" />
                        {t("terminal.panel.connecting")}
                      </span>
                    </div>
                  ) : null}
                  {status === "reconnecting" && selected ? (
                    <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center">
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-popover/95 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm">
                        <Spinner className="size-3" />
                        {t("terminal.panel.reconnecting")}
                      </span>
                    </div>
                  ) : null}
                  {status === "error" && selected ? (
                    <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center">
                      <span className="inline-flex max-w-[90%] items-center truncate rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1 text-[11px] text-destructive shadow-sm">
                        {statuses[instance.id]?.detail || t("terminal.panel.error")}
                      </span>
                    </div>
                  ) : null}
                  <Suspense fallback={<div className="h-full w-full" />}>
                    <TerminalSession
                      projectId={projectId ?? ""}
                      sessionId={instance.id}
                      shell={instance.shell}
                      active={open && selected}
                      onReady={(handle) => handlesRef.current.set(instance.id, handle)}
                      onStatus={(next, detail) =>
                        setStatuses((current) => ({
                          ...current,
                          [instance.id]: { status: next, detail },
                        }))}
                    />
                  </Suspense>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
