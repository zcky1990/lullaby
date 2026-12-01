import { memo, useId, useState } from "react";
import { Check, ChevronRight, CircleAlert } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import type { ChatStep } from "@/lib/api";
import {
  defaultThinkingOpen,
  formatDuration,
  summarizeThinking,
  thinkingRunSignature,
} from "@/lib/chat-thinking";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  steps: ChatStep[];
  className?: string;
}

/**
 * Proses berpikir model (`kind: "thinking"`) sebagai blok collapsible.
 *
 * Dulu langkah thinking, tool, dan approval tampil rata di satu kotak, jadi
 * derivasi model (teks delta yang terus bertambah) mendorong langkah tool
 * keluar dari layar. Sekarang:
 * - terbuka otomatis selama model masih berpikir (`defaultThinkingOpen`),
 * - menutup sendiri setelah selesai — transkrip tetap ringkas,
 * - toggle manual diikat ke satu run (`thinkingRunSignature`) sehingga run
 *   berikutnya kembali ke perilaku default,
 * - header menampilkan jumlah langkah, durasi, dan judul terakhir (ringkasan
 *   saat tertutup).
 *
 * Isi panel dibatasi `max-h-64` + scroll sendiri supaya sesi panjang tidak
 * mendorong composer.
 */
export const ChatThinkingPanel = memo(function ChatThinkingPanel({ steps, className }: Props) {
  const { t } = useI18n();
  const panelId = useId();
  const summary = summarizeThinking(steps);
  const signature = thinkingRunSignature(steps);
  const [override, setOverride] = useState<{ signature: string; open: boolean } | null>(null);
  const open = override && override.signature === signature
    ? override.open
    : defaultThinkingOpen(summary);

  if (steps.length === 0) return null;

  const headerLabel = summary.running
    ? t("chat.thinking.running")
    : summary.error
    ? t("chat.thinking.error")
    : t("chat.thinking.title");

  return (
    <div
      className={cn(
        "overflow-hidden rounded-md border border-border/50 bg-muted/20",
        summary.error && "border-destructive/40",
        className,
      )}
      data-slot="chat-thinking"
      data-state={open ? "open" : "closed"}
    >
      <button
        type="button"
        onClick={() => setOverride({ signature, open: !open })}
        aria-expanded={open}
        aria-controls={panelId}
        title={open ? t("chat.thinking.collapse") : t("chat.thinking.expand")}
        className="hover:bg-accent/40 focus-visible:bg-accent/40 flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] transition-colors focus-visible:outline-none"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        {summary.running
          ? <Spinner className="size-3 shrink-0" />
          : summary.error
          ? <CircleAlert aria-hidden className="size-3 shrink-0 text-destructive" />
          : <Check aria-hidden className="size-3 shrink-0 text-emerald-500" />}
        <span
          className={cn(
            "shrink-0 font-medium",
            (summary.running || !open) && "text-muted-foreground",
          )}
        >
          {headerLabel}
        </span>
        <span className="text-muted-foreground/80 shrink-0 text-[10px] tabular-nums">
          {t("chat.thinking.steps", { count: summary.count })}
        </span>
        {summary.durationMs > 0
          ? (
            <span className="text-muted-foreground/60 shrink-0 font-mono text-[10px]">
              {formatDuration(summary.durationMs)}
            </span>
          )
          : null}
        {!open && summary.lastTitle
          ? (
            <span className="text-muted-foreground/60 truncate text-[10px]">
              {summary.lastTitle}
            </span>
          )
          : null}
      </button>

      {open
        ? (
          <ol
            id={panelId}
            className="max-h-64 overflow-y-auto border-t border-border/50 px-2 py-1.5 [scrollbar-width:thin]"
          >
            {steps.map((step) => (
              <li key={step.id} className="flex items-start gap-1.5 py-0.5">
                <span className="mt-0.5 shrink-0">
                  {step.status === "running"
                    ? <Spinner className="size-2.5" />
                    : step.status === "error"
                    ? <CircleAlert aria-hidden className="size-2.5 text-destructive" />
                    : <Check aria-hidden className="size-2.5 text-emerald-500/80" />}
                </span>
                <div className="min-w-0">
                  <p
                    className={cn(
                      "text-[11px] font-medium",
                      step.status !== "running" && "text-muted-foreground",
                      step.status === "error" && "text-destructive",
                    )}
                  >
                    {step.title}
                  </p>
                  {step.detail
                    ? (
                      <p className="text-muted-foreground/70 break-words whitespace-pre-wrap text-[10px] leading-relaxed">
                        {step.detail}
                      </p>
                    )
                    : null}
                </div>
              </li>
            ))}
          </ol>
        )
        : null}
    </div>
  );
});
