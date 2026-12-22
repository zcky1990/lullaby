import { useState } from "react";
import { Trash2 } from "lucide-react";
import { CliAgentIcon } from "@/components/cli/CliAgentIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import { formatApiError } from "@/lib/api-error";
import {
  api,
  type LlmCliConfig,
  type LlmProvider,
  type LlmProviderPayload,
  type TestResult,
} from "@/lib/api";

type CliKind = "cursor-cli" | "antigravity-cli";

interface Props {
  provider?: LlmProvider | null;
  onSave: (payload: LlmProviderPayload) => Promise<void>;
  onTest: (payload: LlmProviderPayload, providerId?: string) => Promise<TestResult>;
  onDelete?: () => Promise<void>;
  onCancel?: () => void;
}

function asCliConfig(raw: LlmProvider["config"]): LlmCliConfig {
  if (!raw || typeof raw !== "object") return {};
  return raw as LlmCliConfig;
}

function defaultName(kind: CliKind): string {
  return kind === "cursor-cli" ? "Cursor CLI" : "Antigravity CLI";
}

export function LlmCliProviderForm({ provider, onSave, onTest, onDelete, onCancel }: Props) {
  const { t } = useI18n();
  const initialKind: CliKind = provider?.provider === "antigravity-cli"
    ? "antigravity-cli"
    : "cursor-cli";
  const initialConfig = asCliConfig(provider?.config);
  const [kind, setKind] = useState<CliKind>(initialKind);
  const [name, setName] = useState(provider?.name ?? defaultName(initialKind));
  const [model, setModel] = useState(provider?.model ?? "");
  const [apiKey, setApiKey] = useState("");
  const [command, setCommand] = useState(initialConfig.command ?? "");
  const [timeoutSec, setTimeoutSec] = useState(String(initialConfig.timeoutSec ?? 300));
  const [sandbox, setSandbox] = useState<LlmCliConfig["sandbox"]>(initialConfig.sandbox ?? "default");
  const [allowEdits, setAllowEdits] = useState(initialConfig.allowEdits !== false);
  const [autoApprove, setAutoApprove] = useState(initialConfig.autoApprove !== false);
  const [models, setModels] = useState<Array<{ id: string; label: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  const suffix = provider?.id ?? "new-cli";

  const payload = (): LlmProviderPayload => {
    const timeout = Number(timeoutSec);
    const config: LlmCliConfig = {
      ...(command.trim() ? { command: command.trim() } : {}),
      sandbox: sandbox ?? "default",
      allowEdits,
      autoApprove,
      ...(Number.isFinite(timeout) ? { timeoutSec: timeout } : {}),
    };
    return {
      name: name.trim() || defaultName(kind),
      provider: kind,
      model: model.trim() || undefined,
      apiKey: apiKey.trim() || undefined,
      mode: "cli",
      config,
    };
  };

  const save = async () => {
    setBusy(true);
    setSaved(false);
    setResult(null);
    try {
      await onSave(payload());
      setSaved(true);
    } catch (error) {
      setResult({ ok: false, message: formatApiError(error), latencyMs: 0 });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await onTest(payload(), provider?.id));
    } catch (error) {
      setResult({ ok: false, message: formatApiError(error), latencyMs: 0 });
    } finally {
      setBusy(false);
    }
  };

  const loadModels = async () => {
    setBusy(true);
    setResult(null);
    try {
      const data = await api.listCliModels({
        provider: kind,
        command: command.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
        providerId: provider?.id,
      });
      setModels(data.models);
      if (!model && data.models[0]?.id) setModel(data.models[0].id);
      setResult({
        ok: true,
        message: t("settings.llm.cli.modelsLoaded", { count: String(data.models.length) }),
        latencyMs: 0,
      });
    } catch (error) {
      setResult({ ok: false, message: formatApiError(error), latencyMs: 0 });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!onDelete) return;
    if (!confirm(t("settings.llm.form.confirmDelete"))) return;
    setBusy(true);
    try {
      await onDelete();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`llm-cli-${suffix}-kind`}>{t("settings.llm.cli.kind")}</Label>
          <Select
            value={kind}
            onValueChange={(value) => {
              const next = value as CliKind;
              setKind(next);
              if (!provider) setName(defaultName(next));
            }}
          >
            <SelectTrigger id={`llm-cli-${suffix}-kind`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="cursor-cli">
                  <span className="flex items-center gap-2">
                    <CliAgentIcon kind="cursor" className="size-3.5" />
                    {t("settings.llm.cli.cursor")}
                  </span>
                </SelectItem>
                <SelectItem value="antigravity-cli">
                  <span className="flex items-center gap-2">
                    <CliAgentIcon kind="antigravity" className="size-3.5" />
                    {t("settings.llm.cli.antigravity")}
                  </span>
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`llm-cli-${suffix}-name`}>{t("settings.llm.cli.name")}</Label>
          <Input
            id={`llm-cli-${suffix}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor={`llm-cli-${suffix}-model`}>{t("settings.llm.cli.model")}</Label>
          <div className="flex gap-2">
            <Input
              id={`llm-cli-${suffix}-model`}
              value={model}
              placeholder={t("settings.llm.cli.modelPlaceholder")}
              onChange={(event) => setModel(event.target.value)}
            />
            <Button type="button" size="sm" variant="outline" onClick={() => void loadModels()} disabled={busy}>
              {t("settings.llm.cli.loadModels")}
            </Button>
          </div>
          {models.length > 0 ? (
            <Select value={model || undefined} onValueChange={setModel}>
              <SelectTrigger>
                <SelectValue placeholder={t("settings.llm.cli.pickModel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {models.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : null}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`llm-cli-${suffix}-key`}>{t("settings.llm.cli.apiKey")}</Label>
          <Input
            id={`llm-cli-${suffix}-key`}
            type="password"
            autoComplete="off"
            value={apiKey}
            placeholder={
              provider?.hasApiKey || provider?.apiKey
                ? t("settings.llm.form.savedPlaceholder")
                : t("settings.llm.cli.apiKeyPlaceholder")
            }
            onChange={(event) => setApiKey(event.target.value)}
          />
          <p className="text-[10px] text-muted-foreground">{t("settings.llm.cli.apiKeyHint")}</p>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`llm-cli-${suffix}-command`}>{t("settings.llm.cli.command")}</Label>
          <Input
            id={`llm-cli-${suffix}-command`}
            value={command}
            placeholder={
              kind === "cursor-cli"
                ? t("settings.llm.cli.commandCursor")
                : t("settings.llm.cli.commandAgy")
            }
            onChange={(event) => setCommand(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`llm-cli-${suffix}-timeout`}>{t("settings.llm.cli.timeout")}</Label>
          <Input
            id={`llm-cli-${suffix}-timeout`}
            type="number"
            min={30}
            max={1800}
            value={timeoutSec}
            onChange={(event) => setTimeoutSec(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`llm-cli-${suffix}-sandbox`}>{t("settings.llm.cli.sandbox")}</Label>
          <Select
            value={sandbox ?? "default"}
            onValueChange={(value) => setSandbox(value as LlmCliConfig["sandbox"])}
          >
            <SelectTrigger id={`llm-cli-${suffix}-sandbox`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="default">{t("settings.llm.cli.sandboxDefault")}</SelectItem>
                <SelectItem value="enabled">{t("settings.llm.cli.sandboxEnabled")}</SelectItem>
                <SelectItem value="disabled">{t("settings.llm.cli.sandboxDisabled")}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center justify-between gap-2 sm:col-span-2">
          <Label htmlFor={`llm-cli-${suffix}-edits`}>{t("settings.llm.cli.allowEdits")}</Label>
          <Switch
            id={`llm-cli-${suffix}-edits`}
            checked={allowEdits}
            onCheckedChange={setAllowEdits}
          />
        </div>
        <div className="flex items-center justify-between gap-2 sm:col-span-2">
          <Label htmlFor={`llm-cli-${suffix}-approve`}>{t("settings.llm.cli.autoApprove")}</Label>
          <Switch
            id={`llm-cli-${suffix}-approve`}
            checked={autoApprove}
            onCheckedChange={setAutoApprove}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void save()} disabled={busy}>
          {t("common.save")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void test()} disabled={busy}>
          {t("settings.llm.form.testConnection")}
        </Button>
        {provider && onDelete ? (
          <Button size="sm" variant="ghost" onClick={() => void remove()} disabled={busy} data-icon="inline-start">
            <Trash2 />
            {t("common.delete")}
          </Button>
        ) : null}
        {onCancel ? (
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            {t("common.cancel")}
          </Button>
        ) : null}
        {saved ? <Badge variant="success">{t("common.saved")}</Badge> : null}
        {result ? (
          <span className={`text-xs ${result.ok ? "text-success" : "text-destructive"}`}>
            {result.message} ({result.latencyMs}ms)
          </span>
        ) : null}
      </div>
    </div>
  );
}
