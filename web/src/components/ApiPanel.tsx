/**
 * Wrapper `lazy()` untuk panel Menu API (LOCAL-2BFA28).
 *
 * `App.tsx` hanya boleh meng-import modul ini, **bukan** `./api/ApiPanel`,
 * supaya isi panel (dan dialognya) tetap di chunk terpisah. Guard anti-regresi:
 * `web/src/lib/api-lazy.test.ts`.
 */
import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";

const Inner = lazy(() =>
  import("@/components/api/ApiPanel").then((module) => ({ default: module.ApiPanel }))
);

export interface ApiPanelProps {
  projectId: string | null;
  onOpenRequest: (collectionId: string, slug: string, title?: string) => void;
}

export function ApiPanel(props: ApiPanelProps) {
  return (
    <Suspense
      fallback={
        <div className="flex w-full flex-col gap-2 p-3">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      }
    >
      <Inner {...props} />
    </Suspense>
  );
}
