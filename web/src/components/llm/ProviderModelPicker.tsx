import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { ModelCombobox } from "@/components/llm/ModelCombobox";
import { useI18n } from "@/lib/i18n";
import { formatApiError } from "@/lib/api-error";
import type { LlmProvider } from "@/lib/api";
import {
  fetchLlmCatalogModels,
  findProviderAcrossSources,
  type LlmCatalogModel,
} from "@/lib/llm-catalog";

interface Props {
  provider: LlmProvider;
  /** Simpan model baru tanpa menyentuh API key (undefined = key lama dipakai). */
  onSave: (model: string) => Promise<void>;
}

/**
 * Picker model untuk provider yang **sudah tersimpan**.
 *
 * Ini bagian kedua dari alur zero-config: add provider cukup pilih sumber +
 * provider + API key, lalu daftar model katalog muncul di sini dan bisa diganti
 * kapan saja tanpa mengetik id model manual.
 *
 * Provider tersimpan tidak menyimpan id katalog, jadi pencocokan memakai
 * **prefix id model** (katalog OpenRouter memecah provider dari `vendor/model`),
 * lalu `baseUrl` + nama, lalu nama saja — lihat `findCatalogProvider`. Sumber yang
 * dipilih user dicoba lebih dulu, lalu sumber lain, sehingga provider hasil
 * derivasi OpenRouter (`Anthropic`, `OpenAI`, …) dan provider models.dev bisa
 * hidup berdampingan. Provider custom yang tidak ada di katalog mana pun tidak
 * menampilkan picker ini — form manual tetap tersedia.
 */
export function ProviderModelPicker({ provider, onSave }: Props) {
  const { t } = useI18n();
  const [models, setModels] = useState<LlmCatalogModel[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unmatched, setUnmatched] = useState(false);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /**
   * Model saat picker dipasang — dipakai untuk mengenali vendor pemilik provider
   * ini. Dibekukan agar memilih model tidak memicu pencarian ulang (baris provider
   * di-remount lewat `key` setelah simpan, jadi nilai baru tetap terbaca).
   */
  const [anchorModel] = useState(provider.model);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUnmatched(false);
    setModels([]);
    setSourceLabel(null);

    (async () => {
      const found = await findProviderAcrossSources({
        baseUrl: provider.baseUrl,
        name: provider.name,
        model: anchorModel,
      });
      if (cancelled) return;
      if (!found) {
        setUnmatched(true);
        return;
      }
      const detail = await fetchLlmCatalogModels(found.provider.id, { source: found.sourceId });
      if (cancelled) return;
      setModels(detail.models);
      setSourceLabel(detail.sourceLabel);
    })()
      .catch((cause) => {
        if (!cancelled) setError(formatApiError(cause, t("settings.llm.catalog.error")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [provider.baseUrl, provider.name, anchorModel]);

  if (unmatched) return null;

  const pick = async (model: LlmCatalogModel) => {
    if (model.id === provider.model) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(model.id);
    } catch (cause) {
      setSaveError(formatApiError(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Label>{t("settings.llm.catalog.modelLabel")}</Label>
      <ModelCombobox
        models={models}
        loading={loading}
        error={error}
        query={query}
        onQueryChange={setQuery}
        selectedId={provider.model ?? null}
        onSelect={(model) => void pick(model)}
        disabled={saving}
      />
      <p className="text-[10px] text-muted-foreground">
        {saving ? t("settings.llm.catalog.modelSaving") : t("settings.llm.catalog.modelHint")}
        {sourceLabel ? ` ${t("settings.llm.catalog.modelSource", { source: sourceLabel })}` : ""}
      </p>
      {saveError ? <p className="text-xs text-destructive">{saveError}</p> : null}
    </div>
  );
}
