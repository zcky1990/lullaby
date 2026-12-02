/**
 * Dialog Environment (LOCAL-B8800A).
 *
 * - CRUD environment + variabel key/value/enabled/**secret**.
 * - Environment bisa dihapus (minimal satu harus tersisa) dan nama wajib slug;
 *   tombol Simpan menolak nama kosong/spasi (server memakai skema `apiSlug`).
 * - Nilai secret tidak pernah ditampilkan penuh (kosong + `hasValue`), disimpan
 *   terenkripsi di SQLite; ada catatan eksplisit "tidak ikut ke git".
 * - Peringatan bila user menempel token ke variabel non-secret.
 *
 * Layout: isi dialog dibatasi `max-h` + scroll, tabel `table-fixed` supaya nilai
 * panjang tidak melebarkan dialog.
 */
import { useCallback, useEffect, useState } from "react";
import { EyeOff, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { Switch } from "@/components/ui/switch";
import { apiClientApi, type ApiEnvironment, type ApiVariable } from "@/lib/api-collections";
import { canSaveEnvironments, validEnvironmentName } from "@/lib/api-collection-flow";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  projectId: string;
  collectionId: string;
  onClose: () => void;
  onSaved: () => void;
}

const TOKEN_HINT = /(token|secret|password|apikey|api_key|bearer|credential|private)/i;

function emptyEnvironment(): ApiEnvironment {
  return { name: "dev", variables: [], isDefault: true };
}

export function ApiEnvironmentDialog({ projectId, collectionId, onClose, onSaved }: Props) {
  const { t } = useI18n();
  const [environments, setEnvironments] = useState<ApiEnvironment[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiClientApi.listEnvironments(projectId, collectionId);
      setEnvironments(list.length > 0 ? list : [emptyEnvironment()]);
      setActiveIndex(0);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId, collectionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = environments[activeIndex];

  const updateActive = (patch: Partial<ApiEnvironment>) => {
    setEnvironments((current) =>
      current.map((environment, index) =>
        index === activeIndex ? { ...environment, ...patch } : environment
      )
    );
  };

  const updateVariable = (index: number, patch: Partial<ApiVariable>) => {
    if (!active) return;
    updateActive({
      variables: active.variables.map((variable, position) =>
        position === index ? { ...variable, ...patch } : variable
      ),
    });
  };

  const addVariable = () => {
    if (!active) return;
    updateActive({
      variables: [...active.variables, { key: "", value: "", enabled: true, secret: false }],
    });
  };

  /** Hapus environment aktif; minimal satu harus tersisa (dipakai `send`). */
  const removeEnvironment = (index: number) => {
    if (environments.length <= 1) return;
    const next = environments.filter((_, position) => position !== index);
    // Pastikan selalu ada environment default setelah penghapusan.
    if (!next.some((environment) => environment.isDefault)) {
      next[0] = { ...next[0], isDefault: true };
    }
    setEnvironments(next);
    setActiveIndex(Math.max(0, Math.min(index, next.length - 1)));
  };

  const save = async () => {
    if (!canSaveEnvironments(environments)) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await apiClientApi.saveEnvironments(projectId, collectionId, environments);
      setEnvironments(saved.length > 0 ? saved : [emptyEnvironment()]);
      onSaved();
      onClose();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const looksSecret = (variable: ApiVariable) =>
    !variable.secret && TOKEN_HINT.test(variable.key) && variable.value.length > 0;

  const saveable = canSaveEnvironments(environments);
  const activeInvalid = !!active && !validEnvironmentName(active.name);

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("api.env.title")}</DialogTitle>
          <DialogDescription className="break-words">{t("api.env.secretNote")}</DialogDescription>
        </DialogHeader>

        {loading
          ? <p className="text-xs text-muted-foreground">{t("api.common.loading")}</p>
          : (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
              {error
                ? (
                  <p className="rounded bg-destructive/10 px-2 py-1 text-xs break-words text-destructive">
                    {error}
                  </p>
                )
                : null}

              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {environments.map((environment, index) => (
                  <Button
                    key={`${environment.name}:${index}`}
                    size="sm"
                    variant={index === activeIndex ? "secondary" : "ghost"}
                    className="h-7 max-w-40 min-w-0 justify-start text-[11px]"
                    title={environment.name || "—"}
                    onClick={() => setActiveIndex(index)}
                  >
                    <span className="truncate">{environment.name || "—"}</span>
                    {environment.isDefault
                      ? (
                        <Badge variant="outline" className="ml-1 shrink-0 px-1 py-0 text-[9px]">
                          {t("api.env.default")}
                        </Badge>
                      )
                      : null}
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-[11px]"
                  onClick={() => {
                    setEnvironments((current) => [...current, {
                      name: `env${current.length + 1}`,
                      variables: [],
                      isDefault: false,
                    }]);
                    setActiveIndex(environments.length);
                  }}
                >
                  <Plus className="mr-1 size-3" />
                  {t("api.env.add")}
                </Button>
                {environments.length > 1
                  ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-[11px] text-destructive"
                      title={t("api.env.remove")}
                      onClick={() => removeEnvironment(activeIndex)}
                    >
                      <Trash2 className="mr-1 size-3" />
                      {t("api.env.remove")}
                    </Button>
                  )
                  : null}
              </div>

              {active
                ? (
                  <>
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="grid min-w-0 flex-1 gap-1">
                        <span className="text-[11px] text-muted-foreground">
                          {t("api.env.name")}
                        </span>
                        <Input
                          value={active.name}
                          onChange={(event) => updateActive({ name: event.target.value })}
                          className={cn(
                            "h-8 font-mono text-xs",
                            activeInvalid && "border-destructive",
                          )}
                        />
                        {activeInvalid
                          ? (
                            <span className="text-[10px] break-words text-destructive">
                              {t("api.env.invalidName")}
                            </span>
                          )
                          : null}
                      </div>
                      <label className="flex items-center gap-1 pb-1.5 text-[11px]">
                        <Switch
                          checked={active.isDefault}
                          onCheckedChange={(checked) => {
                            setEnvironments((current) =>
                              current.map((environment, index) => ({
                                ...environment,
                                isDefault: index === activeIndex ? checked : false,
                              }))
                            );
                          }}
                        />
                        {t("api.env.default")}
                      </label>
                    </div>

                    <div className="min-w-0 overflow-x-auto rounded border border-border/60">
                      <table className="w-full table-fixed text-[11px]">
                        <thead className="bg-muted/40 text-left text-muted-foreground">
                          <tr>
                            <th className="w-[30%] px-2 py-1">{t("api.request.key")}</th>
                            <th className="px-2 py-1">{t("api.request.value")}</th>
                            <th className="w-16 px-2 py-1">{t("api.env.secret")}</th>
                            <th className="w-16 px-2 py-1">{t("api.request.enabled")}</th>
                            <th className="w-8" />
                          </tr>
                        </thead>
                        <tbody>
                          {active.variables.map((variable, index) => (
                            <tr key={index} className="border-t border-border/40">
                              <td className="px-1 py-1">
                                <Input
                                  value={variable.key}
                                  onChange={(event) =>
                                    updateVariable(index, { key: event.target.value })}
                                  className="h-6 w-full font-mono text-[11px]"
                                />
                              </td>
                              <td className="px-1 py-1">
                                <div className="flex min-w-0 items-center gap-1">
                                  <Input
                                    type={variable.secret ? "password" : "text"}
                                    value={variable.value}
                                    placeholder={variable.hasValue ? "••••••••" : ""}
                                    onChange={(event) =>
                                      updateVariable(index, { value: event.target.value })}
                                    className="h-6 w-full min-w-0 font-mono text-[11px]"
                                  />
                                  {looksSecret(variable)
                                    ? (
                                      <span
                                        title={t("api.env.secretWarning")}
                                        className="shrink-0 text-amber-500"
                                      >
                                        <EyeOff className="size-3.5" />
                                      </span>
                                    )
                                    : null}
                                </div>
                              </td>
                              <td className="px-2 py-1 text-center">
                                <Switch
                                  checked={variable.secret}
                                  onCheckedChange={(checked) =>
                                    updateVariable(index, { secret: checked })}
                                />
                              </td>
                              <td className="px-2 py-1 text-center">
                                <Switch
                                  checked={variable.enabled}
                                  onCheckedChange={(checked) =>
                                    updateVariable(index, { enabled: checked })}
                                />
                              </td>
                              <td className="px-1 py-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="size-5 text-destructive"
                                  onClick={() =>
                                    updateActive({
                                      variables: active.variables.filter((_, position) =>
                                        position !== index
                                      ),
                                    })}
                                >
                                  <Trash2 className="size-3" />
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 self-start text-[11px]"
                      onClick={addVariable}
                    >
                      <Plus className="mr-1 size-3" />
                      {t("api.env.addVariable")}
                    </Button>
                  </>
                )
                : null}
            </div>
          )}

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t("api.env.cancel")}
          </Button>
          <Button
            size="sm"
            disabled={saving || loading || !saveable}
            title={saveable ? undefined : t("api.env.invalidName")}
            onClick={() => void save()}
          >
            {saving ? t("api.common.loading") : t("api.env.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
