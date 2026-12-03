import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CircleAlert, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

type CopyState = "idle" | "copied" | "failed";

export interface CopyButtonProps {
  /** Teks mentah yang disalin apa adanya (Markdown asli, bukan hasil render). */
  text: string;
  /** aria-label/title saat idle. */
  label: string;
  /** Umpan balik singkat setelah berhasil. */
  copiedLabel: string;
  /** Umpan balik singkat setelah gagal. */
  failedLabel: string;
  /** Tampilkan teks label di samping ikon (default hanya ikon). */
  showLabel?: boolean;
  className?: string;
}

const FEEDBACK_MS = 1600;

/**
 * Tombol salin dengan umpan balik singkat ("Tersalin" / "Gagal menyalin").
 *
 * Dipakai untuk satu jawaban penuh di transkrip chat dan untuk blok kode
 * Markdown: pengguna tidak perlu block-select lalu scroll untuk menyalin.
 */
export function CopyButton({
  text,
  label,
  copiedLabel,
  failedLabel,
  showLabel = false,
  className,
}: CopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const handleCopy = useCallback(async () => {
    const copied = await copyText(text);
    setState(copied ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), FEEDBACK_MS);
  }, [text]);

  const message = state === "copied"
    ? copiedLabel
    : state === "failed"
    ? failedLabel
    : label;
  const Icon = state === "copied" ? Check : state === "failed" ? CircleAlert : Copy;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn(
        "h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground",
        className,
      )}
      aria-label={message}
      title={message}
      disabled={!text.trim()}
      onClick={handleCopy}
    >
      <Icon
        className={cn(
          "size-3.5",
          state === "copied" && "text-emerald-500",
          state === "failed" && "text-destructive",
        )}
      />
      {showLabel || state !== "idle" ? <span>{message}</span> : null}
    </Button>
  );
}
