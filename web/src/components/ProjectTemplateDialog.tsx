import { lazy, Suspense } from "react";
import type { ProjectTemplateDialogProps } from "@/components/workspace/ProjectTemplateDialog";

/**
 * Lazy boundary dialog "Project dari template" (PROD-7 · LOCAL-CA872D).
 *
 * Dialog belum di-mount selama `open === false`, jadi chunk implementasi
 * (Radix Dialog + daftar template dari `GET /api/templates`) tidak ikut chunk
 * utama — pola yang sama dengan dialog lain (PERF-9).
 */
export type { ProjectTemplateDialogProps };

const ProjectTemplateDialogImpl = lazy(() =>
  import("@/components/workspace/ProjectTemplateDialog").then((module) => ({
    default: module.ProjectTemplateDialog,
  }))
);

export function ProjectTemplateDialog(props: ProjectTemplateDialogProps) {
  if (!props.open) return null;
  return (
    <Suspense fallback={null}>
      <ProjectTemplateDialogImpl {...props} />
    </Suspense>
  );
}
