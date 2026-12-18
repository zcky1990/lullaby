import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { TestsPanelProps } from "@/components/tests/TestsPanel";

/**
 * Lazy boundary (NEXT-14 / PERF-9). Implementasi panel Tests (±daftar hasil +
 * parser + tombol Fix with AI) dipisah ke `components/tests/TestsPanel.tsx` dan
 * baru diunduh saat tab Tests dibuka, jadi tidak menambah chunk utama.
 */
export type { TestsPanelProps };

const TestsPanelImpl = lazy(() =>
  import("@/components/tests/TestsPanel").then((module) => ({
    default: module.TestsPanel,
  }))
);

export function TestsPanel(props: TestsPanelProps) {
  return (
    <Suspense fallback={<Skeleton className="h-full w-full rounded-none" />}>
      <TestsPanelImpl {...props} />
    </Suspense>
  );
}
