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
import { RotateCw, Send, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { formatJsonBody, methodTone } from "@/lib/api-tab";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ApiResponseViewer } from "@/components/api/ApiResponseViewer";

const MonacoViewer = lazy(() => import("@/components/MonacoViewer"));

type SubTab = "params" | "headers" | "body" | "auth" | "docs";

interface Props {
  projectId: string | null;
  collectionId: string | null;
  slug: string | null;
}

const AUTH_TYPES: ApiAuthType[] = ["none", "bearer", "basic", "apiKey"];
const BODY_MODES: ApiBodyMode[] = ["none", "json", "raw", "urlencoded"];

function emptyKeyValue(): ApiKeyValue {
  return { key: "", value: "", enabled: true, secret: false };
}

export function ApiRequestTab({ projectId, collectionId, slug }: Props) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const [request, setRequest] = useState<ApiRequestRecord | null>(null);
  const [draft, setDraft] = useState<ApiRequestRecord | null>(null);
  const [environments, setEnvironments] = useState<ApiEnvironment[]>([]);
  const [environment, setEnvironment] = useState<string | undefined>(undefined);
  const [subTab, setSubTab] = useState<SubTab>("params");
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

  const patch = (next: Partial<ApiRequestRecord>) => {
    setDraft((current) => {
      if (!current) return current;
      dirtyRef.current = true;
      setStatus("saving");
      return { ...current, ...next };
    });
  };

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

  const keyValueTable = (
    items: ApiKeyValue[],
    onChange: (next: ApiKeyValue[]) => void,
  ) => (
    <div className="flex flex-col gap-1 p-2 text-[11px]">
      <div className="flex items-center gap-2 text-muted-foreground">
        <span className="w-6" />
        <span className="flex-1">{t("api.request.key")}</span>
        <span className="flex-1">{t("api.request.value")}</span>
        <span className="w-10 text-center">{t("api.request.enabled")}</span>
      </div>
      {items.map((item, index) => (
        <div key={index} className="flex items-center gap-2">
          <Switch
            checked={item.enabled}
            onCheckedChange={(checked) =>
              onChange(
                items.map((entry, position) =>
                  position === index ? { ...entry, enabled: checked } : entry
                ),
              )}
          />
          <Input
            value={item.key}
            onChange={(event) =>
              onChange(
                items.map((entry, position) =>
                  position === index ? { ...entry, key: event.target.value } : entry
                ),
              )}
            className="h-7 flex-1 font-mono text-[11px]"
          />
          <Input
            value={item.value}
            onChange={(event) =>
              onChange(
                items.map((entry, position) =>
                  position === index ? { ...entry, value: event.target.value } : entry
                ),
              )}
            className="h-7 flex-1 font-mono text-[11px]"
          />
          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-destructive"
            onClick={() => onChange(items.filter((_, position) => position !== index))}
          >
            ×
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="h-6 self-start text-[11px]"
        onClick={() => onChange([...items, emptyKeyValue()])}
      >
        + {t("api.request.key")}
      </Button>
    </div>
  );

  const bodyEditor = useMemo(() => {
    if (!draft) return null;
    if (draft.body.mode === "none") {
      return <p className="p-3 text-[11px] text-muted-foreground">{t("api.request.body.none")}</p>;
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-1 px-2 py-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-[11px]"
            onClick={() => {
              const formatted = formatJsonBody(draft.body.raw);
              if (formatted.formatted) patch({ body: { ...draft.body, raw: formatted.text } });
            }}
          >
            <Sparkles className="mr-1 size-3" />
            {t("api.request.body.format")}
          </Button>
        </div>
        <div className="min-h-0 flex-1">
          <Suspense fallback={<Skeleton className="h-full w-full" />}>
            <MonacoViewer
              path={`api://${draft.slug}.${draft.body.mode === "json" ? "json" : "txt"}`}
              content={draft.body.raw}
              theme={theme}
              language={draft.body.mode === "json" ? "json" : "plaintext"}
              height="100%"
              readOnly={false}
              onChange={(value) => patch({ body: { ...draft.body, raw: value } })}
            />
          </Suspense>
        </div>
      </div>
    );
  }, [draft, patch, t, theme]);

  if (!projectId || !collectionId || !slug) {
    return <p className="p-6 text-xs text-muted-foreground">{t("api.request.noSelection")}</p>;
  }

  if (loading && !draft) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  }

  if (error && !draft) {
    return (
      <div className="flex flex-col gap-2 p-4 text-xs">
        <p className="text-destructive">{error}</p>
        <Button size="sm" variant="outline" className="h-7 self-start" onClick={() => void load()}>
          {t("api.panel.retry")}
        </Button>
      </div>
    );
  }

  if (!draft) return null;

  const subTabs: SubTab[] = ["params", "headers", "body", "auth", "docs"];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-border/50 p-2">
        <Select
          value={draft.method}
          onValueChange={(value) => patch({ method: value })}
        >
          <SelectTrigger size="sm" className="h-8 w-28 font-mono text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {API_METHODS.map((method) => (
              <SelectItem
                key={method}
                value={method}
                className={cn("font-mono", methodTone(method))}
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
          className="h-8 flex-1 font-mono text-xs"
        />
        <Select
          value={environment ?? "none"}
          onValueChange={(value) => setEnvironment(value === "none" ? undefined : value)}
        >
          <SelectTrigger size="sm" className="h-8 w-32 text-xs">
            <SelectValue placeholder={t("api.request.environment")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">—</SelectItem>
            {environments.map((item) => (
              <SelectItem key={item.name} value={item.name}>{item.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" className="h-8" disabled={sending} onClick={() => void send()}>
          <Send className="mr-1 size-3.5" />
          {sending ? t("api.request.sending") : t("api.request.send")}
        </Button>
      </div>

      <div className="flex items-center gap-2 px-3 py-1 text-[10px] text-muted-foreground">
        <Badge variant="outline" className="px-1 py-0 text-[9px] font-mono">
          {draft.slug}
        </Badge>
        {status === "saving" ? <span>{t("api.request.saving")}</span> : null}
        {status === "saved" ? <span>{t("api.request.saved")}</span> : null}
        {status === "conflict"
          ? (
            <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
              {t("api.request.conflict")}
              <Button
                variant="ghost"
                size="sm"
                className="h-5 px-1 text-[10px]"
                onClick={() => void load()}
              >
                <RotateCw className="mr-1 size-3" />
                {t("api.request.reload")}
              </Button>
            </span>
          )
          : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-1 border-b border-border/40 px-2">
            {subTabs.map((item) => (
              <Button
                key={item}
                size="sm"
                variant={subTab === item ? "secondary" : "ghost"}
                className="h-7 rounded-none px-2 text-[11px]"
                onClick={() => setSubTab(item)}
              >
                {t(`api.request.tab.${item}`)}
              </Button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {subTab === "params"
              ? keyValueTable(draft.query, (query) => patch({ query }))
              : subTab === "headers"
              ? keyValueTable(draft.headers, (headers) => patch({ headers }))
              : subTab === "body"
              ? (
                <div className="flex h-full min-h-0 flex-col">
                  <div className="flex items-center gap-1 p-2">
                    {BODY_MODES.map((mode) => (
                      <Button
                        key={mode}
                        size="sm"
                        variant={draft.body.mode === mode ? "secondary" : "ghost"}
                        className="h-6 px-2 text-[10px]"
                        onClick={() => patch({ body: { ...draft.body, mode } })}
                      >
                        {t(`api.request.body.${mode}`)}
                      </Button>
                    ))}
                  </div>
                  <div className="min-h-0 flex-1">{bodyEditor}</div>
                </div>
              )
              : subTab === "auth"
              ? (
                <div className="grid max-w-md gap-2 p-3 text-[11px]">
                  <div className="grid gap-1">
                    <span className="text-muted-foreground">{t("api.request.auth.type")}</span>
                    <Select
                      value={draft.auth.type}
                      onValueChange={(value) =>
                        patch({ auth: { ...draft.auth, type: value as ApiAuthType } })}
                    >
                      <SelectTrigger size="sm" className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {AUTH_TYPES.map((type) => (
                          <SelectItem key={type} value={type}>{type}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {draft.auth.type === "bearer"
                    ? (
                      <Input
                        value={draft.auth.token ?? ""}
                        onChange={(event) =>
                          patch({ auth: { ...draft.auth, token: event.target.value } })}
                        placeholder={t("api.request.auth.token")}
                        className="h-8 font-mono text-xs"
                      />
                    )
                    : null}
                  {draft.auth.type === "basic"
                    ? (
                      <>
                        <Input
                          value={draft.auth.username ?? ""}
                          onChange={(event) =>
                            patch({ auth: { ...draft.auth, username: event.target.value } })}
                          placeholder={t("api.request.auth.username")}
                          className="h-8 text-xs"
                        />
                        <Input
                          type="password"
                          value={draft.auth.password ?? ""}
                          onChange={(event) =>
                            patch({ auth: { ...draft.auth, password: event.target.value } })}
                          placeholder={t("api.request.auth.password")}
                          className="h-8 text-xs"
                        />
                      </>
                    )
                    : null}
                  {draft.auth.type === "apiKey"
                    ? (
                      <>
                        <Input
                          value={draft.auth.key ?? ""}
                          onChange={(event) =>
                            patch({ auth: { ...draft.auth, key: event.target.value } })}
                          placeholder={t("api.request.auth.key")}
                          className="h-8 font-mono text-xs"
                        />
                        <Input
                          value={draft.auth.value ?? ""}
                          onChange={(event) =>
                            patch({ auth: { ...draft.auth, value: event.target.value } })}
                          placeholder={t("api.request.auth.value")}
                          className="h-8 font-mono text-xs"
                        />
                        <Select
                          value={draft.auth.in}
                          onValueChange={(value) =>
                            patch({ auth: { ...draft.auth, in: value as "header" | "query" } })}
                        >
                          <SelectTrigger size="sm" className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="header">header</SelectItem>
                            <SelectItem value="query">query</SelectItem>
                          </SelectContent>
                        </Select>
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
                  className="h-full min-h-40 w-full resize-none bg-transparent p-3 font-mono text-[11px] outline-none"
                />
              )}
          </div>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border/40 lg:border-t-0 lg:border-l">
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
            : <p className="p-3 text-[11px] text-muted-foreground">{t("api.response.empty")}</p>}
        </div>
      </div>
    </div>
  );
}
