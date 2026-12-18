import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CODE_HOST_PROVIDERS,
  type CodeHostProvider,
  codeHostLabel,
  type CodeHostState,
  fetchCodeHostState,
  saveCodeHostProvider,
} from "@/lib/code-host";
import { useI18n } from "@/lib/i18n";

interface Props {
  projectId: string;
  /** Kind integrasi yang sudah ada di project (mis. `["github","gitlab"]`). */
  configuredKinds: string[];
}

/**
 * NEXT-8 (`LOCAL-5E7F94`): pemilih provider code hosting di Project Settings →
 * Code. Provider aktif dipakai tombol "Buat PR" di tab Git, PR Inbox, dan
 * Automation `autoOpenPrAfterReview`.
 */
export function CodeHostSettings({ projectId, configuredKinds }: Props) {
  const { t } = useI18n();
  const [state, setState] = useState<CodeHostState | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    setError(undefined);
    try {
      setState(await fetchCodeHostState(projectId));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);

  useEffect(() => {
    setState(null);
    setSaved(false);
    void load();
  }, [load]);

  const options = CODE_HOST_PROVIDERS.filter((provider) =>
    configuredKinds.includes(provider) ||
    (state?.providers ?? []).some((item) =>
      item.provider === provider && item.configured
    )
  );

  if (options.length === 0) return null;

  const choose = async (provider: CodeHostProvider) => {
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setError(undefined);
    try {
      setState(await saveCodeHostProvider(projectId, provider));
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const active = state?.active ?? null;
  const status = state?.providers.find((item) => item.provider === active);

  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="code-host-provider">{t("settings.codeHost.providerLabel")}</Label>
        <p className="text-xs text-muted-foreground">{t("settings.codeHost.description")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={active ?? options[0]}
          onValueChange={(value) => void choose(value as CodeHostProvider)}
          disabled={busy}
        >
          <SelectTrigger id="code-host-provider" className="w-48">
            <SelectValue placeholder={t("settings.codeHost.providerLabel")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {options.map((provider) => (
                <SelectItem key={provider} value={provider}>
                  {codeHostLabel(provider)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {saved ? <Badge variant="success">{t("common.saved")}</Badge> : null}
        {status && !status.ready && status.error
          ? <Badge variant="destructive">{status.error}</Badge>
          : null}
        {error ? <Badge variant="destructive">{error}</Badge> : null}
      </div>
    </div>
  );
}
