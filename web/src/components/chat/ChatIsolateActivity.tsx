/**
 * LOCAL-67BE3F: panel **aktivitas isolate terminal** milik satu chat session.
 *
 * Kenapa panel read-only terpisah dari `TerminalPanel`:
 * - `TerminalPanel` adalah terminal interaktif milik pengguna (xterm + PTY).
 * - Isolate sesi chat adalah proses sekali-pakai milik AI; pengguna hanya
 *   *melihat* apa yang terjadi di sana. Karena itu panel ini tidak punya input,
 *   tidak memakai xterm, dan seluruh isinya dirender sebagai `<pre>` + badge
 *   (`data-readonly="true"`).
 *
 * Data datang dari dua sumber yang digabung di `lib/chat-isolate-activity.ts`:
 * snapshot REST (`GET …/terminal-commands`) saat panel dibuka, lalu event SSE
 * (`chat.terminal.command_started|output|command_finished`) untuk output live
 * tanpa refresh manual. Panel di-unmount saat ditutup, jadi langganan event dan
 * fetch ikut berhenti.
 */
import { useCallback, useEffect, useState } from "react";
import { Bot, SquareTerminal, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import {
  applyIsolateEvent,
  capOutputTail,
  commandStatusLabelKey,
  commandStatusTone,
  emptyIsolateActivity,
  formatIsolateDuration,
  formatIsolateTime,
  isolateActivityEmptyKind,
  isolateStatusLabelKey,
  MAX_DISPLAY_OUTPUT_CHARS,
  mergeIsolateSnapshot,
  type ChatIsolateActivity as Activity,
  type ChatIsolateCommand,
  type CommandStatusTone,
} from "@/lib/chat-isolate-activity";
import { fetchChatIsolateActivity } from "@/lib/chat-terminal-api";
import { useEventSubscription } from "@/lib/events-provider";
import type { StreamEvent } from "@/lib/events-registry";
import { useI18n } from "@/lib/i18n";
import type { Translator } from "@/lib/i18n";

const TONE_VARIANT: Record<CommandStatusTone, "success" | "destructive" | "outline" | "secondary"> =
  {
    success: "success",
    danger: "destructive",
    warning: "outline",
    neutral: "outline",
    running: "secondary",
  };

const TONE_CLASS: Record<CommandStatusTone, string> = {
  success: "",
  danger: "",
  warning: "border-amber-500/50 text-amber-600 dark:text-amber-400",
  neutral: "",
  running: "border-primary/40 text-primary",
};

export interface ChatIsolateActivityViewProps {
  activity: Activity;
  loading?: boolean;
  error?: string;
  t: Translator;
  onClose: () => void;
}

function EmptyState({ kind, t }: { kind: "no-session" | "no-isolate" | "no-commands"; t: Translator }) {
  const titleKey = kind === "no-session"
    ? "terminal.isolate.emptyNoSessionTitle"
    : kind === "no-isolate"
    ? "terminal.isolate.emptyNoIsolateTitle"
    : "terminal.isolate.emptyNoCommandsTitle";
  const hintKey = kind === "no-session"
    ? "terminal.isolate.emptyNoSessionHint"
    : kind === "no-isolate"
    ? "terminal.isolate.emptyNoIsolateHint"
    : "terminal.isolate.emptyNoCommandsHint";
  return (
    <div data-isolate-empty={kind} className="flex flex-1 items-center justify-center">
      <Empty className="p-6 md:p-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SquareTerminal />
          </EmptyMedia>
          <EmptyTitle className="text-sm">{t(titleKey)}</EmptyTitle>
          <EmptyDescription>{t(hintKey)}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

function CommandCard({ command, t }: { command: ChatIsolateCommand; t: Translator }) {
  const running = command.status === "running";
  const tone = commandStatusTone(command.status);
  const output = capOutputTail(command.output, MAX_DISPLAY_OUTPUT_CHARS);
  return (
    <article
      data-isolate-command={command.id}
      data-command-status={command.status}
      className="mb-2 rounded-md border bg-card/60"
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b px-2 py-1.5">
        <Badge variant={TONE_VARIANT[tone]} className={TONE_CLASS[tone]}>
          {t(commandStatusLabelKey(command.status))}
        </Badge>
        {running ? <Spinner className="size-3" /> : null}
        <code
          className="min-w-0 flex-1 truncate font-mono text-[11px]"
          title={command.command}
        >
          {command.command}
        </code>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pt-1.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Bot className="size-3" />
          {t("terminal.isolate.actorAi")}
        </span>
        <span className="tabular-nums">{formatIsolateTime(command.startedAt)}</span>
        {command.exitCode !== null
          ? <span className="tabular-nums">{t("terminal.isolate.exitCode", { code: command.exitCode })}</span>
          : null}
        {command.durationMs > 0
          ? <span className="tabular-nums">{formatIsolateDuration(command.durationMs)}</span>
          : null}
        {command.cwd
          ? <span className="min-w-0 max-w-full truncate" title={command.cwd}>{command.cwd}</span>
          : null}
      </div>
      {command.error
        ? <p className="px-2 pt-1.5 text-[11px] text-destructive">{command.error}</p>
        : null}
      <details open={running} className="px-2 pb-2 pt-1.5">
        <summary className="cursor-pointer text-[11px] text-muted-foreground">
          {t("terminal.isolate.output")}
        </summary>
        <pre
          data-isolate-output
          className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 font-mono text-[11px] leading-relaxed"
        >
          {output || (running
            ? t("terminal.isolate.runningNoOutput")
            : t("terminal.isolate.noOutput"))}
        </pre>
      </details>
      {command.truncated
        ? <p className="px-2 pb-2 text-[11px] text-amber-600 dark:text-amber-400">
          {t("terminal.isolate.truncated")}
        </p>
        : null}
    </article>
  );
}

/** Presentasional (tanpa hook) supaya bisa diuji dengan `renderToStaticMarkup`. */
export function ChatIsolateActivityView({
  activity,
  loading,
  error,
  t,
  onClose,
}: ChatIsolateActivityViewProps) {
  const empty = isolateActivityEmptyKind(activity);
  const isolate = activity.isolate;
  return (
    <section
      id="chat-isolate-activity"
      data-chat-isolate-activity
      data-readonly="true"
      aria-readonly="true"
      aria-label={t("terminal.isolate.title")}
      className="absolute inset-x-0 top-[35px] bottom-0 z-30 flex flex-col border-t bg-background/95 backdrop-blur-xl"
    >
      <header className="flex items-start justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-start gap-2">
          <SquareTerminal className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
              <span className="truncate">{t("terminal.isolate.title")}</span>
              <Badge variant="outline" className="text-[10px]">
                {t("terminal.isolate.readOnly")}
              </Badge>
              {isolate
                ? (
                  <Badge variant={isolate.status === "ready" ? "success" : "outline"}>
                    {t(isolateStatusLabelKey(isolate.status))}
                  </Badge>
                )
                : null}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {t("terminal.isolate.subtitle")}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          onClick={onClose}
          aria-label={t("terminal.isolate.close")}
          title={t("terminal.isolate.close")}
        >
          <X />
        </Button>
      </header>

      {isolate
        ? (
          <div
            data-isolate-meta
            className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5 text-[11px] text-muted-foreground"
          >
            <span className="truncate">
              {t("terminal.isolate.isolateMeta", {
                id: isolate.id,
                shell: isolate.shell || "-",
                workspace: isolate.workspace || "-",
              })}
            </span>
            <span className="tabular-nums">
              {t("terminal.isolate.commandCount", { count: activity.commands.length })}
            </span>
            {isolate.activeCommands > 0
              ? (
                <span className="tabular-nums text-primary">
                  {t("terminal.isolate.activeCommands", { count: isolate.activeCommands })}
                </span>
              )
              : null}
            {isolate.status === "terminated" && isolate.terminateReason
              ? (
                <span>
                  {t("terminal.isolate.terminated", { reason: isolate.terminateReason })}
                </span>
              )
              : null}
          </div>
        )
        : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {loading
          ? (
            <p className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
              <Spinner className="size-3" />
              {t("terminal.isolate.loading")}
            </p>
          )
          : null}
        {error
          ? (
            <p className="py-1 text-xs text-destructive">
              {t("terminal.isolate.loadFailed", { error })}
            </p>
          )
          : null}
        {empty ? <EmptyState kind={empty} t={t} /> : null}
        {activity.commands.map((command) => (
          <CommandCard key={command.id} command={command} t={t} />
        ))}
      </div>

      <footer className="flex items-start gap-1.5 border-t px-3 py-1.5 text-[11px] text-muted-foreground">
        <Bot className="mt-0.5 size-3 shrink-0" />
        <span>{t("terminal.isolate.footer")}</span>
      </footer>
    </section>
  );
}

export interface ChatIsolateActivityProps {
  projectId: string | null;
  sessionId: string | null;
  /** false = panel chat tersembunyi; event live tidak diproses. */
  enabled?: boolean;
  onClose: () => void;
}

/** Kontainer: snapshot REST saat dibuka + event SSE live untuk output berjalan. */
export function ChatIsolateActivity({
  projectId,
  sessionId,
  enabled = true,
  onClose,
}: ChatIsolateActivityProps) {
  const { t } = useI18n();
  const activeSessionId = (sessionId ?? "").trim();
  const [activity, setActivity] = useState<Activity>(() => emptyIsolateActivity(activeSessionId));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    setActivity(emptyIsolateActivity(activeSessionId));
    setError(undefined);
    if (!projectId || !activeSessionId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchChatIsolateActivity(projectId, activeSessionId)
      .then((snapshot) => {
        if (cancelled) return;
        setActivity((current) => mergeIsolateSnapshot(current, snapshot));
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError((cause as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, activeSessionId]);

  const handleEvent = useCallback((event: StreamEvent) => {
    setActivity((current) => applyIsolateEvent(current, event));
  }, []);

  const live = enabled && activeSessionId.length > 0;
  useEventSubscription("chat.terminal.command_started", handleEvent, live);
  useEventSubscription("chat.terminal.output", handleEvent, live);
  useEventSubscription("chat.terminal.command_finished", handleEvent, live);

  return (
    <ChatIsolateActivityView
      activity={activity}
      loading={loading}
      error={error}
      t={t}
      onClose={onClose}
    />
  );
}
