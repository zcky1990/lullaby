import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CliProviderIcon } from "@/components/cli/CliAgentIcon";
import { useI18n } from "@/lib/i18n";
import { isCliLlmProvider, type LlmProvider } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Props {
  providers: LlmProvider[];
  providerId: string;
  modelId: string;
  disabled?: boolean;
  className?: string;
  onChange: (next: { providerId: string; modelId: string }) => void;
}

export function LlmProviderModelSelect({
  providers,
  providerId,
  disabled,
  className,
  onChange,
}: Props) {
  const { t } = useI18n();

  return (
    <Select
      value={providerId || undefined}
      onValueChange={(next) => onChange({ providerId: next, modelId: "" })}
      disabled={providers.length === 0 || disabled}
    >
      <SelectTrigger
        size="sm"
        className={cn(
          "h-7 min-w-0 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0 data-[size=sm]:h-7",
          className,
        )}
        aria-label={t("settings.llm.model.aria")}
      >
        <SelectValue placeholder={t("settings.llm.model.placeholder")} />
      </SelectTrigger>
      <SelectContent className="min-w-[14rem]">
        {providers.map((provider) => (
          <SelectGroup key={provider.id}>
            <SelectLabel className="text-xs">{provider.name}</SelectLabel>
            <SelectItem value={provider.id} className="text-xs">
              <span className="flex items-center gap-2">
                <CliProviderIcon
                  provider={provider.provider}
                  className="size-3.5"
                />
                <span>
                  {provider.model ? provider.model : provider.name}
                  {isCliLlmProvider(provider) ? ` ${t("settings.llm.cli.badgeParen")}` : ""}
                </span>
              </span>
            </SelectItem>
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
