import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface TicketLinkOption {
  id: string;
  key: string;
  summary: string;
}

const NONE_VALUE = "__none__";

export function TicketLinkPicker({
  label,
  value,
  options,
  excludeId,
  onChange,
  placeholder,
  emptyLabel,
  className,
}: {
  label: string;
  value: string[];
  options: TicketLinkOption[];
  excludeId?: string;
  onChange: (next: string[]) => void;
  placeholder: string;
  emptyLabel?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const byId = new Map(options.map((option) => [option.id, option]));
  const selected = value.map((id) => ({
    id,
    key: byId.get(id)?.key ?? id,
    summary: byId.get(id)?.summary ?? "",
  }));
  const available = options.filter((option) =>
    option.id !== excludeId && !value.includes(option.id)
  );

  const add = (id: string) => {
    if (!id || id === NONE_VALUE || value.includes(id)) return;
    onChange([...value, id]);
  };
  const remove = (id: string) => onChange(value.filter((item) => item !== id));

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-xs font-medium">{label}</span>
      {selected.length > 0
        ? (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((item) => (
              <Badge key={item.id} variant="secondary" className="gap-1 font-normal">
                <span className="font-mono text-[11px]">{item.key}</span>
                {item.summary
                  ? <span className="max-w-48 truncate text-[11px]">{item.summary}</span>
                  : null}
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground"
                  aria-label={t("tickets.detail.removeLink", { key: item.key })}
                  onClick={() => remove(item.id)}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )
        : emptyLabel
        ? <p className="text-[11px] text-muted-foreground">{emptyLabel}</p>
        : null}
      <Select
        value={NONE_VALUE}
        onValueChange={(next) => {
          add(next);
        }}
        disabled={available.length === 0}
      >
        <SelectTrigger size="sm" className="w-full" aria-label={label}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={NONE_VALUE} disabled>
              {placeholder}
            </SelectItem>
            {available.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                <span className="font-mono">{option.key}</span>
                {option.summary ? ` · ${option.summary}` : ""}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}
