import { Check, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n";
import { filterModels, type LlmCatalogModel, MAX_MODEL_ROWS } from "@/lib/llm-catalog";
import { cn } from "@/lib/utils";

interface Props {
  models: LlmCatalogModel[];
  loading: boolean;
  error: string | null;
  query: string;
  onQueryChange: (value: string) => void;
  selectedId: string | null;
  onSelect: (model: LlmCatalogModel) => void;
  disabled?: boolean;
}

/**
 * Model picker (searchable) untuk satu provider models.dev.
 *
 * Dipakai **setelah** provider tersimpan (`ProviderModelPicker`), bukan saat
 * menambah provider — tambah provider cukup pilih provider + API key.
 *
 * Baris hanya menampilkan nama + id model. Harga, context limit, dan badge
 * kapabilitas sengaja tidak ditampilkan (keputusan LLM-00: form tetap ringkas).
 */
export function ModelCombobox({
  models,
  loading,
  error,
  query,
  onQueryChange,
  selectedId,
  onSelect,
  disabled,
}: Props) {
  const { t } = useI18n();
  const matches = filterModels(models, query);
  const shown = matches.slice(0, MAX_MODEL_ROWS);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t("settings.llm.catalog.searchModel")}
          aria-label={t("settings.llm.catalog.searchModel")}
          className="h-8 pl-7 text-xs"
          disabled={disabled}
        />
      </div>

      {loading ? (
        <div className="flex flex-col gap-1.5">
          {[0, 1, 2].map((row) => <Skeleton key={row} className="h-8 w-full" />)}
        </div>
      ) : error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : shown.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("settings.llm.catalog.modelEmpty")}</p>
      ) : (
        <div
          role="listbox"
          aria-label={t("settings.llm.catalog.modelList")}
          className="scroll-surface max-h-56 overflow-y-auto rounded-md border"
        >
          {shown.map((model) => {
            const active = model.id === selectedId;
            return (
              <button
                key={model.id}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => onSelect(model)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 border-b px-2 py-1 text-left text-xs last:border-b-0",
                  "hover:bg-accent/60",
                  active && "bg-accent",
                )}
              >
                <span className="truncate">{model.name}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="max-w-40 truncate font-mono text-[10px] text-muted-foreground">
                    {model.id}
                  </span>
                  {active ? <Check className="size-3" /> : null}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!loading && !error && matches.length > shown.length ? (
        <p className="text-[10px] text-muted-foreground">
          {t("settings.llm.catalog.showing", {
            shown: shown.length,
            total: matches.length,
          })}
        </p>
      ) : null}
    </div>
  );
}
