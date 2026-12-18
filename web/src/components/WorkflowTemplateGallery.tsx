import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  findWorkflowTemplate,
  renameTemplateYaml,
  uniqueWorkflowName,
  WORKFLOW_TEMPLATES,
} from "@/lib/workflow-templates";
import { cn } from "@/lib/utils";

export interface WorkflowTemplateGalleryProps {
  projectId: string | null;
  open: boolean;
  /** Slug yang sudah dipakai — dipakai untuk membuat nama unik. */
  existingSlugs: string[];
  onOpenChange: (open: boolean) => void;
  onCreated: (slug: string, name: string) => void;
  onCreateBlank: () => void;
}

/**
 * NEXT-11: galeri template saat klik **Workflow baru**. YAML bisa dipreview
 * sebelum dibuat, dan satu klik membuat workflow yang sudah tervalidasi.
 */
export function WorkflowTemplateGallery({
  projectId,
  open,
  existingSlugs,
  onOpenChange,
  onCreated,
  onCreateBlank,
}: WorkflowTemplateGalleryProps) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState(WORKFLOW_TEMPLATES[0].id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!open) return;
    setSelectedId(WORKFLOW_TEMPLATES[0].id);
    setError(undefined);
    setSaving(false);
  }, [open]);

  const selected = findWorkflowTemplate(selectedId) ?? WORKFLOW_TEMPLATES[0];

  const create = async () => {
    if (!projectId || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const name = uniqueWorkflowName(selected.name, existingSlugs);
      const result = await api.createWorkflow(projectId, {
        name,
        yaml: renameTemplateYaml(selected.yaml, name),
      });
      onCreated(result.workflow.slug, result.workflow.name);
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(90vh,760px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 space-y-1.5 border-b px-6 pt-6 pr-12 pb-4 text-left">
          <DialogTitle>{t("workflow.gallery.title")}</DialogTitle>
          <DialogDescription>
            {t("workflow.gallery.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1">
          <div className="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r p-2">
            {WORKFLOW_TEMPLATES.map((template) => (
              <button
                key={template.id}
                type="button"
                onClick={() => setSelectedId(template.id)}
                className={cn(
                  "rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent",
                  template.id === selected.id && "bg-accent",
                )}
                title={template.description}
              >
                {template.name}
              </button>
            ))}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-2 overflow-hidden p-4">
            <div className="flex shrink-0 flex-col gap-1">
              <span className="text-xs font-semibold">{selected.name}</span>
              <p className="text-[11px] text-muted-foreground">
                {selected.description}
              </p>
            </div>
            <span className="shrink-0 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
              {t("workflow.gallery.preview")}
            </span>
            <pre className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[10px] leading-relaxed whitespace-pre">
              {selected.yaml}
            </pre>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
        </div>

        <DialogFooter className="shrink-0 border-t px-6 py-4">
          <Button
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
              onCreateBlank();
            }}
            disabled={saving || !projectId}
          >
            {t("workflow.gallery.blank")}
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("workflow.gallery.cancel")}
          </Button>
          <Button
            onClick={() => void create()}
            disabled={saving || !projectId}
            data-icon="inline-start"
          >
            {saving ? <Spinner /> : <Plus />}
            {t("workflow.gallery.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
