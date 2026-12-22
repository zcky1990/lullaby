/**
 * Panel **Kelola sesi chat** di sidebar kanan (tab Sesi), untuk melihat,
 * mencari, membuka, menghapus satu, dan menghapus **banyak** sesi sekaligus.
 *
 * Isi panel: pencarian, daftar sesi + checkbox, tombol hapus per baris,
 * `Pilih semua`, dan `Hapus {count} sesi`. Semua penghapusan lewat
 * `POST /api/projects/:id/chat/sessions/bulk-delete` (`api.deleteChatSessions`).
 *
 * Lihat `docs/features/chat-sessions.md`.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { MessagesSquare, Plus, Search, Trash2 } from "lucide-react";
import { CliAgentSessionsList } from "@/components/chat/CliAgentSessionsList";
import { SessionDisclosure } from "@/components/chat/SessionDisclosure";
import { CliAgentBadge } from "@/components/cli/CliAgentIcon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Item,
  ItemActions,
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
import { api, type ChatSession } from "@/lib/api";
import {
  CHAT_SESSIONS_MENU_EVENT,
  type ChatSessionsMenuDetail,
  type ChatSessionsMenuView,
} from "@/lib/cli-session-events";
import { formatApiError } from "@/lib/api-error";
import {
  allRowsSelected,
  filterSessionRows,
  formatSessionRelativeWhen,
  formatSessionWhen,
  groupSessionsByRecency,
  pruneSessionSelection,
  toggleAllSessionSelection,
  toggleSessionSelection,
} from "@/lib/chat-sessions-list";
import { useI18n } from "@/lib/i18n";

export interface ChatSessionsMenuProps {
  projectId: string | null;
  /** Sesi yang sedang terbuka di sidebar — ditandai badge bila diketahui. */
  currentSessionId?: string | null;
  /** true = stream `POST /chat` lokal aktif (penghapusan ditahan). */
  disabled?: boolean;
  /** Panel sesi sedang tampil — memuat daftar hanya saat tab Sesi aktif. */
  active?: boolean;
  /** Dipanggil setelah sesi terhapus (dipakai untuk refresh daftar pemanggil). */
  onDeleted?: (sessionIds: string[]) => void;
  /** Buka sesi di tab Chat. */
  onOpenSession?: (sessionId: string) => void;
  /** Mulai chat baru di tab Chat. */
  onNewSession?: () => void;
  /** Setelah sesi CLI dilanjutkan ke chat. */
  onResumed?: () => void;
}

const RECENCY_KEY = {
  today: "chat.sessions.group.today",
  yesterday: "chat.sessions.group.yesterday",
  earlier: "chat.sessions.group.earlier",
} as const;

function SessionListSkeleton({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-2 p-2" aria-busy="true">
      <p className="sr-only" role="status">{label}</p>
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-5/6" />
    </div>
  );
}

function SessionListEmpty({ title }: { title: string }) {
  return (
    <Empty className="gap-2 border-0 p-3">
      <EmptyHeader className="gap-1">
        <EmptyMedia variant="icon">
          <MessagesSquare />
        </EmptyMedia>
        <EmptyTitle className="text-sm">{title}</EmptyTitle>
        <EmptyDescription className="sr-only">{title}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function ChatSessionsMenu({
  projectId,
  currentSessionId,
  disabled,
  active = false,
  onDeleted,
  onOpenSession,
  onNewSession,
  onResumed,
}: ChatSessionsMenuProps) {
  const { t, locale } = useI18n();
  const [view, setView] = useState<ChatSessionsMenuView>("chat");
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(
    async (targetProjectId: string) => {
      setLoading(true);
      try {
        const result = await api.listChatSessions(targetProjectId);
        setSessions(result.sessions);
        setSelected((current) =>
          pruneSessionSelection(current, result.sessions)
        );
      } catch (e) {
        setError(formatApiError(e));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!active || !projectId || view !== "chat") return;
    setError(undefined);
    void load(projectId);
  }, [active, projectId, load, view]);

  useEffect(() => {
    if (active) return;
    setQuery("");
    setSelected(new Set());
    setError(undefined);
    setView("chat");
  }, [active]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<ChatSessionsMenuDetail>).detail;
      setView(detail?.view === "agent" ? "agent" : "chat");
    };
    window.addEventListener(CHAT_SESSIONS_MENU_EVENT, onOpen);
    return () => window.removeEventListener(CHAT_SESSIONS_MENU_EVENT, onOpen);
  }, []);

  const visible = useMemo(() => filterSessionRows(sessions, query), [
    sessions,
    query,
  ]);
  const groups = useMemo(() => groupSessionsByRecency(visible), [visible]);
  const allVisibleSelected = allRowsSelected(visible, selected);
  const searching = query.trim().length > 0;

  const toggleOne = (id: string) => {
    setSelected((current) => toggleSessionSelection(current, id));
  };

  const toggleAll = () => {
    setSelected((current) => toggleAllSessionSelection(visible, current));
  };

  const remove = async (ids: string[]) => {
    if (!projectId || busy || disabled || ids.length === 0) return;
    const question = ids.length === 1
      ? t("chat.sessions.deleteOneConfirm")
      : t("chat.sessions.deleteManyConfirm", { count: ids.length });
    if (!confirm(question)) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.deleteChatSessions(projectId, ids);
      const removed = new Set(result.sessionIds);
      setSessions((current) =>
        current.filter((session) => !removed.has(session.id))
      );
      setSelected((current) => {
        const next = new Set(current);
        for (const id of removed) next.delete(id);
        return next;
      });
      if (removed.size > 0) onDeleted?.([...removed]);
    } catch (e) {
      setError(t("chat.sessions.manageFailed", { error: formatApiError(e) }));
    } finally {
      setBusy(false);
    }
  };

  const emptyTitle = !projectId
    ? t("chat.sessions.needProject")
    : query.trim()
    ? t("chat.sessions.searchEmpty")
    : t("chat.sessions.manageEmpty");

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-chat-sessions-panel>
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="min-w-0 truncate text-sm font-medium">
          {t("chat.sessions.manageTitle")}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {view === "chat"
            ? (
              <Badge variant="secondary">
                {t("chat.sessions.count", { count: sessions.length })}
              </Badge>
            )
            : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => onNewSession?.()}
          >
            <Plus data-icon="inline-start" />
            {t("chat.sessions.new")}
          </Button>
        </div>
      </div>
      <Separator />

      <div className="px-2 pt-2">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={view}
          aria-label={t("chat.sessions.manageTitle")}
          className="w-full"
          onValueChange={(value) => {
            if (value === "chat" || value === "agent") setView(value);
          }}
        >
          <ToggleGroupItem
            value="chat"
            aria-label={t("chat.sessions.view.chat")}
            className="flex-1"
          >
            {t("chat.sessions.view.chat")}
          </ToggleGroupItem>
          <ToggleGroupItem
            value="agent"
            aria-label={t("chat.sessions.view.agent")}
            className="flex-1"
          >
            {t("chat.sessions.view.agent")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {view === "agent"
        ? (
          <CliAgentSessionsList
            projectId={projectId}
            open={active}
            fill
            onResumed={() => onResumed?.()}
          />
        )
        : (
          <>
            <div className="px-2 py-2">
              <search>
                <form onSubmit={(event) => event.preventDefault()}>
                  <FieldGroup>
                    <Field data-disabled={busy || loading || !projectId}>
                      <FieldLabel
                        htmlFor="chat-session-panel-search"
                        className="sr-only"
                      >
                        {t("chat.sessions.searchAria")}
                      </FieldLabel>
                      <InputGroup>
                        <InputGroupInput
                          id="chat-session-panel-search"
                          type="search"
                          name="q"
                          value={query}
                          onChange={(event) => setQuery(event.target.value)}
                          placeholder={t("chat.sessions.searchPlaceholder")}
                          disabled={busy || loading || !projectId}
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
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
              {loading
                ? <SessionListSkeleton label={t("common.loading")} />
                : visible.length === 0
                ? <SessionListEmpty title={emptyTitle} />
                : (
                  <div
                    className="flex flex-col"
                    role="group"
                    aria-label={t("chat.sessions.groupsAria")}
                  >
                    {groups.map((group) => (
                      <SessionDisclosure
                        key={`${group.recency}:${searching ? "q" : "idle"}`}
                        label={t(RECENCY_KEY[group.recency])}
                        count={group.sessions.length}
                        initiallyOpen={searching ||
                          group.recency !== "earlier" ||
                          groups.length === 1}
                      >
                        <ItemGroup>
                          {group.sessions.map((session) => {
                            const checked = selected.has(session.id);
                            const title = session.title || session.id;
                            const when = formatSessionRelativeWhen(
                              session.updatedAt,
                              locale,
                            );
                            const whenFull = formatSessionWhen(
                              session.updatedAt,
                            );
                            return (
                              <Item
                                key={session.id}
                                size="sm"
                                variant={checked ? "muted" : "default"}
                                className="w-full gap-2 px-2 py-1.5"
                              >
                                <ItemMedia>
                                  <Checkbox
                                    checked={checked}
                                    disabled={busy || disabled}
                                    onCheckedChange={() =>
                                      toggleOne(session.id)}
                                    aria-label={t("chat.sessions.selectOne", {
                                      title,
                                    })}
                                  />
                                </ItemMedia>
                                <ItemContent className="min-w-0">
                                  <button
                                    type="button"
                                    className="min-w-0 max-w-full text-left"
                                    disabled={disabled}
                                    onClick={() => onOpenSession?.(session.id)}
                                  >
                                    <ItemTitle className="min-w-0 max-w-full">
                                      <span className="truncate">{title}</span>
                                      {session.source === "cursor"
                                        ? (
                                          <CliAgentBadge
                                            kind="cursor"
                                            label="Cursor"
                                          />
                                        )
                                        : null}
                                      {currentSessionId &&
                                          session.id === currentSessionId
                                        ? (
                                          <Badge variant="secondary">
                                            {t("chat.sessions.currentBadge")}
                                          </Badge>
                                        )
                                        : null}
                                    </ItemTitle>
                                    {when
                                      ? (
                                        <ItemDescription title={whenFull}>
                                          {when}
                                        </ItemDescription>
                                      )
                                      : null}
                                  </button>
                                </ItemContent>
                                <ItemActions>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-8"
                                    disabled={busy || disabled}
                                    onClick={() => void remove([session.id])}
                                    title={t("chat.sessions.deleteAria")}
                                    aria-label={t(
                                      "chat.sessions.deleteOneAria",
                                      { title },
                                    )}
                                  >
                                    <Trash2 />
                                  </Button>
                                </ItemActions>
                              </Item>
                            );
                          })}
                        </ItemGroup>
                      </SessionDisclosure>
                    ))}
                  </div>
                )}
            </div>

            {error
              ? (
                <Alert variant="destructive" className="mx-2 mb-2">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )
              : null}

            <Separator />
            <div className="flex items-center justify-between gap-2 px-2 py-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={visible.length === 0 || busy || disabled ||
                  !projectId}
                onClick={toggleAll}
              >
                {allVisibleSelected
                  ? t("chat.sessions.clearSelection")
                  : t("chat.sessions.selectAll")}
              </Button>
              {selected.size > 0
                ? (
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">
                      {t("chat.sessions.selectedCount", {
                        count: selected.size,
                      })}
                    </Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={busy || disabled || !projectId}
                      onClick={() => void remove([...selected])}
                    >
                      {busy
                        ? (
                          <>
                            <Spinner data-icon="inline-start" />
                            {t("chat.sessions.deleting")}
                          </>
                        )
                        : t("chat.sessions.deleteSelected", {
                          count: selected.size,
                        })}
                    </Button>
                  </div>
                )
                : null}
            </div>
          </>
        )}
    </div>
  );
}
