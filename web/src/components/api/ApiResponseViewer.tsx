/**
 * Response viewer Menu API (LOCAL-6FCAFA).
 *
 * Response **tidak dipersist** (keputusan #6): komponen ini hanya menerima
 * state dari tab; menutup tab = response hilang.
 */
import { useMemo, useState } from "react";
import { Copy, TriangleAlert } from "lucide-react";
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
      <div className="flex flex-col gap-2 p-3 text-xs">
        <div className="flex items-center gap-2">
          <Badge variant="destructive" className="text-[10px]">
            {error.code ?? "error"}
          </Badge>
          <span>{error.message}</span>
        </div>
        {error.code === "url_not_allowed"
          ? (
            <p className="flex items-start gap-1 rounded bg-amber-500/10 px-2 py-1 text-[11px] text-amber-600 dark:text-amber-400">
              <TriangleAlert className="mt-0.5 size-3 shrink-0" />
              {t("api.error.allowLocalhostHint")}
            </p>
          )
          : null}
      </div>
    );
  }

  const tabs: ViewerTab[] = ["pretty", "raw", "headers", "preview"];

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/50 px-3 py-1.5 text-[11px]">
        <span
          className={cn("rounded px-1.5 py-0.5 font-mono font-semibold", statusTone(result.status))}
        >
          {result.status}
        </span>
        <span className="text-muted-foreground">
          {t("api.response.time")}: {formatDuration(result.durationMs)}
        </span>
        <span className="text-muted-foreground">
          {t("api.response.size")}: {formatBytes(result.size)}
        </span>
        {result.truncated
          ? (
            <Badge variant="outline" className="px-1 py-0 text-[9px]">
              {t("api.response.truncated")}
            </Badge>
          )
          : null}
        <div className="ml-auto flex items-center gap-1">
          {tabs.map((item) => (
            <Button
              key={item}
              size="sm"
              variant={tab === item ? "secondary" : "ghost"}
              className="h-6 px-2 text-[10px]"
              onClick={() => setTab(item)}
            >
              {t(`api.response.${item}`)}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => {
              void navigator.clipboard?.writeText(result.body);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            <Copy className="mr-1 size-3" />
            {copied ? t("api.response.copied") : t("api.response.copy")}
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-2">
        {tab === "headers"
          ? (
            <table className="w-full text-[11px]">
              <tbody>
                {Object.entries(result.headers).map(([key, value]) => (
                  <tr key={key} className="border-b border-border/30">
                    <td className="w-1/3 py-0.5 pr-2 font-mono text-muted-foreground">{key}</td>
                    <td className="py-0.5 font-mono break-all">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
          : tab === "preview"
          ? (
            <iframe
              title="response-preview"
              sandbox=""
              className="h-full min-h-40 w-full rounded border border-border/40 bg-white"
              srcDoc={result.body}
            />
          )
          : <pre className="font-mono text-[11px] whitespace-pre-wrap break-all">{body}</pre>}
      </div>
    </div>
  );
}
