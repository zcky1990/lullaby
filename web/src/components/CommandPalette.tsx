import { lazy, Suspense } from "react";
import { closeCommandPalette, useCommandPaletteOpen } from "@/lib/command-palette";

/**
 * Host Command Palette (NEXT-13 / LOCAL-F7E518).
 *
 * Dipasang sekali dari `main.tsx` sebagai sibling `App` (pola sama dengan
 * `WorkflowDialogHost`), jadi `App.tsx` tidak perlu prop baru. Visibilitasnya
 * dari store `lib/command-palette` — `Cmd/Ctrl+Shift+P` (`installKeybindings`)
 * memanggil command `palette.open` yang mengubah store ini.
 *
 * Implementasi dialog di-`import()` saat pertama dibuka (PERF-9): dialog tidak
 * di-mount sebelum `open`, jadi chunk-nya terpisah dari chunk utama.
 */
const CommandPaletteImpl = lazy(() =>
  import("@/components/commands/CommandPalette").then((module) => ({
    default: module.CommandPalette,
  }))
);

export function CommandPalette() {
  const open = useCommandPaletteOpen();
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <CommandPaletteImpl onClose={closeCommandPalette} />
    </Suspense>
  );
}
