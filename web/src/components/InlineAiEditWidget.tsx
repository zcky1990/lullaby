import type { CSSProperties } from "react";
import { Bot, CircleX, RotateCcw, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { InlineDiffLine } from "@/lib/inline-ai-edit";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type InlineAiEditPhase = "input" | "loading" | "diff";

export interface InlineAiEditWidgetProps {
  path: string;
  range: { startLine: number; endLine: number };
  phase: InlineAiEditPhase;
  instruction: string;
  onInstructionChange: (value: string) => void;
  onSubmit: () => void;
  onAccept: () => void;
  onReject: () => void;
  onFollowUp: () => void;
  onClose: () => void;
  /** Diff sementara dari hunk Review — belum ada yang ditulis ke disk. */
  diff: InlineDiffLine[];
  summary?: string;
  error?: string;
  busy?: boolean;
  followUpMode?: boolean;
  style?: CSSProperties;
}

/**
 * Widget **inline AI edit** (NEXT-5 · LOCAL-C20B45).
 *
 * Muncul di atas seleksi/kursor di `MonacoViewer` saat `Cmd/Ctrl+K` (atau dari
 * tombol Quick Fix panel Problems). Komponen ini presentasional: state mesin
 * (minta → diff sementara → Accept/Reject/Follow-up) ada di `MonacoViewer`,
 * dan Accept/Reject memanggil API Review yang sudah ada
 * (`POST /api/chat/change-all`) — tidak ada jalur tulis yang melewati Review.
 */
export function InlineAiEditWidget({
  path,
  range,
  phase,
  instruction,
  onInstructionChange,
  onSubmit,
  onAccept,
  onReject,
  onFollowUp,
  onClose,
  diff,
  summary,
  error,
  busy = false,
  followUpMode = false,
  style,
}: InlineAiEditWidgetProps) {
  const { t } = useI18n();
  const rangeLabel = range.startLine === range.endLine
    ? `${range.startLine}`
    : `${range.startLine}-${range.endLine}`;
  const askDisabled = busy || phase === "loading" || !instruction.trim();

  return (
    <div
      data-inline-ai-edit
      data-inline-ai-edit-phase={phase}
      style={style}
      role="dialog"
      aria-label={t("review.inline.title")}
      className="absolute z-30 flex w-[min(620px,calc(100%-1.5rem))] flex-col gap-1.5 rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg"
    >
      <div className="flex items-center gap-1.5">
        <Bot className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="shrink-0 text-xs font-medium">{t("review.inline.title")}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground">
          {`${path}:${rangeLabel}`}
        </span>
        {summary
          ? (
            <span
              data-inline-ai-edit-summary
              className="shrink-0 font-mono text-[10px] text-muted-foreground"
            >
              {summary}
            </span>
          )
          : null}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          title={t("common.close")}
          className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>

      {phase === "diff"
        ? (
          <div
            data-inline-ai-edit-diff
            className="max-h-64 overflow-auto rounded-md border bg-background py-1 font-mono text-[11px] leading-5"
          >
            {diff.map((line, index) => (
              <div
                key={index}
                className={cn(
                  "flex",
                  line.type === "+" && "bg-emerald-500/10",
                  line.type === "-" && "bg-red-500/10",
                )}
              >
                <span className="w-9 shrink-0 pr-1 text-right text-muted-foreground/60 select-none">
                  {line.oldLine ?? ""}
                </span>
                <span className="w-9 shrink-0 pr-1 text-right text-muted-foreground/60 select-none">
                  {line.newLine ?? ""}
                </span>
                <span
                  className={cn(
                    "w-4 shrink-0 text-center select-none",
                    line.type === "+" && "text-emerald-600 dark:text-emerald-400",
                    line.type === "-" && "text-red-600 dark:text-red-400",
                  )}
                >
                  {line.type === " " || line.type === "…" ? "" : line.type}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all pr-2">
                  {line.type === "…" ? "⋯" : line.text || " "}
                </span>
              </div>
            ))}
          </div>
        )
        : null}

      {phase === "loading"
        ? (
          <div className="flex items-center gap-2 px-1 py-1 text-[11px] text-muted-foreground">
            <Spinner />
            {t("review.inline.loading")}
          </div>
        )
        : null}

      {error ? <p className="px-1 text-[11px] text-destructive">{error}</p> : null}

      <div className="flex items-center gap-1.5">
        <Input
          data-inline-ai-edit-input
          autoFocus
          value={instruction}
          disabled={busy || phase === "loading"}
          onChange={(event) => onInstructionChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onClose();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.stopPropagation();
              if (!askDisabled) onSubmit();
            }
          }}
          placeholder={followUpMode
            ? t("review.inline.followUpPlaceholder")
            : t("review.inline.placeholder")}
          aria-label={t("review.inline.placeholder")}
          className="h-8 flex-1 text-xs"
        />
        {phase === "diff"
          ? (
            <>
              <Button
                size="sm"
                className="h-8 gap-1 px-2 text-xs"
                disabled={busy}
                onClick={onAccept}
                title={t("review.inline.accept")}
              >
                {busy ? <Spinner /> : <Sparkles className="size-3" aria-hidden />}
                {t("common.accept")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 px-2 text-xs"
                disabled={busy}
                onClick={onReject}
                title={t("review.inline.reject")}
              >
                <CircleX className="size-3" aria-hidden />
                {t("common.reject")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 gap-1 px-2 text-xs"
                disabled={busy}
                onClick={onFollowUp}
                title={t("review.inline.followUp")}
              >
                <RotateCcw className="size-3" aria-hidden />
                {t("common.followUp")}
              </Button>
            </>
          )
          : (
            <Button
              size="sm"
              className="h-8 gap-1 px-2 text-xs"
              disabled={askDisabled}
              onClick={onSubmit}
              title={t("review.inline.submit")}
            >
              {phase === "loading" ? <Spinner /> : null}
              {t("review.inline.submit")}
            </Button>
          )}
      </div>
    </div>
  );
}
