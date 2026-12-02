/**
 * Response viewer Menu API (LOCAL-6FCAFA).
 *
 * Response **tidak dipersist** (keputusan #6): komponen ini hanya menerima
 * state dari tab; menutup tab = response hilang.
 */
import { useMemo, useState } from "react";
import { Copy, Inbox, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { ApiSendResult } from "@/lib/api-collections";
import { formatBytes, formatDuration, statusTone } from "@/lib/api-tab";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type ViewerTab = "pretty" | "raw" | "headers" | "preview";

interface Props {
  result: ApiSendResult;
  error?: { code?: string; message: string } | null;
}

function pretty(body: string): string {
  const trimmed = body.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return body;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return body;
  }
}

/** Empty state sebelum request pertama dikirim. */
export function ApiResponseEmpty() {
  const { t } = useI18n();
  return (
    <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex size-11 items-center justify-center rounded-full bg-background text-muted-foreground shadow-sm ring-1 ring-border/60">
        <Inbox className="size-5" strokeWidth={1.5} />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{t("api.response.empty")}</p>
        <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
          {t("api.response.emptyHint")}
        </p>
      </div>
    </div>
  );
}

export function ApiResponseViewer({ result, error }: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ViewerTab>("pretty");
  const [copied, setCopied] = useState(false);

  const body = useMemo(
    () => (tab === "pretty" ? pretty(result.body) : result.body),
    [tab, result.body],
  );

  if (error) {
    return (
      <div className="flex flex-col gap-3 p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="destructive" className="font-mono text-[10px]">
            {error.code ?? "error"}
          </Badge>
          <span className="text-destructive">{error.message}</span>
        </div>
        {error.code === "url_not_allowed"
          ? (
            <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              {t("api.error.allowLocalhostHint")}
            </p>
          )
          : null}
      </div>
    );
  }

  const tabs: ViewerTab[] = ["pretty", "raw", "headers", "preview"];
  const headerEntries = Object.entries(result.headers);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/50 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={cn(
              "rounded-md px-2 py-0.5 font-mono text-xs font-semibold",
              statusTone(result.status),
            )}
            title={t("api.response.status")}
          >
            {result.status}
            {result.statusText ? ` ${result.statusText}` : ""}
          </span>
          <span className="rounded-md bg-muted/70 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
            {t("api.response.time")} {formatDuration(result.durationMs)}
          </span>
          <span className="rounded-md bg-muted/70 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
            {t("api.response.size")} {formatBytes(result.size)}
          </span>
          {result.truncated
            ? (
              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                {t("api.response.truncated")}
              </Badge>
            )
            : null}
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          {tabs.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTab(item)}
              className={cn(
                "relative h-8 px-2.5 text-xs transition-colors",
                tab === item
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`api.response.${item}`)}
              {tab === item
                ? <span className="absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-foreground" />
                : null}
            </button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="ml-1 h-8 gap-1.5 px-2 text-xs"
            onClick={() => {
              void navigator.clipboard?.writeText(result.body);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            <Copy className="size-3.5" />
            {copied ? t("api.response.copied") : t("api.response.copy")}
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3">
        {tab === "headers"
          ? (
            headerEntries.length === 0
              ? (
                <p className="py-8 text-center text-xs text-muted-foreground">—</p>
              )
              : (
                <table className="w-full border-collapse text-xs">
                  <tbody>
                    {headerEntries.map(([key, value]) => (
                      <tr key={key} className="border-b border-border/40 align-top">
                        <td className="w-[32%] py-1.5 pr-3 font-mono text-[11px] text-muted-foreground">
                          {key}
                        </td>
                        <td className="py-1.5 font-mono text-[11px] break-all">{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
          )
          : tab === "preview"
          ? (
            <iframe
              title="response-preview"
              sandbox=""
              className="h-full min-h-48 w-full rounded-md border border-border/50 bg-white"
              srcDoc={result.body}
            />
          )
          : (
            <pre className="rounded-md bg-background/80 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all ring-1 ring-border/40">
              {body || " "}
            </pre>
          )}
      </div>
    </div>
  );
}
