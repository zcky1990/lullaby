import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { ProblemsTabProps } from "@/components/problems/ProblemsTab";

/**
 * Lazy boundary (VSX-2 / PERF-9). Implementasi panel Problems (±daftar +
 * ikon + i18n) dipisah ke `components/problems/ProblemsTab.tsx` dan baru
 * diunduh saat panel dibuka, jadi tidak menambah chunk utama.
 */
export type { ProblemsTabProps };

const ProblemsTabImpl = lazy(() =>
  import("@/components/problems/ProblemsTab").then((module) => ({
    default: module.ProblemsTab,
  }))
);

export function ProblemsTab(props: ProblemsTabProps) {
  return (
    <Suspense fallback={<Skeleton className="h-full w-full rounded-none" />}>
      <ProblemsTabImpl {...props} />
    </Suspense>
  );
}
