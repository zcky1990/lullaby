import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { useCliSessionSelection } from "@/hooks/useCliSessionSelection";
import { api } from "@/lib/api";
import { requestOpenChatSession } from "@/lib/cli-session-events";
import { requestChatOpen } from "@/lib/chat-drag";
import { type CliSessionSummary, formatCliSessionWhen } from "@/lib/cli-sessions";
import { useI18n } from "@/lib/i18n";

interface Detail extends CliSessionSummary {
  messages: Array<{ role: "user" | "assistant"; content: string }>;
}

interface Props {
  projectId: string | null;
  onProjectChange: (projectId: string) => void;
}

export function SessionsTab({ projectId, onProjectChange }: Props) {
  const { t } = useI18n();
  const selected = useCliSessionSelection();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [resuming, setResuming] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setError(undefined);
      setNotice(undefined);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    setNotice(undefined);
    api.getCliSession(selected.agent, selected.id).then((result) => {
      if (cancelled) return;
      setDetail(result.session);
      setLoading(false);
    }).catch((err: unknown) => {
      if (cancelled) return;
      setDetail(null);
      setError((err as Error).message);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const resume = async () => {
    if (!selected) return;
    setResuming(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.resumeCliSession({
        agent: selected.agent,
        id: selected.id,
        projectId: projectId ?? undefined,
      });
      if (result.projectId !== projectId) onProjectChange(result.projectId);
      requestChatOpen();
      requestOpenChatSession({
        projectId: result.projectId,
        sessionId: result.sessionId,
      });
      if (!result.nativeResume) setNotice(t("cliSessions.resumeNoCli"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResuming(false);
    }
  };

  if (!selected) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle>{t("cliSessions.pickTitle")}</EmptyTitle>
          <EmptyDescription>{t("cliSessions.pickHint")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-cli-session-tab>
      <div className="flex items-start justify-between gap-3 border-b border-border/60 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold">
              {detail?.title ?? selected.id}
            </h2>
            <Badge variant="outline">
              {selected.agent === "cursor"
                ? t("cliSessions.agent.cursor")
                : t("cliSessions.agent.antigravity")}
            </Badge>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {detail?.workspacePath ?? t("cliSessions.unknownWorkspace")}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {formatCliSessionWhen(detail?.updatedAt)}
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => void resume()} disabled={resuming}>
          {resuming ? t("cliSessions.resuming") : t("cliSessions.resume")}
        </Button>
      </div>
      {notice ? <p className="px-4 py-2 text-xs text-muted-foreground">{notice}</p> : null}
      {error ? <p className="px-4 py-2 text-xs text-destructive">{error}</p> : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {loading
          ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner />
              {t("cliSessions.loading")}
            </div>
          )
          : (
            <ol className="flex flex-col gap-3">
              {(detail?.messages ?? []).map((message, index) => (
                <li
                  key={`${message.role}:${index}`}
                  className="rounded-md border border-border/60 p-3"
                >
                  <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {message.role === "user"
                      ? t("cliSessions.role.user")
                      : t("cliSessions.role.assistant")}
                  </p>
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-5">
                    {message.content}
                  </pre>
                </li>
              ))}
            </ol>
          )}
      </div>
    </div>
  );
}
