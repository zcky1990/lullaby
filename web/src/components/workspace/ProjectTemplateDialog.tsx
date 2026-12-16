import { useEffect, useMemo, useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { canPickDirectory, chooseWorkspaceDirectory } from "@/lib/bindings";
import { useI18n } from "@/lib/i18n";
import {
  listProjectTemplates,
  type ProjectTemplate,
  selectableTemplates,
} from "@/lib/project-templates-api";
import { cn } from "@/lib/utils";

export interface ProjectTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * `templateId` diteruskan ke `App.tsx` → `POST /api/projects` (server
   * menangani `templateId` lewat handler template di `main.ts`), sehingga
   * daftar project + project aktif ikut diperbarui tanpa mengubah `App.tsx`.
   */
  onCreate: (
    input: { name: string; workspacePath?: string; templateId: string },
  ) => Promise<void>;
}

/** Dialog "Project dari template" (PROD-7 · LOCAL-CA872D). */
export function ProjectTemplateDialog({
  open,
  onOpenChange,
  onCreate,
}: ProjectTemplateDialogProps) {
  const { t } = useI18n();
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const pickable = canPickDirectory();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    listProjectTemplates()
      .then((res) => {
        if (cancelled) return;
        const usable = selectableTemplates(res.templates ?? []);
        setTemplates(usable);
        setSelected((current) =>
          usable.some((item) => item.id === current) ? current : usable[0]?.id ?? null
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setError((err as Error).message);
        setTemplates([]);
        setSelected(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const active = useMemo(
    () => templates.find((template) => template.id === selected) ?? null,
    [templates, selected],
  );

  const pick = async () => {
    const chosen = await chooseWorkspaceDirectory();
    if (chosen) setWorkspacePath(chosen);
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!selected || !trimmed || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onCreate({
        name: trimmed,
        workspacePath: workspacePath.trim() || undefined,
        templateId: selected,
      });
      setName("");
      setWorkspacePath("");
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{t("explorer.template.title")}</DialogTitle>
          <DialogDescription>{t("explorer.template.description")}</DialogDescription>
        </DialogHeader>

        <div className="flex max-h-64 flex-col gap-2 overflow-y-auto">
          {loading && (
            <p className="text-xs text-muted-foreground">{t("explorer.template.loading")}</p>
          )}
          {!loading && templates.length === 0 && (
            <p className="text-xs text-muted-foreground">{t("explorer.template.empty")}</p>
          )}
          {templates.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => {
                setSelected(template.id);
                if (!name.trim()) setName(template.name);
              }}
              className={cn(
                "rounded-md border px-3 py-2 text-left text-xs transition-colors hover:bg-accent",
                template.id === selected && "border-primary bg-accent",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{template.name}</span>
                {template.version
                  ? (
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      v{template.version}
                    </span>
                  )
                  : null}
              </span>
              {template.description && (
                <span className="mt-0.5 block text-muted-foreground">{template.description}</span>
              )}
              <span className="mt-1 block text-[11px] text-muted-foreground">
                {t("explorer.template.meta", {
                  workflows: template.workflows.length,
                  skills: template.skills.length,
                  files: template.workspaceFiles,
                })}
              </span>
              {template.integrations.length > 0 && (
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  {t("explorer.template.integrations", {
                    list: template.integrations.join(", "),
                  })}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2">
          <Input
            value={name}
            placeholder={t("explorer.workspace.namePlaceholder")}
            aria-label={t("explorer.template.nameLabel")}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
            }}
          />
          <div className="flex gap-2">
            <Input
              value={workspacePath}
              placeholder={pickable
                ? t("explorer.workspace.pathPlaceholder")
                : t("explorer.workspace.pathPlaceholderManual")}
              aria-label={t("explorer.template.pathLabel")}
              onChange={(event) => setWorkspacePath(event.target.value)}
            />
            <Button
              size="icon"
              variant="outline"
              onClick={pick}
              disabled={!pickable}
              title={pickable
                ? t("explorer.workspace.pickFolder")
                : t("explorer.workspace.pickFolderUnsupported")}
              aria-label={t("explorer.workspace.pickWorkspaceAria")}
            >
              <FolderOpen />
            </Button>
          </div>
          {active && active.roles.length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t("explorer.template.roles", { list: active.roles.join(", ") })}
            </p>
          )}
        </div>

        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            size="sm"
            onClick={() => void submit()}
            disabled={busy || !selected || !name.trim()}
          >
            {busy ? t("explorer.template.submitting") : t("explorer.template.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
