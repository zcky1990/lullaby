import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { CatalogProviderPicker } from "@/components/llm/CatalogProviderPicker";
import { LlmProviderForm } from "@/components/LlmProviderForm";
import { LlmCliProviderForm } from "@/components/llm/LlmCliProviderForm";
import { useI18n } from "@/lib/i18n";
import { formatApiError } from "@/lib/api-error";
import type { LlmProviderPayload, TestResult } from "@/lib/api";
import {
  catalogToPayload,
  type CatalogSourceId,
  fetchLlmCatalogModels,
  getCatalogIndex,
  getCatalogSources,
  isSelectable,
  type LlmCatalogMeta,
  type LlmCatalogProvider,
  type LlmCatalogSourceInfo,
  saveCatalogSource,
} from "@/lib/llm-catalog";

interface Props {
  onSave: (payload: LlmProviderPayload) => Promise<void>;
  onTest: (payload: LlmProviderPayload, providerId?: string) => Promise<TestResult>;
  onCancel?: () => void;
}

type Tab = "catalog" | "custom" | "cli";

/**
 * Form tambah provider LLM — **zero-config**: pilih sumber katalog, pilih
 * provider, tempel API key, selesai.
 *
 * Sumber katalog bisa diganti dari dropdown:
 * - **OpenRouter** (utama) — provider diturunkan dari prefix id model
 *   (`anthropic/…` → Anthropic, `openai/…` → OpenAI, `google/…` → Google, …).
 *   Semua dipanggil lewat gateway OpenRouter dengan satu API key, sehingga baris
 *   provider ditandai `· via OpenRouter` dan placeholder key-nya
 *   `OPENROUTER_API_KEY`.
 * - **models.dev** — banyak provider, masing-masing dengan API key + base URL.
 *
 * Model tidak dipilih di sini: provider baru langsung memakai
 * `provider.defaultModel`, lalu model bisa diganti kapan saja dari daftar katalog
 * provider tersebut di daftar provider (`ProviderModelPicker`). Harga, context
 * limit, dan badge kapabilitas sengaja tidak ditampilkan supaya form tetap satu
 * layar.
 *
 * Tab **Custom** memakai `LlmProviderForm` lama untuk endpoint yang tidak ada di
 * katalog (proxy internal, Ollama di host lain, dsb).
 */
export function LlmCatalogCreateForm({ onSave, onTest, onCancel }: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("catalog");

  const [sources, setSources] = useState<LlmCatalogSourceInfo[]>([]);
  const [sourceId, setSourceId] = useState<CatalogSourceId | null>(null);

  const [providers, setProviders] = useState<LlmCatalogProvider[]>([]);
  const [meta, setMeta] = useState<LlmCatalogMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedProvider, setSelectedProvider] = useState<LlmCatalogProvider | null>(null);
  const [model, setModel] = useState("");
  const [resolvingModel, setResolvingModel] = useState(false);

  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  /**
   * Pilih provider + tentukan model awal. Normalnya model awal sudah dibawa
   * backend (`defaultModel`); snapshot lama belum punya field itu, jadi daftar
   * model diambil sekali sebagai cadangan.
   */
  const selectProvider = (provider: LlmCatalogProvider, source: CatalogSourceId) => {
    setSelectedProvider(provider);
    setSaved(false);
    setResult(null);
    if (provider.defaultModel) {
      setModel(provider.defaultModel);
      setResolvingModel(false);
      return;
    }
    setModel("");
    setResolvingModel(true);
    fetchLlmCatalogModels(provider.id, { source })
      .then((data) => setModel(data.models[0]?.id ?? ""))
      .catch(() => setModel(""))
      .finally(() => setResolvingModel(false));
  };

  const loadSource = async (source: CatalogSourceId, refresh: boolean) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    try {
      const data = await getCatalogIndex({ source, refresh });
      setProviders(data.providers);
      setMeta(data);
      setCatalogError(null);

      // Pertahankan pilihan bila provider-nya masih ada di katalog sumber ini.
      const keep = selectedProvider
        ? data.providers.find((item) => item.id === selectedProvider.id) ?? null
        : null;
      if (keep) {
        setSelectedProvider(keep);
        if (!model && keep.defaultModel) setModel(keep.defaultModel);
        return;
      }
      // Sumber yang hanya punya satu provider (mis. seed offline) → pilih otomatis.
      const only = data.providers.length === 1 ? data.providers[0] : null;
      if (only && isSelectable(only)) {
        selectProvider(only, source);
        return;
      }
      setSelectedProvider(null);
      setModel("");
    } catch (error) {
      setCatalogError(formatApiError(error, t("settings.llm.catalog.error")));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const list = await getCatalogSources();
        if (cancelled) return;
        setSources(list.sources);
        const initial = list.selected ?? list.default;
        setSourceId(initial);
        const data = await getCatalogIndex({ source: initial });
        if (cancelled) return;
        setProviders(data.providers);
        setMeta(data);
        setCatalogError(null);
        const only = data.providers.length === 1 ? data.providers[0] : null;
        if (only && isSelectable(only)) selectProvider(only, initial);
      } catch (error) {
        if (!cancelled) {
          setCatalogError(formatApiError(error, t("settings.llm.catalog.error")));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Dimuat sekali saat form dibuka; ganti sumber / refresh lewat handler.
  }, []);

  /** Ganti sumber katalog: pilihan diingat backend (tanpa `?source=` pun tetap). */
  const changeSource = (next: CatalogSourceId) => {
    if (next === sourceId) return;
    setSourceId(next);
    setSelectedProvider(null);
    setModel("");
    setResult(null);
    setSaved(false);
    setProviders([]);
    setMeta(null);
    void saveCatalogSource(next).catch(() => {
      // Gagal menyimpan preferensi tidak menghalangi pemakaian: request
      // berikutnya tetap membawa `?source=` eksplisit.
    });
    void loadSource(next, false);
  };

  const payload = (): LlmProviderPayload | null => {
    if (!selectedProvider) return null;
    const body = catalogToPayload(selectedProvider, { model });
    if (!body) return null;
    return { ...body, apiKey: apiKey.trim() };
  };

  const validate = (): string | null => {
    if (!selectedProvider) return t("settings.llm.catalog.needProvider");
    if (resolvingModel) return t("settings.llm.catalog.modelResolving");
    if (!model) return t("settings.llm.catalog.needModel");
    if (!apiKey.trim()) return t("settings.llm.catalog.needKey");
    return null;
  };

  const submit = async (run: (body: LlmProviderPayload) => Promise<void>) => {
    const problem = validate();
    if (problem) {
      setResult({ ok: false, message: problem, latencyMs: 0 });
      return;
    }
    const body = payload();
    if (!body) {
      setResult({ ok: false, message: t("settings.llm.catalog.unsupported"), latencyMs: 0 });
      return;
    }
    setBusy(true);
    setSaved(false);
    setResult(null);
    try {
      await run(body);
    } catch (error) {
      setResult({ ok: false, message: formatApiError(error), latencyMs: 0 });
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    submit(async (body) => {
      await onSave(body);
      setSaved(true);
    });

  const test = () =>
    submit(async (body) => {
      setResult(await onTest(body));
    });

  const tabButton = (value: Tab, label: string) => (
    <Button
      key={value}
      type="button"
      size="sm"
      variant={tab === value ? "secondary" : "ghost"}
      className="h-7 text-xs"
      onClick={() => setTab(value)}
      aria-pressed={tab === value}
    >
      {label}
    </Button>
  );

  const ready = Boolean(selectedProvider) && Boolean(model) && !resolvingModel;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-1">
        {tabButton("catalog", t("settings.llm.catalog.tab"))}
        {tabButton("custom", t("settings.llm.catalog.tabCustom"))}
        {tabButton("cli", t("settings.llm.cli.tab"))}
      </div>
      <Separator />

      {tab === "custom" ? (
        <LlmProviderForm
          onSave={onSave}
          onTest={onTest}
          onDelete={async () => {}}
          onCancel={onCancel}
        />
      ) : tab === "cli" ? (
        <LlmCliProviderForm onSave={onSave} onTest={onTest} onCancel={onCancel} />
      ) : (
        <div className="flex flex-col gap-3">
          <CatalogProviderPicker
            providers={providers}
            meta={meta}
            loading={loading}
            refreshing={refreshing}
            error={catalogError}
            sources={sources}
            sourceId={sourceId}
            onSourceChange={changeSource}
            selectedId={selectedProvider?.id ?? null}
            onSelect={(provider) => {
              if (sourceId) selectProvider(provider, sourceId);
            }}
            onRefresh={() => {
              if (sourceId) void loadSource(sourceId, true);
            }}
          />

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="llm-catalog-key">{t("settings.llm.catalog.keyLabel")}</Label>
            <Input
              id="llm-catalog-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={selectedProvider?.env[0] ?? t("settings.llm.catalog.keyPlaceholder")}
              className="h-8 text-xs"
            />
            <p className="text-[10px] text-muted-foreground">
              {selectedProvider?.via
                ? t("settings.llm.catalog.viaHint", { source: selectedProvider.via })
                : t("settings.llm.catalog.keyHint")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="h-7 text-xs"
              onClick={() => void save()}
              disabled={busy || !ready || !apiKey.trim()}
            >
              {t("common.save")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => void test()}
              disabled={busy || !ready || !apiKey.trim()}
            >
              {t("settings.llm.form.testConnection")}
            </Button>
            {onCancel ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={onCancel}
                disabled={busy}
              >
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

          <p className="text-[10px] text-muted-foreground">
            {t("settings.llm.catalog.addHint")}
          </p>
        </div>
      )}
    </div>
  );
}
