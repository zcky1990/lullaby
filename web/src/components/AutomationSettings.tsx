import { useEffect, useState } from "react";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import { api, type AutomationSettings as AutomationSettingsPayload } from "@/lib/api";

type ToggleKey = keyof AutomationSettingsPayload;

const DEFAULTS: AutomationSettingsPayload = {
  autoBuildOnInProgress: false,
  autoBuildIsolatedWorktree: false,
  autoTransitionAfterBuild: false,
  autoOpenPrAfterReview: false,
};

export function AutomationSettings() {
  const [settings, setSettings] = useState<AutomationSettingsPayload>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<ToggleKey | null>(null);
  const [error, setError] = useState<string | undefined>();
  const { t } = useI18n();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    api
      .getAutomationSettings()
      .then((res) => {
        if (!cancelled) setSettings({ ...DEFAULTS, ...res });
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (key: ToggleKey, next: boolean) => {
    setBusy(key);
    setError(undefined);
    try {
      const res = await api.saveAutomationSettings({ ...settings, [key]: next });
      setSettings({ ...DEFAULTS, ...res });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const rows: { key: ToggleKey; label: string; description: string }[] = [
    {
      key: "autoBuildOnInProgress",
      label: t("settings.automation.autoBuild"),
      description: t("settings.automation.autoBuildDescription"),
    },
    {
      key: "autoBuildIsolatedWorktree",
      label: t("settings.automation.autoBuildIsolated"),
      description: t("settings.automation.autoBuildIsolatedDescription"),
    },
    {
      key: "autoTransitionAfterBuild",
      label: t("settings.automation.autoTransition"),
      description: t("settings.automation.autoTransitionDescription"),
    },
    {
      key: "autoOpenPrAfterReview",
      label: t("settings.automation.autoOpenPr"),
      description: t("settings.automation.autoOpenPrDescription"),
    },
  ];

  return (
    <section className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
          {t("settings.automation.title")}
        </h2>
        <p className="text-xs text-muted-foreground">
          {t("settings.automation.descriptionPrefix")}{" "}
          <span className="font-medium">To Do</span>{" "}
          {t("settings.automation.descriptionMid")}{" "}
          <span className="font-medium">In Progress</span>{" "}
          {t("settings.automation.descriptionOutro")}
        </p>
        <Separator />
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner />
          {t("settings.automation.loading")}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <div
              key={row.key}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-xs font-medium">{row.label}</span>
                <span className="text-xs text-muted-foreground">{row.description}</span>
              </div>
              <Switch
                checked={settings[row.key]}
                onCheckedChange={(next) => void save(row.key, next)}
                disabled={busy !== null}
                aria-label={row.label}
              />
            </div>
          ))}
        </div>
      )}

      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </section>
  );
}
