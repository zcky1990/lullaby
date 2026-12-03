import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * `Textarea` dari registry shadcn (style new-york).
 *
 * Sama seperti `Input`: macOS WKWebView menyalakan autocapitalize/autocorrect
 * secara default, dan itu merusak isi teknis (path, JSON, pesan commit).
 * Karena itu atribut tersebut dimatikan di sini, bukan di tiap pemakaian.
 */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      autoCapitalize="off"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      className={cn(
        "border-input placeholder:text-muted-foreground flex min-h-16 w-full min-w-0 rounded-md border bg-transparent px-3 py-2 text-xs shadow-xs transition-[color,box-shadow] outline-none disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
