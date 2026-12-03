import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Primitif `Dialog` shadcn + dua bentuk project: `fullscreen` dan `shell`.
 *
 * `DialogContent` selalu portal ke `document.body` (bebas containing block panel).
 *
 * - `fullscreen` — menutupi seluruh window (`data-fullscreen` → `layers.css`).
 * - `shell` — mengisi area kerja saja; title bar / activity / aside / chat /
 *   status bar tetap terlihat (`data-shell` + `--shell-inset-*`).
 */

/** Kelas bentuk dialog biasa (tengah, kartu). */
const CENTERED_CLASSES =
  "top-[50%] left-[50%] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] rounded-lg border p-6 shadow-lg sm:max-w-lg";

/**
 * Kelas bentuk dialog layar penuh.
 *
 * `translate-x-0 translate-y-0` wajib: kelas dasar dialog memakai
 * `translate-x/y-[-50%]` dan `tailwind-merge` hanya membuang konflik pada
 * utility yang sama — tanpa ini dialog tergeser setengah layar ke atas-kiri.
 */
const FULLSCREEN_CLASSES =
  "inset-0 h-full w-full max-w-none max-h-none translate-x-0 translate-y-0 rounded-none border-0 p-0 shadow-none sm:max-w-none";

/** Kelas dialog yang mengisi area kerja shell (inset via CSS variables). */
const SHELL_CLASSES =
  "max-w-none max-h-none translate-x-0 translate-y-0 rounded-none border-0 p-0 shadow-none sm:max-w-none";

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  shell = false,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay> & { shell?: boolean }) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      data-shell={shell ? "true" : undefined}
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed z-50 bg-black/50",
        shell ? null : "inset-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  fullscreen = false,
  shell = false,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  /**
   * Menutupi seluruh window. Lihat `web/src/layers.css` → `[data-fullscreen]`.
   */
  fullscreen?: boolean;
  /**
   * Mengisi area kerja shell saja (tidak menutupi title/sidebar/chat/status).
   * Lihat `web/src/layers.css` → `[data-shell]` + `web/src/lib/shell-insets.ts`.
   */
  shell?: boolean;
}) {
  const layout = shell ? "shell" : fullscreen ? "fullscreen" : "centered";
  return (
    <DialogPortal>
      <DialogOverlay shell={shell} />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-fullscreen={layout === "fullscreen" ? "true" : undefined}
        data-shell={layout === "shell" ? "true" : undefined}
        className={cn(
          "bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed z-50 grid gap-4 duration-200",
          layout === "shell"
            ? SHELL_CLASSES
            : layout === "fullscreen"
            ? FULLSCREEN_CLASSES
            : CENTERED_CLASSES,
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="ring-offset-background focus:ring-ring absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none"
          >
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-xs", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  FULLSCREEN_CLASSES,
  SHELL_CLASSES,
};
