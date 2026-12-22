import { useEffect, useMemo, useState } from "react";
import { MessagesSquare, RefreshCw, Search } from "lucide-react";
import { SessionDisclosure } from "@/components/chat/SessionDisclosure";
import { CliAgentIcon } from "@/components/cli/CliAgentIcon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { requestChatOpen } from "@/lib/chat-drag";
import { requestOpenChatSession } from "@/lib/cli-session-events";
import {
  formatSessionRelativeWhen,
  formatSessionWhen,
} from "@/lib/chat-sessions-list";
import {
  CLI_SESSION_SCOPES,
  type CliSessionScope,
  type CliSessionSummary,
  filterCliSessions,
  groupCliSessions,
  isCliSessionScope,
} from "@/lib/cli-sessions";
import { requestActiveProject } from "@/lib/active-project";
import { useI18n } from "@/lib/i18n";

interface Props {
  projectId: string | null;
  open: boolean;
  fill?: boolean;
  onResumed: () => void;
}

const SCOPE_KEY: Record<CliSessionScope, string> = {
  workspace: "cliSessions.scope.workspace",
  project: "cliSessions.scope.project",
  all: "cliSessions.scope.all",
};

export function CliAgentSessionsList({
  projectId,
  open,
  fill = false,
  onResumed,
}: Props) {
  const { t, locale } = useI18n();
  const [scope, setScope] = useState<CliSessionScope>(
    projectId ? "workspace" : "all",
  );
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<CliSessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [reload, setReload] = useState(0);
  const [resuming, setResuming] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId && scope !== "all") setScope("all");
  }, [projectId, scope]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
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
  }, [open, scope, projectId, reload]);

  const visible = useMemo(() => filterCliSessions(sessions, query), [
    sessions,
    query,
  ]);
  const groups = useMemo(
    () => groupCliSessions(visible, t("cliSessions.unknownWorkspace")),
    [visible, t],
  );
  const searching = query.trim().length > 0;

  const resume = async (session: CliSessionSummary) => {
    const key = `${session.agent}:${session.id}`;
    if (resuming) return;
    setResuming(key);
    setError(undefined);
    try {
      const result = await api.resumeCliSession({
        agent: session.agent,
        id: session.id,
        projectId: projectId ?? undefined,
      });
      if (result.projectId !== projectId) {
        requestActiveProject(result.projectId);
      }
      requestChatOpen();
      requestOpenChatSession({
        projectId: result.projectId,
        sessionId: result.sessionId,
      });
      onResumed();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResuming(null);
    }
  };

  const emptyTitle = scope !== "all" && !projectId
    ? t("cliSessions.needProject")
    : t("cliSessions.empty");

  return (
    <div
      className={fill ? "flex min-h-0 flex-1 flex-col" : "flex flex-col"}
      data-cli-sessions-menu
    >
      <div className="flex flex-col gap-2 px-2 py-2">
        <search>
          <form onSubmit={(event) => event.preventDefault()}>
            <FieldGroup>
              <Field>
                <FieldLabel
                  htmlFor="cli-session-menu-search"
                  className="sr-only"
                >
                  {t("cliSessions.search")}
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="cli-session-menu-search"
                    type="search"
                    name="q"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => event.stopPropagation()}
                    placeholder={t("cliSessions.searchPlaceholder")}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <InputGroupAddon>
                    <Search />
                  </InputGroupAddon>
                </InputGroup>
              </Field>
            </FieldGroup>
          </form>
        </search>
        <SessionDisclosure
          key={searching ? "filters-q" : "filters"}
          label={t("cliSessions.filters")}
          initiallyOpen
        >
          <div className="flex flex-col gap-2 px-1 pb-1">
            <FieldSet className="gap-2">
              <FieldLegend variant="label">
                {t("cliSessions.scope.label")}
              </FieldLegend>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={0}
                value={scope}
                aria-label={t("cliSessions.scope.label")}
                className="w-full"
                onKeyDown={(event) => event.stopPropagation()}
                onValueChange={(value) => {
                  if (isCliSessionScope(value)) setScope(value);
                }}
              >
                {CLI_SESSION_SCOPES.map((item) => (
                  <ToggleGroupItem
                    key={item}
                    value={item}
                    disabled={!projectId && item !== "all"}
                    aria-label={t(SCOPE_KEY[item])}
                    className="flex-1"
                  >
                    {t(SCOPE_KEY[item])}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </FieldSet>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => setReload((value) => value + 1)}
            >
              <RefreshCw data-icon="inline-start" />
              {t("cliSessions.refresh")}
            </Button>
          </div>
        </SessionDisclosure>
      </div>
      <Separator />
      <div
        className={fill
          ? "min-h-0 flex-1 overflow-y-auto px-1 py-1"
          : "max-h-72 overflow-y-auto px-1 py-1"}
      >
        {loading
          ? (
            <div className="flex flex-col gap-2 p-2" aria-busy="true">
              <p className="sr-only" role="status">
                {t("cliSessions.loading")}
              </p>
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-5/6" />
            </div>
          )
          : error
          ? (
            <Alert variant="destructive" className="m-2">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )
          : visible.length === 0
          ? (
            <Empty className="gap-2 border-0 p-3">
              <EmptyHeader className="gap-1">
                <EmptyMedia variant="icon">
                  <MessagesSquare />
                </EmptyMedia>
                <EmptyTitle className="text-sm">{emptyTitle}</EmptyTitle>
                <EmptyDescription className="sr-only">
                  {emptyTitle}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )
          : (
            <div
              className="flex flex-col"
              role="group"
              aria-label={t("cliSessions.groupsAria")}
            >
              {groups.map((group, index) => (
                <SessionDisclosure
                  key={`${group.workspacePath}:${searching ? "q" : "idle"}`}
                  label={group.workspacePath}
                  count={group.sessions.length}
                  initiallyOpen={searching || groups.length <= 2 || index === 0}
                >
                  <ItemGroup>
                    {group.sessions.map((session) => {
                      const key = `${session.agent}:${session.id}`;
                      const when = formatSessionRelativeWhen(
                        session.updatedAt,
                        locale,
                      );
                      const whenFull = formatSessionWhen(session.updatedAt);
                      return (
                        <Item
                          key={key}
                          asChild
                          size="sm"
                          variant={resuming === key ? "muted" : "default"}
                          className="w-full gap-2 px-2 py-1.5 text-left"
                        >
                          <button
                            type="button"
                            disabled={!!resuming}
                            onClick={() => void resume(session)}
                          >
                            <ItemMedia>
                              <CliAgentIcon kind={session.agent} />
                            </ItemMedia>
                            <ItemContent className="min-w-0">
                              <ItemTitle className="min-w-0 max-w-full">
                                <span className="truncate">
                                  {session.title}
                                </span>
                                <Badge variant="outline">
                                  {session.agent === "cursor"
                                    ? t("cliSessions.agent.cursor")
                                    : t("cliSessions.agent.antigravity")}
                                </Badge>
                              </ItemTitle>
                              {session.preview
                                ? (
                                  <ItemDescription>
                                    {session.preview}
                                  </ItemDescription>
                                )
                                : null}
                              <ItemDescription title={whenFull || undefined}>
                                {resuming === key
                                  ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <Spinner />
                                      {t("cliSessions.resuming")}
                                    </span>
                                  )
                                  : when}
                              </ItemDescription>
                            </ItemContent>
                          </button>
                        </Item>
                      );
                    })}
                  </ItemGroup>
                </SessionDisclosure>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
