import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  FileCode2,
  MinusCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Terminal,
} from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api, type TestRunnerInfo, type TestRunState } from "@/lib/api";
import { dispatchAutoBuild } from "@/lib/auto-build-events";
import { requestChatOpen } from "@/lib/chat-drag";
import { useEventSubscription } from "@/lib/events-provider";
import { useI18n } from "@/lib/i18n";
import { requestOpenProblem } from "@/lib/problems";
import {
  buildFixAllTestsPrompt,
  buildFixTestPrompt,
  failedTestFiles,
  parseTestOutput,
  type TestFailure,
  type TestFileResult,
} from "@/lib/tests-parse";
import { cn } from "@/lib/utils";

/**
 * Panel **Tests** (NEXT-14 · LOCAL-94755A) — Test Explorer.
 *
 * Runner dideteksi server (`src/server/tests/detect.ts`); panel menjalankan
 * test lewat `POST /tests/run`, mengikuti output lewat SSE `tests.output` /
 * `tests.finished`, lalu mem-parse hasilnya per file di klien
 * (`lib/tests-parse.ts` — diuji vitest terpisah).
 *
 * Tombol **Fix with AI** memakai jalur Build chat yang sudah ada
 * (`requestChatOpen` + `dispatchAutoBuild`), sama seperti aksi AI di PR Inbox.
 */
export interface TestsPanelProps {
  projectId: string | null;
}

const OUTPUT_FLUSH_MS = 120;

export function TestsPanel({ projectId }: TestsPanelProps) {
  const { t } = useI18n();
  const [runners, setRunners] = useState<TestRunnerInfo[]>([]);
  const [runnerId, setRunnerId] = useState("");
  const [run, setRun] = useState<TestRunState | null>(null);
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showOutput, setShowOutput] = useState(false);

  const outputRef = useRef("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runIdRef = useRef<string | null>(null);
  runIdRef.current = run?.id ?? null;

  const flushOutput = useCallback(() => {
    flushTimerRef.current = null;
    setOutput(outputRef.current);
  }, []);

  const appendOutput = useCallback((chunk: string) => {
    outputRef.current += chunk;
    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = setTimeout(flushOutput, OUTPUT_FLUSH_MS);
  }, [flushOutput]);

  useEffect(
    () => () => {
      if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    },
    [],
  );

  const load = useCallback(async () => {
    if (!projectId) {
      setRunners([]);
      setRun(null);
      setOutput("");
      outputRef.current = "";
      setRunning(false);
      return;
    }
    setLoading(true);
    setError(undefined);
    try {
      const res = await api.testsState(projectId);
      setRunners(res.runners);
      setRun(res.run);
      outputRef.current = res.run?.output ?? "";
      setOutput(res.run?.output ?? "");
      setRunning(res.running);
      const lastRunnerId = res.run?.runnerId ?? "";
      setRunnerId((current) => {
        if (current && res.runners.some((runner) => runner.id === current)) return current;
        if (lastRunnerId && res.runners.some((runner) => runner.id === lastRunnerId)) {
          return lastRunnerId;
        }
        return res.runners[0]?.id ?? "";
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setExpanded({});
    setNotice(undefined);
    void load();
  }, [load]);

  useEventSubscription("tests.output", (event) => {
    const payload = event.payload as
      | { projectId?: string; runId?: string; chunk?: string }
      | undefined;
    if (!payload?.chunk || !projectId || payload.projectId !== projectId) return;
    if (runIdRef.current && payload.runId && payload.runId !== runIdRef.current) return;
    appendOutput(payload.chunk);
  });

  useEventSubscription("tests.finished", (event) => {
    const payload = event.payload as
      | { projectId?: string; runId?: string; status?: string }
      | undefined;
    if (!payload || !projectId || payload.projectId !== projectId) return;
    if (runIdRef.current && payload.runId && payload.runId !== runIdRef.current) return;
    setRunning(false);
    if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current);
    flushTimerRef.current = null;
    setOutput(outputRef.current);
    void load();
  });

  const selectedRunner = useMemo(
    () => runners.find((runner) => runner.id === runnerId) ?? runners[0] ?? null,
    [runners, runnerId],
  );

  const parsed = useMemo(() => parseTestOutput(output, run?.kind), [output, run?.kind]);
  const failedFiles = useMemo(() => failedTestFiles(parsed), [parsed]);

  const startRun = useCallback(
    async (files?: string[]) => {
      if (!projectId || busy || running) return;
      setBusy(true);
      setError(undefined);
      setNotice(undefined);
      try {
        const res = await api.runTests(projectId, {
          runnerId: selectedRunner?.id,
          files,
        });
        setRunners(res.runners);
        setRun(res.run);
        outputRef.current = "";
        setOutput("");
        setExpanded({});
        setRunning(true);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [projectId, busy, running, selectedRunner],
  );

  const stopRun = useCallback(async () => {
    if (!projectId || !running) return;
    try {
      await api.cancelTests(projectId);
      setNotice(t("tests.stopped"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId, running, t]);

  const fixWithAi = useCallback(
    (file: string, failures: TestFailure[]) => {
      if (!projectId) return;
      requestChatOpen();
      dispatchAutoBuild({
        projectId,
        key: `TEST ${file}`,
        summary: file,
        prompt: buildFixTestPrompt({
          file,
          failures,
          runner: run?.runnerLabel,
          command: run?.command,
        }),
      });
      setNotice(t("tests.fixAi.started"));
    },
    [projectId, run, t],
  );

  const fixAllWithAi = useCallback(() => {
    if (!projectId) return;
    const entries = parsed.files
      .filter((file) => file.status === "failed")
      .map((file) => ({ file: file.path, failures: file.failures }));
    if (entries.length === 0) return;
    requestChatOpen();
    dispatchAutoBuild({
      projectId,
      key: `TEST ${entries[0].file}`,
      summary: entries.length === 1 ? entries[0].file : `${entries.length} failed test files`,
      prompt: buildFixAllTestsPrompt({
        files: entries,
        runner: run?.runnerLabel,
        command: run?.command,
      }),
    });
    setNotice(t("tests.fixAi.started"));
  }, [projectId, parsed, run, t]);

  const toggleFile = (path: string) => {
    setExpanded((current) => ({ ...current, [path]: !current[path] }));
  };

  if (!projectId) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
        {t("tests.noProject")}
      </div>
    );
  }

  const totals = parsed.totals;

  return (
    <div className="flex h-full min-h-0 flex-col" data-tests-panel>
      <div className="flex shrink-0 items-center justify-between pr-2">
        <PanelHeader title={t("tests.title")} count={totals.files} />
        <Button
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          onClick={() => void load()}
          disabled={loading || running}
          aria-label={t("tests.refresh")}
          title={t("tests.refresh")}
        >
          {loading ? <Spinner /> : <RefreshCw />}
        </Button>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 pb-2">
        <Select
          value={selectedRunner?.id ?? ""}
          onValueChange={setRunnerId}
          disabled={runners.length === 0 || running}
        >
          <SelectTrigger
            size="sm"
            className="h-7 min-w-0 flex-1 text-xs"
            aria-label={t("tests.runner")}
          >
            <SelectValue placeholder={t("tests.runner")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {runners.map((runner) => (
                <SelectItem key={runner.id} value={runner.id} className="text-xs">
                  <span className="truncate">{runner.label}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {running
          ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => void stopRun()}
              data-icon="inline-start"
              title={t("tests.stop")}
            >
              <Square />
              {t("tests.stop")}
            </Button>
          )
          : (
            <Button
              size="sm"
              className="h-7 text-xs"
              disabled={!selectedRunner || busy}
              onClick={() => void startRun()}
              data-icon="inline-start"
              title={t("tests.runAll")}
            >
              {busy ? <Spinner /> : <Play />}
              {t("tests.runAllShort")}
            </Button>
          )}

        {!running && failedFiles.length > 0
          ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={!selectedRunner || busy}
              onClick={() => void startRun(failedFiles)}
              data-icon="inline-start"
              title={t("tests.runFailed")}
            >
              <RotateCcw />
              {t("tests.runFailedShort")}
            </Button>
          )
          : null}
      </div>

      {selectedRunner
        ? (
          <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
            <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
              {run?.command ?? selectedRunner.label}
            </span>
            {run
              ? (
                <Badge
                  variant={run.status === "passed"
                    ? "secondary"
                    : run.status === "failed" || run.status === "error"
                    ? "destructive"
                    : "outline"}
                  className="h-5 shrink-0 text-[10px]"
                >
                  {t(`tests.status.${run.status}`)}
                </Badge>
              )
              : null}
          </div>
        )
        : null}

      {error ? <p className="shrink-0 px-3 py-1.5 text-xs text-destructive">{error}</p> : null}
      {notice
        ? <p className="shrink-0 px-3 py-1.5 text-xs text-muted-foreground">{notice}</p>
        : null}

      {runners.length === 0 && !loading
        ? (
          <p className="p-4 text-xs text-muted-foreground">{t("tests.noRunner")}</p>
        )
        : (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-3 py-1.5 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <CircleCheck
                  className={cn(
                    "size-3.5",
                    totals.passed > 0 ? "text-emerald-600 dark:text-emerald-400" : "opacity-60",
                  )}
                  aria-hidden
                />
                {t("tests.totals.passed", { count: totals.passed })}
              </span>
              <span className="inline-flex items-center gap-1">
                <CircleX
                  className={cn("size-3.5", totals.failed > 0 ? "text-destructive" : "opacity-60")}
                  aria-hidden
                />
                {t("tests.totals.failed", { count: totals.failed })}
              </span>
              <span className="inline-flex items-center gap-1">
                <MinusCircle className="size-3.5 opacity-60" aria-hidden />
                {t("tests.totals.skipped", { count: totals.skipped })}
              </span>
              {totals.durationMs !== undefined
                ? (
                  <span className="ml-auto font-mono text-[10px]">
                    {formatDuration(totals.durationMs)}
                  </span>
                )
                : null}
              {failedFiles.length > 0 && !running
                ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-6 px-2 text-[11px]"
                    onClick={fixAllWithAi}
                    data-icon="inline-start"
                    title={t("tests.fixAiAll")}
                  >
                    <Bot />
                    {t("tests.fixAiAllShort")}
                  </Button>
                )
                : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              {running && parsed.files.length === 0
                ? (
                  <div className="flex items-center gap-2 p-2 text-xs text-muted-foreground">
                    <Spinner />
                    {t("tests.running")}
                  </div>
                )
                : parsed.files.length === 0
                ? <p className="p-2 text-xs text-muted-foreground">{t("tests.idle")}</p>
                : (
                  <div className="flex flex-col gap-1">
                    {parsed.files.map((file) => (
                      <FileResultRow
                        key={file.path}
                        file={file}
                        open={!!expanded[file.path]}
                        runDisabled={running || busy || !selectedRunner}
                        onToggle={() => toggleFile(file.path)}
                        onOpen={(path, line) => requestOpenProblem({ path, line })}
                        onRunFile={() => void startRun([file.path])}
                        onFix={(failure) => fixWithAi(file.path, [failure])}
                        onFixFile={() => fixWithAi(file.path, file.failures)}
                      />
                    ))}
                  </div>
                )}

              {parsed.errors.length > 0
                ? (
                  <div className="mt-2 rounded-md border border-destructive/40 bg-destructive/5 p-2">
                    <p className="text-[11px] font-medium text-destructive">
                      {t("tests.errors.title")}
                    </p>
                    {parsed.errors.map((item) => (
                      <p key={item} className="font-mono text-[10px] break-words text-destructive">
                        {item}
                      </p>
                    ))}
                  </div>
                )
                : null}
            </div>
          </>
        )}

      <div className="shrink-0 border-t">
        <button
          type="button"
          onClick={() => setShowOutput((value) => !value)}
          className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[11px] text-muted-foreground hover:bg-accent/40"
        >
          {showOutput
            ? <ChevronDown className="size-3.5 shrink-0" />
            : <ChevronRight className="size-3.5 shrink-0" />}
          {showOutput ? t("tests.output.hide") : t("tests.output.show")}
        </button>
        {showOutput
          ? (
            <pre className="max-h-64 overflow-auto border-t bg-background px-3 py-2 font-mono text-[10px] leading-4 whitespace-pre-wrap">
              {output.trim() || t("tests.output.empty")}
            </pre>
          )
          : null}
      </div>
    </div>
  );
}

function FileResultRow({
  file,
  open,
  runDisabled,
  onToggle,
  onOpen,
  onRunFile,
  onFix,
  onFixFile,
}: {
  file: TestFileResult;
  open: boolean;
  runDisabled: boolean;
  onToggle: () => void;
  onOpen: (path: string, line?: number) => void;
  onRunFile: () => void;
  onFix: (failure: TestFailure) => void;
  onFixFile: () => void;
}) {
  const { t } = useI18n();
  const failed = file.status === "failed";
  const statusClass = failed
    ? "text-destructive"
    : file.status === "skipped"
    ? "text-muted-foreground"
    : "text-emerald-600 dark:text-emerald-400";
  return (
    <div className="rounded-md border">
      <div className="flex items-center gap-1.5 px-2 py-1">
        <button
          type="button"
          onClick={onToggle}
          aria-label={t("tests.file.toggle", { path: file.path })}
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          {open
            ? <ChevronDown className="size-3.5" />
            : <ChevronRight className="size-3.5" />}
        </button>
        {failed
          ? <CircleX className={cn("size-3.5 shrink-0", statusClass)} aria-hidden />
          : <CircleCheck className={cn("size-3.5 shrink-0", statusClass)} aria-hidden />}
        <button
          type="button"
          onClick={() => onOpen(file.path)}
          title={t("tests.file.open", { path: file.path })}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-[11px]">{file.path}</span>
        </button>
        <button
          type="button"
          onClick={onRunFile}
          disabled={runDisabled}
          aria-label={t("tests.file.run", { path: file.path })}
          title={t("tests.file.run", { path: file.path })}
          className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
        >
          <Play className="size-3" />
        </button>
        <span className="shrink-0 text-[10px] text-muted-foreground">
          {t("tests.file.tests", { count: file.tests })}
        </span>
        {file.durationMs !== undefined
          ? (
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
              {formatDuration(file.durationMs)}
            </span>
          )
          : null}
      </div>

      {open
        ? (
          <div className="flex flex-col gap-1.5 border-t px-2 py-1.5">
            {file.failures.length === 0
              ? (
                <p className="text-[11px] text-muted-foreground">
                  {t("tests.failure.none")}
                </p>
              )
              : file.failures.map((failure, index) => (
                <div key={`${failure.name}:${index}`} className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                      {failure.name || file.path}
                    </span>
                    {failure.line
                      ? (
                        <button
                          type="button"
                          onClick={() => onOpen(failure.file ?? file.path, failure.line)}
                          title={t("tests.failure.openAt", {
                            path: failure.file ?? file.path,
                            line: failure.line,
                          })}
                          className="shrink-0 font-mono text-[10px] text-primary underline"
                        >
                          {failure.line}
                        </button>
                      )
                      : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5 text-[10px]"
                      onClick={() => onFix(failure)}
                      data-icon="inline-start"
                      title={t("tests.fixAi")}
                    >
                      <Bot />
                      {t("tests.fixAi")}
                    </Button>
                  </div>
                  {failure.message
                    ? (
                      <pre className="max-h-40 overflow-auto rounded bg-muted/40 p-1.5 font-mono text-[10px] leading-4 whitespace-pre-wrap">
                        {failure.message}
                      </pre>
                    )
                    : null}
                </div>
              ))}
            {file.failures.length > 1
              ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-6 self-start px-2 text-[10px]"
                  onClick={onFixFile}
                  data-icon="inline-start"
                >
                  <Bot />
                  {t("tests.fixAiAllShort")}
                </Button>
              )
              : null}
          </div>
        )
        : null}
    </div>
  );
}

/** Durasi ringkas: `350ms` / `1.20s`. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}
