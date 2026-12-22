import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { useCliSessionSelection } from "@/hooks/useCliSessionSelection";
import { api } from "@/lib/api";
import {
  CLI_SESSION_SCOPES,
  type CliSessionScope,
  type CliSessionSummary,
  filterCliSessions,
  formatCliSessionWhen,
  groupCliSessions,
  isCliSessionScope,
  selectCliSession,
} from "@/lib/cli-sessions";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  projectId: string | null;
}

const SCOPE_KEY: Record<CliSessionScope, string> = {
  workspace: "cliSessions.scope.workspace",
  project: "cliSessions.scope.project",
  all: "cliSessions.scope.all",
};

export function SessionsPanel({ projectId }: Props) {
  const { t } = useI18n();
  const selected = useCliSessionSelection();
  const [scope, setScope] = useState<CliSessionScope>(projectId ? "workspace" : "all");
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<CliSessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!projectId && scope !== "all") setScope("all");
  }, [projectId, scope]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    api.listCliSessions({
      scope,
      projectId: projectId ?? undefined,
    }).then((result) => {
      if (cancelled) return;
      setSessions(result.sessions);
      setLoading(false);
    }).catch((err: unknown) => {
      if (cancelled) return;
      setSessions([]);
      setError((err as Error).message);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [scope, projectId, reload]);

  const visible = useMemo(() => filterCliSessions(sessions, query), [sessions, query]);
  const groups = useMemo(
    () => groupCliSessions(visible, t("cliSessions.unknownWorkspace")),
    [visible, t],
  );

  return (
    <div className="flex h-full min-h-0 flex-col" data-cli-sessions-panel>
      <PanelHeader title={t("cliSessions.title")} count={visible.length} />
      <div className="flex flex-col gap-3 px-3 pb-3">
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-xs font-medium text-muted-foreground">
            {t("cliSessions.scope.label")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {CLI_SESSION_SCOPES.map((item) => (
              <label
                key={item}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs",
                  scope === item
                    ? "border-primary bg-accent text-foreground"
                    : "border-border text-muted-foreground",
                )}
              >
                <input
                  type="radio"
                  name="cli-session-scope"
                  value={item}
                  checked={scope === item}
                  disabled={!projectId && item !== "all"}
                  onChange={() => {
                    if (isCliSessionScope(item)) setScope(item);
                  }}
                />
                {t(SCOPE_KEY[item])}
              </label>
            ))}
          </div>
        </fieldset>
        <search>
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(event) => event.preventDefault()}
          >
            <Label htmlFor="cli-session-search">{t("cliSessions.search")}</Label>
            <Input
              id="cli-session-search"
              type="search"
              name="q"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("cliSessions.searchPlaceholder")}
              autoComplete="off"
            />
          </form>
        </search>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setReload((value) => value + 1)}
        >
          <RefreshCw />
          {t("cliSessions.refresh")}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {loading
          ? (
            <div className="flex items-center gap-2 px-2 py-4 text-xs text-muted-foreground">
              <Spinner />
              {t("cliSessions.loading")}
            </div>
          )
          : error
          ? <p className="px-2 py-4 text-xs text-destructive">{error}</p>
          : visible.length === 0
          ? (
            <p className="px-2 py-4 text-xs text-muted-foreground">
              {scope !== "all" && !projectId
                ? t("cliSessions.needProject")
                : t("cliSessions.empty")}
            </p>
          )
          : groups.map((group) => (
            <section key={group.workspacePath} className="mb-3">
              <h3 className="truncate px-2 py-1 text-[11px] font-medium text-muted-foreground">
                {group.workspacePath}
              </h3>
              <ul className="flex flex-col gap-0.5">
                {group.sessions.map((session) => {
                  const active = selected?.agent === session.agent && selected.id === session.id;
                  return (
                    <li key={`${session.agent}:${session.id}`}>
                      <button
                        type="button"
                        className={cn(
                          "flex w-full flex-col gap-1 rounded-md px-2 py-1.5 text-left",
                          active ? "bg-accent text-foreground" : "hover:bg-accent/60",
                        )}
                        onClick={() => selectCliSession({ agent: session.agent, id: session.id })}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="min-w-0 flex-1 truncate text-xs font-medium">
                            {session.title}
                          </span>
                          <Badge variant="outline">
                            {session.agent === "cursor"
                              ? t("cliSessions.agent.cursor")
                              : t("cliSessions.agent.antigravity")}
                          </Badge>
                        </span>
                        {session.preview
                          ? (
                            <span className="line-clamp-2 text-[11px] text-muted-foreground">
                              {session.preview}
                            </span>
                          )
                          : null}
                        <span className="text-[10px] text-muted-foreground">
                          {formatCliSessionWhen(session.updatedAt)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
      </div>
    </div>
  );
}
