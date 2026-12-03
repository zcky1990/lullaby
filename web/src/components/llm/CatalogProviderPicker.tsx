import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n";
import {
  formatFetchedAt,
  isSelectable,
  type CatalogSourceId,
  type LlmCatalogMeta,
  type LlmCatalogProvider,
  type LlmCatalogSourceInfo,
} from "@/lib/llm-catalog";
import { cn } from "@/lib/utils";

interface Props {
  providers: LlmCatalogProvider[];
  meta: LlmCatalogMeta | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  /** Sumber katalog yang bisa dipilih (OpenRouter = utama). */
  sources: LlmCatalogSourceInfo[];
  sourceId: CatalogSourceId | null;
  onSourceChange: (source: CatalogSourceId) => void;
  selectedId: string | null;
  onSelect: (provider: LlmCatalogProvider) => void;
  onRefresh: () => void;
}

/**
 * Dua dropdown: **sumber katalog** (`openrouter` → provider diturunkan dari prefix
 * id model `vendor/model`, atau `models.dev` → banyak provider dengan API key
 * masing-masing) dan **provider** dari sumber tersebut.
 *
 * Zero-config: tidak ada daftar panjang, pencarian manual, badge dialek, atau
 * harga — Radix `Select` sudah punya typeahead (ketik "anth" untuk melompat).
 *
 * Provider yang dipanggil lewat gateway (katalog OpenRouter) ditandai
 * `· via OpenRouter`, supaya jelas API key mana yang harus ditempel. Provider
 * yang wire format-nya belum didukung tampil disabled dengan penanda
 * "belum didukung".
 */
export function CatalogProviderPicker({
  providers,
  meta,
  loading,
  refreshing,
  error,
  sources,
  sourceId,
  onSourceChange,
  selectedId,
  onSelect,
  onRefresh,
}: Props) {
  const { t } = useI18n();
  const status = meta
    ? t("settings.llm.catalog.status", {
      source: meta.sourceLabel,
      origin: meta.source,
      date: formatFetchedAt(meta.fetchedAt),
    })
    : t("settings.llm.catalog.loading");

  const change = (value: string) => {
    const found = providers.find((provider) => provider.id === value);
    if (found) onSelect(found);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="llm-catalog-source">{t("settings.llm.catalog.sourceLabel")}</Label>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[10px] text-muted-foreground">{status}</span>
            {meta?.stale ? (
              <Badge variant="destructive" title={t("settings.llm.catalog.staleHint")}>
                {t("settings.llm.catalog.stale")}
              </Badge>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="size-6 p-0"
              onClick={onRefresh}
              disabled={refreshing || loading}
              aria-label={t("settings.llm.catalog.refresh")}
              title={t("settings.llm.catalog.refresh")}
            >
              <RefreshCw className={cn("size-3", refreshing && "animate-spin")} />
            </Button>
          </div>
        </div>
        <Select
          value={sourceId ?? undefined}
          onValueChange={(value) => onSourceChange(value as CatalogSourceId)}
          disabled={loading || sources.length === 0}
        >
          <SelectTrigger id="llm-catalog-source" size="sm" className="h-8 text-xs">
            <SelectValue placeholder={t("settings.llm.catalog.sourceLabel")} />
          </SelectTrigger>
          <SelectContent>
            {sources.map((source) => (
              <SelectItem key={source.id} value={source.id}>
                {source.label}
                {source.default ? ` · ${t("settings.llm.catalog.sourceMain")}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[10px] text-muted-foreground">{t("settings.llm.catalog.sourceHint")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="llm-catalog-provider">{t("settings.llm.catalog.providerLabel")}</Label>
        {loading ? (
          <Skeleton className="h-8 w-full" />
        ) : (
          <Select
            value={selectedId ?? undefined}
            onValueChange={change}
            disabled={!providers.length}
          >
            <SelectTrigger id="llm-catalog-provider" size="sm" className="h-8 text-xs">
              <SelectValue placeholder={t("settings.llm.catalog.pickProvider")} />
            </SelectTrigger>
            <SelectContent>
              {providers.map((provider) => {
                const selectable = isSelectable(provider);
                return (
                  <SelectItem key={provider.id} value={provider.id} disabled={!selectable}>
                    {provider.name}
                    {provider.via
                      ? ` · ${t("settings.llm.catalog.via", { source: provider.via })}`
                      : ""}
                    {selectable ? null : ` · ${t("settings.llm.catalog.notSupported")}`}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        )}
        {!loading && !error && providers.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("settings.llm.catalog.emptySource")}</p>
        ) : null}
      </div>

      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
