import { useCallback, useEffect, useState } from "react";
import { FileText, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import {
  createProjectMemory,
  deleteProjectMemory,
  fetchProjectContext,
  type ProjectContextPayload,
  saveProjectContextSettings,
} from "@/lib/project-context-api";

interface Props {
  projectId: string;
  workspacePath?: string | null;
}

type Busy = "rules" | "memory" | "add" | "reload" | null;

/**
 * NEXT-2 (LOCAL-78B1CF): Project Settings → **Project rules & memory**.
 *
 * - Sakelar **Project rules**: auto-load `AGENTS.md` / `CLAUDE.md` /
 *   `.lullaby/rules.md` / `.lullaby/rules/*.md` ke system prompt chat.
 * - Sakelar **Project memory**: injeksi memori project (maks. N teratas,
 *   dipilih berdasarkan relevansi) ke system prompt.
 * - Daftar file aturan yang terdeteksi (path + jumlah karakter + penanda
 *   terpotong) dan CRUD memori project.
 */
export function ProjectContextSettings({ projectId, workspacePath }: Props) {
  const { t } = useI18n();
  const [payload, setPayload] = useState<ProjectContextPayload | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError(undefined);
    try {
      setPayload(await fetchProjectContext(projectId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setLoading(true);
    setPayload(null);
    setDraft("");
    void load();
  }, [load]);

  const toggleSetting = async (patch: { rulesEnabled?: boolean; memoryEnabled?: boolean }) => {
    setBusy(patch.rulesEnabled === undefined ? "memory" : "rules");
    setError(undefined);
    try {
      setPayload(await saveProjectContextSettings(projectId, patch));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const addMemory = async () => {
    const content = draft.trim();
    if (!content || busy) return;
    setBusy("add");
    setError(undefined);
    try {
      setPayload(await createProjectMemory(projectId, content));
      setDraft("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const removeMemory = async (memoryId: string) => {
    if (busy) return;
    setBusy("memory");
    setError(undefined);
    try {
      setPayload(await deleteProjectMemory(projectId, memoryId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" />
        {t("projectContext.loading")}
      </p>
    );
  }

  const limits = payload?.limits;
  const rules = payload?.rules;
  const memories = payload?.memories ?? [];
  const hasWorkspace = Boolean(workspacePath?.trim());

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h2 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            {t("projectContext.rulesTitle")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("projectContext.rulesDescription")}
          </p>
          <Separator />
        </div>

        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium">{t("projectContext.rulesToggle")}</span>
            <span className="text-xs text-muted-foreground">
              {hasWorkspace
                ? t("projectContext.rulesToggleHint", {
                  limit: limits?.maxRulesTotalChars ?? 0,
                })
                : t("projectContext.rulesNeedWorkspace")}
            </span>
          </div>
          <Switch
            checked={payload?.rulesEnabled ?? true}
            onCheckedChange={(next) => void toggleSetting({ rulesEnabled: next })}
            disabled={busy !== null}
            aria-label={t("projectContext.rulesToggle")}
          />
        </div>

        {!hasWorkspace
          ? null
          : rules && rules.files.length > 0
          ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs text-muted-foreground">
                {t("projectContext.rulesDetected", { count: rules.files.length })}
              </span>
              <div className="flex flex-wrap gap-1">
                {rules.files.map((file) => (
                  <Badge key={file.path} variant="secondary" className="gap-1 text-[10px]">
                    <FileText className="size-3" />
                    {file.path}
                    <span className="text-muted-foreground">
                      {t("projectContext.rulesChars", { chars: file.chars })}
                    </span>
                    {file.truncated
                      ? (
                        <span className="text-destructive">
                          {t("projectContext.rulesTruncated")}
                        </span>
                      )
                      : null}
                  </Badge>
                ))}
              </div>
              {rules.skipped.length > 0
                ? (
                  <span className="text-xs text-destructive">
                    {t("projectContext.rulesSkipped", { count: rules.skipped.length })}
                  </span>
                )
                : null}
            </div>
          )
          : (
            <div className="flex flex-col gap-1 text-xs text-muted-foreground">
              <span>{t("projectContext.rulesNone")}</span>
              <span className="font-mono text-[11px]">
                {[...(rules?.candidates ?? []), `${rules?.directory ?? ".lullaby/rules"}/*.md`]
                  .join(" · ")}
              </span>
            </div>
          )}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h2 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            {t("projectContext.memoryTitle")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("projectContext.memoryDescription", {
              items: limits?.maxInjectedMemories ?? 0,
            })}
          </p>
          <Separator />
        </div>

        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium">{t("projectContext.memoryToggle")}</span>
            <span className="text-xs text-muted-foreground">
              {t("projectContext.memoryToggleHint", {
                chars: limits?.maxInjectedMemoryChars ?? 0,
              })}
            </span>
          </div>
          <Switch
            checked={payload?.memoryEnabled ?? true}
            onCheckedChange={(next) => void toggleSetting({ memoryEnabled: next })}
            disabled={busy !== null}
            aria-label={t("projectContext.memoryToggle")}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="project-memory-input">{t("projectContext.memoryAddLabel")}</Label>
          <Textarea
            id="project-memory-input"
            value={draft}
            rows={3}
            placeholder={t("projectContext.memoryPlaceholder")}
            maxLength={limits?.maxMemoryChars ?? 500}
            onChange={(event) => setDraft(event.target.value)}
            disabled={busy !== null}
          />
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={addMemory}
              disabled={busy !== null || !draft.trim()}
              data-icon="inline-start"
            >
              {busy === "add" ? <Loader2 className="animate-spin" /> : <Plus />}
              {t("projectContext.memoryAdd")}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t("projectContext.memoryCount", { count: memories.length })}
            </span>
            {limits
              ? (
                <span className="text-xs text-muted-foreground">
                  {t("projectContext.memoryHint", { chars: limits.maxMemoryChars })}
                </span>
              )
              : null}
          </div>
        </div>

        {memories.length === 0
          ? <p className="text-xs text-muted-foreground">{t("projectContext.memoryEmpty")}</p>
          : (
            <ul className="flex flex-col gap-2">
              {memories.map((memory) => (
                <li
                  key={memory.id}
                  className="flex items-start justify-between gap-2 rounded-md border p-2"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-xs whitespace-pre-wrap break-words">
                      {memory.content}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {memory.createdAt}
                    </span>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="shrink-0"
                    onClick={() => void removeMemory(memory.id)}
                    disabled={busy !== null}
                    aria-label={t("projectContext.memoryDelete")}
                    title={t("projectContext.memoryDelete")}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
      </section>

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setBusy("reload");
            void load().finally(() => setBusy(null));
          }}
          disabled={busy !== null}
          data-icon="inline-start"
        >
          {busy === "reload" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          {t("projectContext.reload")}
        </Button>
        {error ? <Badge variant="destructive">{error}</Badge> : null}
      </div>
    </div>
  );
}
