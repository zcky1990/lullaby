/**
 * Menu **Kelola sesi chat** — panel dropdown (bukan dialog) untuk melihat,
 * mencari, menghapus satu, dan menghapus **banyak** sesi chat sekaligus.
 *
 * Sebelumnya fitur ini berupa dialog (`ChatSessionsManager`) yang dipasang di
 * footer composer (`ChatBackgroundRunBanner`). Sekarang:
 *
 * - Di title bar, kontrol Chat digabung dengan menu sesi (`variant="titlebar"`):
 *   ikon Chat membuka/menutup panel, panah membuka dropdown sesi.
 * - Isi menu tetap pakai `DropdownMenu` shadcn (tanpa dependensi baru / tanpa
 *   Popover) dengan panel kustom: pencarian, daftar sesi + checkbox, tombol
 *   hapus per baris, `Pilih semua`, dan `Hapus {count} sesi`.
 * - Semua penghapusan (satu maupun banyak) lewat endpoint transaksional
 *   `POST /api/projects/:id/chat/sessions/bulk-delete`
 *   (`api.deleteChatSessions`) supaya hanya ada satu jalur + satu rollback.
 *
 * Catatan: `ChatSidebar` (±62 KB) tidak bisa disunting agen ini, jadi menu
 * tidak tahu sesi mana yang sedang terbuka (`currentSessionId` opsional) dan
 * daftar sesi di dropdown pemilih `ChatSidebar` belum ikut termuat ulang.
 * Lihat `docs/features/chat-sessions.md`.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  MessageSquare,
  MessagesSquare,
  Search,
  Trash2,
} from "lucide-react";
import { CliAgentSessionsList } from "@/components/chat/CliAgentSessionsList";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  formatSessionWhen,
  pruneSessionSelection,
  toggleAllSessionSelection,
  toggleSessionSelection,
} from "@/lib/chat-sessions-list";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface ChatSessionsMenuProps {
  projectId: string | null;
  /** Sesi yang sedang terbuka di sidebar — ditandai badge bila diketahui. */
  currentSessionId?: string | null;
  /** true = stream `POST /chat` lokal aktif (penghapusan ditahan). */
  disabled?: boolean;
  /** `titlebar` = tombol ikon 24 px (title bar), `header` = 28 px (header chat). */
  variant?: "titlebar" | "header";
  /** Panel chat terbuka — dipakai kontrol gabungan di title bar. */
  chatOpen?: boolean;
  /** Toggle panel chat dari tombol kiri kontrol gabungan. */
  onToggleChat?: () => void;
  /** Dipanggil setelah sesi terhapus (dipakai untuk refresh daftar pemanggil). */
  onDeleted?: (sessionIds: string[]) => void;
}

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
  variant = "titlebar",
  chatOpen = false,
  onToggleChat,
  onDeleted,
}: ChatSessionsMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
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
        // Buang pilihan yang sesinya sudah tidak ada (mis. dihapus di tempat lain).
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
    if (!open || !projectId || view !== "chat") return;
    setError(undefined);
    void load(projectId);
  }, [open, projectId, load, view]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<ChatSessionsMenuDetail>).detail;
      setView(detail?.view === "agent" ? "agent" : "chat");
      setOpen(true);
    };
    window.addEventListener(CHAT_SESSIONS_MENU_EVENT, onOpen);
    return () => window.removeEventListener(CHAT_SESSIONS_MENU_EVENT, onOpen);
  }, []);

  const visible = useMemo(() => filterSessionRows(sessions, query), [
    sessions,
    query,
  ]);
  const allVisibleSelected = allRowsSelected(visible, selected);

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    setOpen(next);
    if (!next) {
      // Buka lagi = mulai bersih: filter dan pilihan tidak terbawa.
      setQuery("");
      setSelected(new Set());
      setError(undefined);
      setView("chat");
    }
  };

  const toggleOne = (id: string) => {
    setSelected((current) => toggleSessionSelection(current, id));
  };

  const toggleAll = () => {
    setSelected((current) => toggleAllSessionSelection(visible, current));
  };

  /**
   * Satu jalur hapus untuk satu maupun banyak sesi: bulk-delete transaksional
   * (`{ sessionIds }`), jadi id tunggal pun lewat endpoint yang sama.
   */
  const remove = async (ids: string[]) => {
    if (!projectId || busy || ids.length === 0) return;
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
    ? t("cliSessions.needProject")
    : query.trim()
    ? t("chat.sessions.searchEmpty")
    : t("chat.sessions.manageEmpty");
  const joined = variant === "titlebar" && !!onToggleChat;
  const triggerSize = variant === "header" ? "size-7" : "size-6";
  const chromeIdle =
    "text-muted-foreground hover:bg-accent hover:text-foreground";
  const chromeActive = "bg-primary/10 text-primary";

  const sessionsTrigger = (
    <DropdownMenuTrigger asChild disabled={disabled}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        data-no-window-drag
        className={cn(
          triggerSize,
          joined && (open ? chromeActive : chromeIdle),
        )}
        aria-label={t("chat.sessions.manage")}
        title={t("chat.sessions.manage")}
      >
        {joined ? <ChevronDown /> : <MessagesSquare />}
      </Button>
    </DropdownMenuTrigger>
  );

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      {joined
        ? (
          <ButtonGroup
            data-no-window-drag
            aria-label={t("toolbar.chat")}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-no-window-drag
              className={cn(triggerSize, chatOpen ? chromeActive : chromeIdle)}
              aria-label={t("toolbar.chat")}
              aria-pressed={chatOpen}
              title={chatOpen ? t("toolbar.chat.close") : t("toolbar.chat")}
              onClick={onToggleChat}
            >
              <MessageSquare />
            </Button>
            {sessionsTrigger}
          </ButtonGroup>
        )
        : sessionsTrigger}
      <DropdownMenuContent align="end" sideOffset={6} className="w-96 p-0">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="text-sm font-medium">
            {t("chat.sessions.manageTitle")}
          </span>
          {view === "chat"
            ? (
              <Badge variant="secondary" className="shrink-0">
                {t("chat.sessions.count", { count: sessions.length })}
              </Badge>
            )
            : null}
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
            onKeyDown={(event) => event.stopPropagation()}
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
              open={open}
              onResumed={() => setOpen(false)}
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
                          htmlFor="chat-session-menu-search"
                          className="sr-only"
                        >
                          {t("chat.sessions.searchAria")}
                        </FieldLabel>
                        <InputGroup>
                          <InputGroupInput
                            id="chat-session-menu-search"
                            type="search"
                            name="q"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            onKeyDown={(event) => event.stopPropagation()}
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

              <div className="max-h-64 overflow-y-auto px-1 pb-1">
                {loading
                  ? <SessionListSkeleton label={t("common.loading")} />
                  : visible.length === 0
                  ? <SessionListEmpty title={emptyTitle} />
                  : (
                    <ItemGroup>
                      {visible.map((session) => {
                        const checked = selected.has(session.id);
                        const title = session.title || session.id;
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
                                disabled={busy}
                                onCheckedChange={() => toggleOne(session.id)}
                                aria-label={t("chat.sessions.selectOne", {
                                  title,
                                })}
                              />
                            </ItemMedia>
                            <ItemContent className="min-w-0">
                              <ItemTitle className="min-w-0 max-w-full">
                                <span className="truncate">{title}</span>
                                {session.source === "cursor"
                                  ? (
                                    <Badge variant="outline">
                                      Cursor
                                    </Badge>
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
                              <ItemDescription>
                                {formatSessionWhen(session.updatedAt)}
                              </ItemDescription>
                            </ItemContent>
                            <ItemActions>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-8"
                                disabled={busy}
                                onClick={() => void remove([session.id])}
                                title={t("chat.sessions.deleteAria")}
                                aria-label={t("chat.sessions.deleteOneAria", {
                                  title,
                                })}
                              >
                                <Trash2 />
                              </Button>
                            </ItemActions>
                          </Item>
                        );
                      })}
                    </ItemGroup>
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
                  disabled={visible.length === 0 || busy || !projectId}
                  onClick={toggleAll}
                >
                  {allVisibleSelected
                    ? t("chat.sessions.clearSelection")
                    : t("chat.sessions.selectAll")}
                </Button>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">
                    {t("chat.sessions.selectedCount", { count: selected.size })}
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy || selected.size === 0 || !projectId}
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
              </div>
            </>
          )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
