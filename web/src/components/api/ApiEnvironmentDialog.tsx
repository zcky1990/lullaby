/**
 * Dialog Environment (LOCAL-B8800A).
 *
 * - CRUD environment + variabel key/value/enabled/**secret**.
 * - Nilai secret tidak pernah ditampilkan penuh (kosong + `hasValue`), disimpan
 *   terenkripsi di SQLite; ada catatan eksplisit "tidak ikut ke git".
 * - Peringatan bila user menempel token ke variabel non-secret.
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
import { useI18n } from "@/lib/i18n";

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
    try {
      const list = await apiClientApi.listEnvironments(projectId, collectionId);
      setEnvironments(list.length > 0 ? list : [emptyEnvironment()]);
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

  const save = async () => {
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

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("api.env.title")}</DialogTitle>
          <DialogDescription>{t("api.env.secretNote")}</DialogDescription>
        </DialogHeader>

        {loading
          ? <p className="text-xs text-muted-foreground">{t("api.common.loading")}</p>
          : (
            <div className="flex min-h-0 flex-col gap-2">
              {error
                ? (
                  <p className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive">
                    {error}
                  </p>
                )
                : null}

              <div className="flex flex-wrap items-center gap-1">
                {environments.map((environment, index) => (
                  <Button
                    key={`${environment.name}:${index}`}
                    size="sm"
                    variant={index === activeIndex ? "secondary" : "ghost"}
                    className="h-7 text-[11px]"
                    onClick={() => setActiveIndex(index)}
                  >
                    {environment.name || "—"}
                    {environment.isDefault
                      ? (
                        <Badge variant="outline" className="ml-1 px-1 py-0 text-[9px]">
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
              </div>

              {active
                ? (
                  <>
                    <div className="flex items-end gap-2">
                      <div className="grid flex-1 gap-1">
                        <span className="text-[11px] text-muted-foreground">
                          {t("api.env.name")}
                        </span>
                        <Input
                          value={active.name}
                          onChange={(event) => updateActive({ name: event.target.value })}
                          className="h-8 text-xs"
                        />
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

                    <div className="max-h-64 overflow-y-auto rounded border border-border/60">
                      <table className="w-full text-[11px]">
                        <thead className="bg-muted/40 text-left text-muted-foreground">
                          <tr>
                            <th className="px-2 py-1">{t("api.request.key")}</th>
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
                                  className="h-6 text-[11px]"
                                />
                              </td>
                              <td className="px-1 py-1">
                                <div className="flex items-center gap-1">
                                  <Input
                                    type={variable.secret ? "password" : "text"}
                                    value={variable.value}
                                    placeholder={variable.hasValue ? "••••••••" : ""}
                                    onChange={(event) =>
                                      updateVariable(index, { value: event.target.value })}
                                    className="h-6 text-[11px]"
                                  />
                                  {looksSecret(variable)
                                    ? (
                                      <span
                                        title={t("api.env.secretWarning")}
                                        className="text-amber-500"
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
          <Button size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? t("api.common.loading") : t("api.env.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
