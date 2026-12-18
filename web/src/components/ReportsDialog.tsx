import { useCallback, useEffect, useState } from "react";
import { Activity, BarChart3, Database, Gauge } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import {
  type BackupFileInfo,
  type DailyReport,
  fetchBackupFiles,
  fetchDailyReport,
  fetchTimeline,
  formatBytes,
  formatClock,
  rotateBackup,
  type TimelineEntry,
  todayIso,
} from "@/lib/reports";
import {
  fetchUsageReport,
  formatSessionCost,
  formatTokens,
  type UsageReport,
  type UsageTotals,
} from "@/lib/chat-usage";
import { cn } from "@/lib/utils";

type ReportsTab = "activity" | "daily" | "backup" | "usage";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TABS: Array<{ id: ReportsTab; labelKey: string; icon: typeof Activity }> = [
  { id: "activity", labelKey: "reports.tab.activity", icon: Activity },
  { id: "daily", labelKey: "reports.tab.daily", icon: BarChart3 },
  { id: "backup", labelKey: "reports.tab.backup", icon: Database },
  { id: "usage", labelKey: "reports.tab.usage", icon: Gauge },
];

const FILTERS: Array<{ id: string; labelKey: string }> = [
  { id: "all", labelKey: "reports.filter.all" },
  { id: "ticket", labelKey: "reports.filter.ticket" },
  { id: "workflow", labelKey: "reports.filter.workflow" },
  { id: "backup", labelKey: "reports.filter.backup" },
  { id: "chat", labelKey: "reports.filter.chat" },
];

const KEEP_DEFAULT = 7;

/**
 * Dialog laporan (Gelombang 1 roadmap): timeline aktivitas dari tabel `events`,
 * ringkasan harian ("sleep report"), dan daftar file backup + rotasi.
 *
 * Dimuat `lazy()` dari `StatusBar` supaya tidak menambah chunk utama.
 */
export function ReportsDialog({ open, onOpenChange }: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ReportsTab>("activity");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [filter, setFilter] = useState("all");
  const [events, setEvents] = useState<TimelineEntry[]>([]);
  const [total, setTotal] = useState(0);

  const [date, setDate] = useState(todayIso);
  const [daily, setDaily] = useState<DailyReport | null>(null);

  const [files, setFiles] = useState<BackupFileInfo[]>([]);
  const [backupDir, setBackupDir] = useState<string | null>(null);
  const [keep, setKeep] = useState(KEEP_DEFAULT);

  // NEXT-4: ringkasan pemakaian token + estimasi biaya chat.
  const [usage, setUsage] = useState<UsageReport | null>(null);

  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  const loadActivity = useCallback(
    (type: string) =>
      run(async () => {
        const result = await fetchTimeline({
          limit: 150,
          type: type === "all" ? undefined : type,
        });
        setEvents(result.events);
        setTotal(result.total);
      }),
    [run],
  );

  const loadDaily = useCallback(
    (day: string) =>
      run(async () => {
        setDaily(await fetchDailyReport(day));
      }),
    [run],
  );

  const loadFiles = useCallback(
    () =>
      run(async () => {
        const result = await fetchBackupFiles();
        setFiles(result.files);
        setBackupDir(result.dir);
      }),
    [run],
  );

  const loadUsage = useCallback(
    () =>
      run(async () => {
        setUsage(await fetchUsageReport());
      }),
    [run],
  );

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    if (tab === "activity") void loadActivity(filter);
    else if (tab === "daily") void loadDaily(date);
    else if (tab === "usage") void loadUsage();
    else void loadFiles();
  }, [open, tab, filter, date, loadActivity, loadDaily, loadFiles, loadUsage]);

  const rotate = () => {
    void run(async () => {
      const result = await rotateBackup(keep);
      setFiles(result.files);
      setBackupDir(result.dir);
      setNotice(t("reports.backup.rotated", { count: result.pruned.length }));
    });
  };

  const totals = daily?.totals;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        shell
        className="flex flex-col gap-0 p-0 sm:max-w-none"
        aria-label={t("reports.title")}
      >
        <DialogHeader className="shrink-0 gap-1 border-b px-6 py-3">
          <DialogTitle className="text-sm">{t("reports.title")}</DialogTitle>
          <DialogDescription className="text-[11px]">
            {t("reports.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 items-center gap-1 border-b px-4 py-1.5">
          {TABS.map(({ id, labelKey, icon: Icon }) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={tab === id ? "secondary" : "ghost"}
              className="h-6 gap-1 px-2 text-[11px]"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              <Icon className="size-3" aria-hidden />
              {t(labelKey)}
            </Button>
          ))}
          <div className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
            {busy ? <span>{t("reports.loading")}</span> : null}
            {notice ? <span className="text-emerald-600 dark:text-emerald-400">{notice}</span> : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-xs">
          {error ? (
            <p role="alert" className="mb-2 rounded border border-destructive/40 px-2 py-1 text-destructive">
              {t("reports.error")} · {error}
            </p>
          ) : null}

          {tab === "activity" ? (
            <ActivityPanel
              events={events}
              total={total}
              filter={filter}
              onFilter={setFilter}
              onRefresh={() => void loadActivity(filter)}
              busy={busy}
            />
          ) : null}

          {tab === "daily" ? (
            <DailyPanel
              date={date}
              daily={daily}
              totals={totals}
              onDate={setDate}
              onRefresh={() => void loadDaily(date)}
            />
          ) : null}

          {tab === "usage" ? (
            <UsagePanel usage={usage} busy={busy} onRefresh={() => void loadUsage()} />
          ) : null}

          {tab === "backup" ? (
            <BackupPanel
              dir={backupDir}
              files={files}
              keep={keep}
              busy={busy}
              onKeep={setKeep}
              onRotate={rotate}
              onRefresh={() => void loadFiles()}
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ActivityPanel({
  events,
  total,
  filter,
  onFilter,
  onRefresh,
  busy,
}: {
  events: TimelineEntry[];
  total: number;
  filter: string;
  onFilter: (id: string) => void;
  onRefresh: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {FILTERS.map((item) => (
          <Button
            key={item.id}
            type="button"
            size="sm"
            variant={filter === item.id ? "secondary" : "ghost"}
            className="h-6 px-2 text-[11px]"
            aria-pressed={filter === item.id}
            onClick={() => onFilter(item.id)}
          >
            {t(item.labelKey)}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ml-auto h-6 px-2 text-[11px]"
          disabled={busy}
          onClick={onRefresh}
        >
          {t("reports.refresh")}
        </Button>
      </div>

      <p className="text-[11px] text-muted-foreground">
        {t("reports.activity.total", { count: total })} · {t("reports.activity.source")}
      </p>

      {events.length === 0 && !busy ? (
        <p className="py-6 text-center text-muted-foreground">{t("reports.activity.empty")}</p>
      ) : null}

      <ul className="flex flex-col">
        {events.map((event) => (
          <li
            key={event.id}
            className="flex items-center gap-2 border-b border-border/40 py-1 last:border-0"
          >
            <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px] font-normal">
              {event.type}
            </Badge>
            <span className="min-w-0 flex-1 truncate" title={event.label ?? event.type}>
              {event.label ?? event.projectName ?? ""}
            </span>
            {event.projectName && event.label ? (
              <span className="shrink-0 text-[10px] text-muted-foreground">{event.projectName}</span>
            ) : null}
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
              {formatClock(event.ts)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DailyPanel({
  date,
  daily,
  totals,
  onDate,
  onRefresh,
}: {
  date: string;
  daily: DailyReport | null;
  totals: DailyReport["totals"] | undefined;
  onDate: (value: string) => void;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  const cards: Array<{ labelKey: string; value: number }> = [
    { labelKey: "reports.daily.events", value: totals?.events ?? 0 },
    { labelKey: "reports.daily.ticketsDone", value: totals?.ticketsDone ?? 0 },
    { labelKey: "reports.daily.ticketsTouched", value: totals?.ticketsTouched ?? 0 },
    { labelKey: "reports.daily.workflowRuns", value: totals?.workflowRuns ?? 0 },
    { labelKey: "reports.daily.workflowFailed", value: totals?.workflowFailed ?? 0 },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <label htmlFor="reports-date" className="text-[11px] text-muted-foreground">
          {t("reports.daily.date")}
        </label>
        <input
          id="reports-date"
          type="date"
          value={date}
          onChange={(event) => onDate(event.target.value)}
          className="h-6 rounded border bg-transparent px-1.5 text-[11px]"
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          onClick={onRefresh}
        >
          {t("reports.refresh")}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {cards.map((card) => (
          <div key={card.labelKey} className="rounded border px-2 py-1.5">
            <div className="text-base leading-tight font-semibold tabular-nums">{card.value}</div>
            <div className="text-[10px] text-muted-foreground">{t(card.labelKey)}</div>
          </div>
        ))}
      </div>

      {daily && daily.totals.events === 0 && daily.totals.ticketsTouched === 0 ? (
        <p className="py-4 text-center text-muted-foreground">{t("reports.daily.empty")}</p>
      ) : null}

      {daily && daily.byType.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h3 className="text-[11px] font-medium">{t("reports.daily.byType")}</h3>
          <div className="flex flex-wrap gap-1">
            {daily.byType.map((item) => (
              <Badge key={item.type} variant="outline" className="gap-1 px-1.5 py-0 text-[10px] font-normal">
                {item.type}
                <span className="tabular-nums text-muted-foreground">{item.count}</span>
              </Badge>
            ))}
          </div>
        </section>
      ) : null}

      {daily && daily.projects.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h3 className="text-[11px] font-medium">{t("reports.daily.projects")}</h3>
          <table className="w-full text-left text-[11px]">
            <thead className="text-muted-foreground">
              <tr>
                <th className="font-normal">Project</th>
                <th className="text-right font-normal">{t("reports.daily.events")}</th>
                <th className="text-right font-normal">{t("reports.daily.ticketsDone")}</th>
                <th className="text-right font-normal">{t("reports.daily.workflowRuns")}</th>
                <th className="text-right font-normal">{t("reports.daily.workflowFailed")}</th>
              </tr>
            </thead>
            <tbody>
              {daily.projects.map((project) => (
                <tr key={project.id} className="border-t border-border/40">
                  <td className="max-w-48 truncate py-1" title={project.name}>{project.name}</td>
                  <td className="py-1 text-right tabular-nums">{project.events}</td>
                  <td className="py-1 text-right tabular-nums">{project.ticketsDone}</td>
                  <td className="py-1 text-right tabular-nums">{project.workflowRuns}</td>
                  <td
                    className={cn(
                      "py-1 text-right tabular-nums",
                      project.workflowFailed > 0 && "text-destructive",
                    )}
                  >
                    {project.workflowFailed}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {daily && daily.highlights.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h3 className="text-[11px] font-medium">{t("reports.daily.highlights")}</h3>
          <ul className="flex flex-col">
            {daily.highlights.map((item, index) => (
              <li
                key={`${item.ts}-${index}`}
                className="flex items-center gap-2 border-b border-border/40 py-1 last:border-0"
              >
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {formatClock(item.ts)}
                </span>
                <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px] font-normal">
                  {item.type}
                </Badge>
                {item.label ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function BackupPanel({
  dir,
  files,
  keep,
  busy,
  onKeep,
  onRotate,
  onRefresh,
}: {
  dir: string | null;
  files: BackupFileInfo[];
  keep: number;
  busy: boolean;
  onKeep: (value: number) => void;
  onRotate: () => void;
  onRefresh: () => void;
}) {
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="reports-keep" className="text-[11px] text-muted-foreground">
          {t("reports.backup.keep")}
        </label>
        <input
          id="reports-keep"
          type="number"
          min={1}
          max={100}
          value={keep}
          onChange={(event) => onKeep(Math.max(1, Math.min(100, Number(event.target.value) || 1)))}
          className="h-6 w-16 rounded border bg-transparent px-1.5 text-[11px] tabular-nums"
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-6 px-2 text-[11px]"
          disabled={busy}
          onClick={onRotate}
        >
          {t("reports.backup.rotate")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          disabled={busy}
          onClick={onRefresh}
        >
          {t("reports.refresh")}
        </Button>
      </div>

      {dir ? (
        <p className="truncate text-[10px] text-muted-foreground" title={dir}>
          {t("reports.backup.dir")}: {dir}
        </p>
      ) : null}

      {files.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">{t("reports.backup.empty")}</p>
      ) : (
        <ul className="flex flex-col">
          {files.map((file) => (
            <li
              key={file.name}
              className="flex items-center gap-2 border-b border-border/40 py-1 last:border-0"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[10px]" title={file.name}>
                {file.name}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatBytes(file.bytes)}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {file.modifiedAt.slice(0, 10)} {formatClock(file.modifiedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * NEXT-4: ringkasan pemakaian token + estimasi biaya. Model tanpa metadata
 * harga ditandai "harga tidak diketahui" (tidak pernah ditampilkan sebagai $0).
 */
function UsagePanel({
  usage,
  busy,
  onRefresh,
}: {
  usage: UsageReport | null;
  busy: boolean;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  const totals: UsageTotals | undefined = usage?.totals;
  const cards: Array<{ labelKey: string; value: string }> = [
    { labelKey: "reports.usage.calls", value: String(totals?.calls ?? 0) },
    { labelKey: "reports.usage.inputTokens", value: formatTokens(totals?.inputTokens ?? 0) },
    { labelKey: "reports.usage.outputTokens", value: formatTokens(totals?.outputTokens ?? 0) },
    { labelKey: "reports.usage.cachedTokens", value: formatTokens(totals?.cachedTokens ?? 0) },
    {
      labelKey: "reports.usage.cost",
      value: totals && totals.calls > 0 ? formatSessionCost(totals) : "—",
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <p className="text-[11px] text-muted-foreground">{t("reports.usage.sessions")}</p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ml-auto h-6 px-2 text-[11px]"
          disabled={busy}
          onClick={onRefresh}
        >
          {t("reports.refresh")}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {cards.map((card) => (
          <div key={card.labelKey} className="rounded border px-2 py-1.5">
            <div className="text-base leading-tight font-semibold tabular-nums">{card.value}</div>
            <div className="text-[10px] text-muted-foreground">{t(card.labelKey)}</div>
          </div>
        ))}
      </div>

      {usage && usage.sessions.length === 0 ? (
        <p className="py-4 text-center text-muted-foreground">{t("reports.usage.empty")}</p>
      ) : null}

      {usage && usage.sessions.length > 0 ? (
        <table className="w-full text-left text-[11px]">
          <thead className="text-muted-foreground">
            <tr>
              <th className="font-normal">{t("reports.usage.session")}</th>
              <th className="font-normal">{t("reports.usage.project")}</th>
              <th className="text-right font-normal">{t("reports.usage.calls")}</th>
              <th className="text-right font-normal">{t("reports.usage.inputTokens")}</th>
              <th className="text-right font-normal">{t("reports.usage.outputTokens")}</th>
              <th className="text-right font-normal">{t("reports.usage.cost")}</th>
            </tr>
          </thead>
          <tbody>
            {usage.sessions.map((session) => (
              <tr key={session.sessionId} className="border-t border-border/40">
                <td className="max-w-48 truncate py-1" title={session.sessionTitle}>
                  {session.sessionTitle}
                </td>
                <td className="max-w-32 truncate py-1 text-muted-foreground" title={session.projectName}>
                  {session.projectName}
                </td>
                <td className="py-1 text-right tabular-nums">{session.calls}</td>
                <td className="py-1 text-right tabular-nums">{formatTokens(session.inputTokens)}</td>
                <td className="py-1 text-right tabular-nums">{formatTokens(session.outputTokens)}</td>
                <td
                  className={cn(
                    "py-1 text-right tabular-nums",
                    session.unknownPriceCalls > 0 && "italic text-muted-foreground",
                  )}
                >
                  {formatSessionCost(session)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
