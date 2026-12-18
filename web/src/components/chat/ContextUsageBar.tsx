import { useCallback, useEffect, useState } from "react";
import { Gauge, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  type CompactionInfo,
  compactSession,
  contextPercent,
  fetchSessionUsage,
  formatContextIndicator,
  formatSessionCost,
  formatTokens,
  type SessionUsageResponse,
} from "@/lib/chat-usage";
import { cn } from "@/lib/utils";

interface Props {
  projectId: string | null;
  sessionId: string | null;
  /** Berubah (mis. jumlah entri chat) → muat ulang angka pemakaian. */
  refreshKey?: string | number;
  disabled?: boolean;
  /** Ringkasan compaction terakhir, untuk ditampilkan/expand di induk. */
  onCompacted?: (compaction: CompactionInfo | null) => void;
}

/**
 * NEXT-4: indikator keterisian context window (`42% · 54k / 128k`) + tombol
 * **Compact session** di footer `ChatSidebar`.
 *
 * Angka berasal dari `GET …/chat/sessions/:id/usage` (hasil `usage` provider
 * yang tersimpan di SQLite), jadi persentasenya dihitung terhadap limit model
 * terpilih — bukan tebakan dari panjang teks.
 */
export function ContextUsageBar({
  projectId,
  sessionId,
  refreshKey,
  disabled = false,
  onCompacted,
}: Props) {
  const { t } = useI18n();
  const [data, setData] = useState<SessionUsageResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId || !sessionId) {
      setData(null);
      return;
    }
    try {
      const result = await fetchSessionUsage(projectId, sessionId);
      setData(result);
    } catch {
      // Indikator bersifat informatif: gagal memuat tidak boleh mengganggu chat.
    }
  }, [projectId, sessionId]);

  useEffect(() => {
    setNotice(null);
    setError(null);
    void load();
  }, [load, refreshKey]);

  const compact = () => {
    if (!projectId || !sessionId || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    void compactSession(projectId, sessionId)
      .then((result) => {
        setData(result);
        if (!result.compacted) {
          setNotice(result.message ?? t("chat.context.nothing"));
          onCompacted?.(null);
          return;
        }
        setNotice(t("chat.context.compacted", { count: result.compaction?.messagesCompacted ?? 0 }));
        onCompacted?.(result.compaction ?? null);
      })
      .catch(() => setError(t("chat.context.failed")))
      .finally(() => setBusy(false));
  };

  const context = data?.context;
  const percent = context ? contextPercent(context.tokens, context.limit) : null;
  const usage = data?.usage;
  const priced = usage && usage.calls > 0 && usage.unknownPriceCalls === 0;
  const costLabel = usage && usage.calls > 0
    ? formatSessionCost(usage)
    : null;

  return (
    <div
      className="flex flex-col gap-1 px-3 pt-1 text-[10px] text-muted-foreground"
      title={t("chat.context.title")}
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1">
          <Gauge className="size-3" aria-hidden />
          {context
            ? formatContextIndicator(context.tokens, context.limit)
            : t("chat.context.label")}
        </span>
        {costLabel
          ? (
            <span
              className={cn("truncate", !priced && "italic")}
              title={usage && usage.cachedTokens > 0
                ? `${t("reports.usage.cachedTokens")}: ${formatTokens(usage.cachedTokens)}`
                : undefined}
            >
              {costLabel}
            </span>
          )
          : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ml-auto h-5 shrink-0 gap-1 px-1.5 text-[10px]"
          disabled={!sessionId || busy || disabled}
          onClick={compact}
          title={t("chat.context.compact")}
        >
          <Minimize2 className="size-3" aria-hidden />
          {busy ? t("chat.context.compacting") : t("chat.context.compact")}
        </Button>
      </div>

      {percent !== null
        ? (
          <div
            className="h-0.5 w-full overflow-hidden rounded bg-muted"
            role="progressbar"
            aria-valuenow={Math.round(percent)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("chat.context.label")}
          >
            <div
              className={cn(
                "h-full rounded transition-all",
                percent >= 80 ? "bg-destructive" : percent >= 60 ? "bg-amber-500" : "bg-primary",
              )}
              style={{ width: `${Math.min(100, percent)}%` }}
            />
          </div>
        )
        : null}

      {notice ? <span className="text-emerald-600 dark:text-emerald-400">{notice}</span> : null}
      {error ? <span className="text-destructive">{error}</span> : null}
    </div>
  );
}
