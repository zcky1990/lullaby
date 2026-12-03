/**
 * Tab editor satu request Menu API (LOCAL-6FCAFA).
 *
 * - Bar atas: method + URL + environment + Send (`Cmd/Ctrl+Enter`).
 * - Sub-tab: Params | Headers | Body | Auth | Docs.
 * - Monaco **lazy** (hanya saat sub-tab Body dibuka) dengan fallback textarea.
 * - Auto-save debounce ke store sesuai mode collection; konflik `rev` (mode git)
 *   menampilkan banner "dimuat ulang dari disk".
 * - Response hanya di state tab (tidak dipersist).
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Network, Plus, RotateCw, Send, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useTheme } from "@/components/ThemeProvider";
import {
  API_METHODS,
  type ApiAuthType,
  type ApiBodyMode,
  apiClientApi,
  type ApiEnvironment,
  type ApiKeyValue,
  type ApiRequestRecord,
  type ApiSendResult,
} from "@/lib/api-collections";
import {
  formatJsonBody,
  methodTone,
  parseKeyValues,
  serializeKeyValues,
} from "@/lib/api-tab";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ApiResponseEmpty, ApiResponseViewer } from "@/components/api/ApiResponseViewer";

const MonacoViewer = lazy(() => import("@/components/MonacoViewer"));

type SubTab = "params" | "headers" | "body" | "auth" | "docs";

interface Props {
  projectId: string | null;
  collectionId: string | null;
  slug: string | null;
}

const AUTH_TYPES: ApiAuthType[] = ["none", "bearer", "basic", "apiKey"];
const BODY_MODES: ApiBodyMode[] = ["none", "json", "raw", "urlencoded"];

const AUTH_TYPE_LABEL: Record<ApiAuthType, string> = {
  none: "api.request.auth.none",
  bearer: "api.request.auth.bearer",
  basic: "api.request.auth.basic",
  apiKey: "api.request.auth.apiKey",
};

function emptyKeyValue(): ApiKeyValue {
  return { key: "", value: "", enabled: true, secret: false };
}

export function ApiRequestTab({ projectId, collectionId, slug }: Props) {
  const { t } = useI18n();
  const { resolvedEditorTheme } = useTheme();
  const [request, setRequest] = useState<ApiRequestRecord | null>(null);
  const [draft, setDraft] = useState<ApiRequestRecord | null>(null);
  const [environments, setEnvironments] = useState<ApiEnvironment[]>([]);
  const [environment, setEnvironment] = useState<string | undefined>(undefined);
  const [subTab, setSubTab] = useState<SubTab>("params");
  const [kvMode, setKvMode] = useState<"table" | "bulk">("table");
  const [bulkText, setBulkText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "conflict">("idle");
  const [result, setResult] = useState<ApiSendResult | null>(null);
  const [sendError, setSendError] = useState<{ code?: string; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const dirtyRef = useRef(false);

  const load = useCallback(async () => {
    if (!projectId || !collectionId || !slug) return;
    setLoading(true);
    setError(null);
    try {
      const [loaded, envs] = await Promise.all([
        apiClientApi.getRequest(projectId, collectionId, slug),
        apiClientApi.listEnvironments(projectId, collectionId).catch(() => []),
      ]);
      setRequest(loaded);
      setDraft(loaded);
      setEnvironments(envs);
      setEnvironment((current) =>
        current ?? envs.find((item) => item.isDefault)?.name ?? envs[0]?.name
      );
      setKvMode("table");
      setBulkText("");
      dirtyRef.current = false;
      setStatus("idle");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId, collectionId, slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = useCallback((next: Partial<ApiRequestRecord>) => {
    setDraft((current) => {
      if (!current) return current;
      dirtyRef.current = true;
      setStatus("saving");
      return { ...current, ...next };
    });
  }, []);

  // Auto-save debounce (600 ms) — mode git mengirim `rev` untuk deteksi konflik.
  useEffect(() => {
    if (!draft || !request || !projectId || !collectionId || !slug || !dirtyRef.current) return;
    const timer = setTimeout(async () => {
      try {
        const saved = await apiClientApi.updateRequest(projectId, collectionId, slug, {
          name: draft.name,
          folder: draft.folder,
          method: draft.method as (typeof API_METHODS)[number],
          url: draft.url,
          headers: draft.headers,
          query: draft.query,
          body: draft.body,
          auth: draft.auth,
          docs: draft.docs,
          rev: request.rev,
        });
        dirtyRef.current = false;
        setRequest(saved);
        setStatus("saved");
      } catch (error) {
        const message = (error as Error).message;
        setStatus(
          message.includes("berubah") || message.includes("conflict") ? "conflict" : "idle",
        );
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [draft, request, projectId, collectionId, slug]);

  const send = useCallback(async () => {
    if (!projectId || !collectionId || !draft) return;
    setSending(true);
    setSendError(null);
    try {
      const response = await apiClientApi.send(projectId, collectionId, {
        method: draft.method,
        url: draft.url,
        headers: draft.headers,
        query: draft.query,
        body: draft.body,
        auth: draft.auth,
        environmentId: environment,
      });
      setResult(response);
    } catch (error) {
      const typed = error as { status?: number; message: string; payload?: unknown };
      const code = (typed.payload as { error?: string } | undefined)?.error;
      setResult(null);
      setSendError({
        code,
        message: code === "timeout"
          ? t("api.error.timeout")
          : code === "url_not_allowed"
          ? t("api.error.urlNotAllowed")
          : typed.message,
      });
    } finally {
      setSending(false);
    }
  }, [projectId, collectionId, draft, environment, t]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void send();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send]);

  const openSubTab = (next: SubTab) => {
    setSubTab(next);
    if (kvMode !== "bulk" || !draft) return;
    if (next === "params") setBulkText(serializeKeyValues(draft.query));
    else if (next === "headers") setBulkText(serializeKeyValues(draft.headers));
  };

  const keyValueEditor = (
    items: ApiKeyValue[],
    onChange: (next: ApiKeyValue[]) => void,
  ) => (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/40 px-3 py-2">
        <Button
          size="sm"
          variant={kvMode === "table" ? "secondary" : "ghost"}
          className="h-7 px-2.5 text-xs"
          onClick={() => {
            if (kvMode === "bulk") onChange(parseKeyValues(bulkText, items));
            setKvMode("table");
          }}
        >
          {t("api.request.kvTable")}
        </Button>
        <Button
          size="sm"
          variant={kvMode === "bulk" ? "secondary" : "ghost"}
          className="h-7 px-2.5 text-xs"
          onClick={() => {
            setBulkText(serializeKeyValues(items));
            setKvMode("bulk");
          }}
        >
          {t("api.request.kvBulk")}
        </Button>
        {kvMode === "bulk"
          ? (
            <span className="ml-1 text-[11px] text-muted-foreground">
              {t("api.request.kvBulkHint")}
            </span>
          )
          : null}
      </div>

      {kvMode === "bulk"
        ? (
          <textarea
            value={bulkText}
            onChange={(event) => {
              const next = event.target.value;
              setBulkText(next);
              onChange(parseKeyValues(next, items));
            }}
            placeholder={t("api.request.kvBulkPlaceholder")}
            spellCheck={false}
            className="min-h-[14rem] flex-1 resize-none bg-transparent p-3 font-mono text-xs leading-relaxed outline-none"
          />
        )
        : (
          <div className="flex flex-col gap-0 p-3">
            <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-2 border-b border-border/50 pb-2 text-[11px] font-medium text-muted-foreground">
              <span className="w-8 text-center">{t("api.request.enabled")}</span>
              <span>{t("api.request.key")}</span>
              <span>{t("api.request.value")}</span>
              <span className="w-8" />
            </div>
            <div className="divide-y divide-border/40">
              {items.map((item, index) => (
                <div
                  key={index}
                  className={cn(
                    "grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-2 py-1.5",
                    !item.enabled && "opacity-50",
                  )}
                >
                  <div className="flex w-8 justify-center">
                    <Switch
                      checked={item.enabled}
                      onCheckedChange={(checked) =>
                        onChange(
                          items.map((entry, position) =>
                            position === index ? { ...entry, enabled: checked } : entry
                          ),
                        )}
                    />
                  </div>
                  <Input
                    value={item.key}
                    onChange={(event) =>
                      onChange(
                        items.map((entry, position) =>
                          position === index ? { ...entry, key: event.target.value } : entry
                        ),
                      )}
                    placeholder={t("api.request.key")}
                    className="h-8 border-transparent bg-transparent font-mono text-xs shadow-none focus-visible:border-input focus-visible:bg-background"
                  />
                  <Input
                    value={item.value}
                    onChange={(event) =>
                      onChange(
                        items.map((entry, position) =>
                          position === index ? { ...entry, value: event.target.value } : entry
                        ),
                      )}
                    placeholder={t("api.request.value")}
                    className="h-8 border-transparent bg-transparent font-mono text-xs shadow-none focus-visible:border-input focus-visible:bg-background"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:text-destructive"
                    aria-label={t("api.request.removeRow")}
                    onClick={() => onChange(items.filter((_, position) => position !== index))}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 h-8 self-start gap-1.5 text-xs text-muted-foreground"
              onClick={() => onChange([...items, emptyKeyValue()])}
            >
              <Plus className="size-3.5" />
              {t("api.request.addRow")}
            </Button>
          </div>
        )}
    </div>
  );

  const bodyEditor = useMemo(() => {
    if (!draft) return null;
    if (draft.body.mode === "none") {
      return (
        <div className="flex min-h-[12rem] flex-1 items-center justify-center p-6">
          <p className="text-sm text-muted-foreground">{t("api.request.body.none")}</p>
        </div>
      );
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1 border-b border-border/40 px-3 py-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() => {
              const formatted = formatJsonBody(draft.body.raw);
              if (formatted.formatted) patch({ body: { ...draft.body, raw: formatted.text } });
            }}
          >
            <Sparkles className="size-3.5" />
            {t("api.request.body.format")}
          </Button>
        </div>
        <div className="relative min-h-[14rem] flex-1">
          <div className="absolute inset-0">
            <Suspense fallback={<Skeleton className="h-full w-full" />}>
              <MonacoViewer
                path={`api://${draft.slug}.${draft.body.mode === "json" ? "json" : "txt"}`}
                content={draft.body.raw}
                theme={resolvedEditorTheme}
                language={draft.body.mode === "json" ? "json" : "plaintext"}
                height="100%"
                readOnly={false}
                onChange={(value) => patch({ body: { ...draft.body, raw: value } })}
              />
            </Suspense>
          </div>
        </div>
      </div>
    );
  }, [draft, patch, resolvedEditorTheme, t]);

  if (!projectId || !collectionId || !slug) {
    return (
      <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 px-8 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
          <Network className="size-5" strokeWidth={1.5} />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">{t("api.request.noSelection")}</p>
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
            {t("api.request.noSelectionHint")}
          </p>
        </div>
      </div>
    );
  }

  if (loading && !draft) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-8 w-2/3 rounded-md" />
        <Skeleton className="h-40 w-full rounded-md" />
      </div>
    );
  }

  if (error && !draft) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm text-destructive">{error}</p>
        <Button size="sm" variant="outline" className="h-8" onClick={() => void load()}>
          {t("api.panel.retry")}
        </Button>
      </div>
    );
  }

  if (!draft) return null;

  const subTabs: SubTab[] = ["params", "headers", "body", "auth", "docs"];

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex flex-col gap-2 border-b border-border/60 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Input
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder={t("api.request.name")}
            aria-label={t("api.request.name")}
            className="h-8 flex-1 border-transparent bg-transparent px-1 text-sm font-medium shadow-none focus-visible:border-input focus-visible:bg-background"
          />
          <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
            <Badge variant="outline" className="max-w-[12rem] truncate px-1.5 py-0 font-mono text-[10px]">
              {draft.slug}
            </Badge>
            {status === "saving" ? <span>{t("api.request.saving")}</span> : null}
            {status === "saved" ? <span className="text-emerald-600 dark:text-emerald-400">{t("api.request.saved")}</span> : null}
          </div>
        </div>

        {status === "conflict"
          ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300">
              <span className="flex-1">{t("api.request.conflict")}</span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-xs"
                onClick={() => void load()}
              >
                <RotateCw className="size-3.5" />
                {t("api.request.reload")}
              </Button>
            </div>
          )
          : null}

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-1 items-stretch overflow-hidden rounded-md border border-border/70 bg-muted/20 focus-within:ring-1 focus-within:ring-ring/40">
            <Select
              value={draft.method}
              onValueChange={(value) => patch({ method: value })}
            >
              <SelectTrigger
                size="sm"
                className={cn(
                  "h-9 w-[6.5rem] shrink-0 rounded-none border-0 border-r border-border/70 bg-transparent font-mono text-xs font-semibold shadow-none focus-visible:ring-0",
                  methodTone(draft.method),
                )}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {API_METHODS.map((method) => (
                  <SelectItem
                    key={method}
                    value={method}
                    className={cn("font-mono font-semibold", methodTone(method))}
                  >
                    {method}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              value={draft.url}
              onChange={(event) => patch({ url: event.target.value })}
              placeholder="{{baseUrl}}/users/1"
              className="h-9 min-w-0 flex-1 rounded-none border-0 bg-transparent font-mono text-xs shadow-none focus-visible:ring-0"
            />
          </div>
          <Select
            value={environment ?? "none"}
            onValueChange={(value) => setEnvironment(value === "none" ? undefined : value)}
          >
            <SelectTrigger size="sm" className="h-9 w-[9.5rem] text-xs">
              <SelectValue placeholder={t("api.request.environment")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("api.request.environmentNone")}</SelectItem>
              {environments.map((item) => (
                <SelectItem key={item.name} value={item.name}>{item.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" className="h-9 gap-1.5 px-3" disabled={sending} onClick={() => void send()}>
            <Send className="size-3.5" />
            {sending ? t("api.request.sending") : t("api.request.send")}
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-0 min-w-0 flex-[1.1] flex-col border-b border-border/50 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-0 overflow-x-auto border-b border-border/50 px-2">
            {subTabs.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => openSubTab(item)}
                className={cn(
                  "relative h-9 shrink-0 px-3 text-xs transition-colors",
                  subTab === item
                    ? "font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`api.request.tab.${item}`)}
                {subTab === item
                  ? <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-foreground" />
                  : null}
              </button>
            ))}
          </div>

          <div
            className={cn(
              "min-h-0 flex-1",
              subTab === "body" || subTab === "params" || subTab === "headers"
                ? "flex flex-col overflow-hidden"
                : "overflow-auto",
            )}
          >
            {subTab === "params"
              ? keyValueEditor(draft.query, (query) => patch({ query }))
              : subTab === "headers"
              ? keyValueEditor(draft.headers, (headers) => patch({ headers }))
              : subTab === "body"
              ? (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/40 px-3 py-2">
                    {BODY_MODES.map((mode) => (
                      <Button
                        key={mode}
                        size="sm"
                        variant={draft.body.mode === mode ? "secondary" : "ghost"}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => patch({ body: { ...draft.body, mode } })}
                      >
                        {t(`api.request.body.${mode}`)}
                      </Button>
                    ))}
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col">{bodyEditor}</div>
                </div>
              )
              : subTab === "auth"
              ? (
                <div className="mx-auto grid w-full max-w-lg gap-4 p-4">
                  <div className="grid gap-1.5">
                    <Label className="text-xs text-muted-foreground">{t("api.request.auth.type")}</Label>
                    <Select
                      value={draft.auth.type}
                      onValueChange={(value) =>
                        patch({ auth: { ...draft.auth, type: value as ApiAuthType } })}
                    >
                      <SelectTrigger size="sm" className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {AUTH_TYPES.map((type) => (
                          <SelectItem key={type} value={type}>
                            {t(AUTH_TYPE_LABEL[type])}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {draft.auth.type === "bearer"
                    ? (
                      <div className="grid gap-1.5">
                        <Label className="text-xs text-muted-foreground">{t("api.request.auth.token")}</Label>
                        <Input
                          value={draft.auth.token ?? ""}
                          onChange={(event) =>
                            patch({ auth: { ...draft.auth, token: event.target.value } })}
                          placeholder="eyJhbGciOi…"
                          className="h-9 font-mono text-xs"
                        />
                      </div>
                    )
                    : null}
                  {draft.auth.type === "basic"
                    ? (
                      <>
                        <div className="grid gap-1.5">
                          <Label className="text-xs text-muted-foreground">{t("api.request.auth.username")}</Label>
                          <Input
                            value={draft.auth.username ?? ""}
                            onChange={(event) =>
                              patch({ auth: { ...draft.auth, username: event.target.value } })}
                            className="h-9 text-xs"
                          />
                        </div>
                        <div className="grid gap-1.5">
                          <Label className="text-xs text-muted-foreground">{t("api.request.auth.password")}</Label>
                          <Input
                            type="password"
                            value={draft.auth.password ?? ""}
                            onChange={(event) =>
                              patch({ auth: { ...draft.auth, password: event.target.value } })}
                            className="h-9 text-xs"
                          />
                        </div>
                      </>
                    )
                    : null}
                  {draft.auth.type === "apiKey"
                    ? (
                      <>
                        <div className="grid gap-1.5">
                          <Label className="text-xs text-muted-foreground">{t("api.request.auth.key")}</Label>
                          <Input
                            value={draft.auth.key ?? ""}
                            onChange={(event) =>
                              patch({ auth: { ...draft.auth, key: event.target.value } })}
                            className="h-9 font-mono text-xs"
                          />
                        </div>
                        <div className="grid gap-1.5">
                          <Label className="text-xs text-muted-foreground">{t("api.request.auth.value")}</Label>
                          <Input
                            value={draft.auth.value ?? ""}
                            onChange={(event) =>
                              patch({ auth: { ...draft.auth, value: event.target.value } })}
                            className="h-9 font-mono text-xs"
                          />
                        </div>
                        <div className="grid gap-1.5">
                          <Label className="text-xs text-muted-foreground">{t("api.request.auth.in")}</Label>
                          <Select
                            value={draft.auth.in}
                            onValueChange={(value) =>
                              patch({ auth: { ...draft.auth, in: value as "header" | "query" } })}
                          >
                            <SelectTrigger size="sm" className="h-9 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="header">{t("api.request.auth.header")}</SelectItem>
                              <SelectItem value="query">{t("api.request.auth.query")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </>
                    )
                    : null}
                </div>
              )
              : (
                <textarea
                  value={draft.docs}
                  onChange={(event) => patch({ docs: event.target.value })}
                  placeholder={t("api.request.docsPlaceholder")}
                  className="h-full min-h-48 w-full resize-none bg-transparent p-4 font-mono text-xs leading-relaxed outline-none"
                />
              )}
          </div>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/10">
          {result || sendError
            ? (
              <ApiResponseViewer
                result={result ?? {
                  ok: false,
                  status: 0,
                  statusText: "",
                  headers: {},
                  body: "",
                  truncated: false,
                  durationMs: 0,
                  size: 0,
                  url: draft.url,
                  redirects: 0,
                }}
                error={sendError}
              />
            )
            : <ApiResponseEmpty />}
        </div>
      </div>
    </div>
  );
}
