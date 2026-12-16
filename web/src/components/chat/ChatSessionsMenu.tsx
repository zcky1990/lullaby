/**
 * Menu **Kelola sesi chat** — panel dropdown (bukan dialog) untuk melihat,
 * mencari, menghapus satu, dan menghapus **banyak** sesi chat sekaligus.
 *
 * Sebelumnya fitur ini berupa dialog (`ChatSessionsManager`) yang dipasang di
 * footer composer (`ChatBackgroundRunBanner`). Sekarang:
 *
 * - Trigger-nya satu tombol ikon di **title bar**, di antara tombol Chat dan
 *   Settings (`variant="titlebar"`), jadi bisa dipakai tanpa membuka panel chat.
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
import { MessagesSquare, Search, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, type ChatSession } from "@/lib/api";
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
  /** Dipanggil setelah sesi terhapus (dipakai untuk refresh daftar pemanggil). */
  onDeleted?: (sessionIds: string[]) => void;
}

const TRIGGER_BASE =
  "flex shrink-0 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5";
const TRIGGER_ACTIVE =
  "data-[state=open]:border-primary/20 data-[state=open]:bg-primary/10 data-[state=open]:text-primary";
const TRIGGER_TITLEBAR = cn(TRIGGER_BASE, TRIGGER_ACTIVE, "size-6");
const TRIGGER_HEADER = cn(
  TRIGGER_BASE,
  TRIGGER_ACTIVE,
  "size-7 hover:bg-accent data-[state=open]:bg-accent",
);

const ROW =
  "group flex items-start gap-2 rounded-sm px-1.5 py-1.5 text-xs transition-colors hover:bg-muted/60";
const ROW_SELECTED = "bg-muted/90 ring-1 ring-inset ring-primary/30";
const ROW_DELETE =
  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-60 transition-colors hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none [&_svg]:size-3";

export function ChatSessionsMenu({
  projectId,
  currentSessionId,
  disabled,
  variant = "titlebar",
  onDeleted,
}: ChatSessionsMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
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
        setSelected((current) => pruneSessionSelection(current, result.sessions));
      } catch (e) {
        setError(formatApiError(e));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!open || !projectId) return;
    setError(undefined);
    void load(projectId);
  }, [open, projectId, load]);

  const visible = useMemo(() => filterSessionRows(sessions, query), [sessions, query]);
  const allVisibleSelected = allRowsSelected(visible, selected);

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    setOpen(next);
    if (!next) {
      // Buka lagi = mulai bersih: filter dan pilihan tidak terbawa.
      setQuery("");
      setSelected(new Set());
      setError(undefined);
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
      setSessions((current) => current.filter((session) => !removed.has(session.id)));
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

  const triggerClassName = variant === "header" ? TRIGGER_HEADER : TRIGGER_TITLEBAR;

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger
        asChild
        disabled={disabled || !projectId}
      >
        <button
          type="button"
          data-no-window-drag
          className={triggerClassName}
          aria-label={t("chat.sessions.manage")}
          title={t("chat.sessions.manage")}
        >
          <MessagesSquare />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-80 p-0">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
          <span className="text-xs font-medium">{t("chat.sessions.manageTitle")}</span>
          <Badge variant="secondary" className="shrink-0 text-[10px]">
            {t("chat.sessions.count", { count: sessions.length })}
          </Badge>
        </div>

        <div className="relative px-2 py-2">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-3 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("chat.sessions.searchPlaceholder")}
            aria-label={t("chat.sessions.searchAria")}
            disabled={busy || loading}
            className="h-7 py-1 pr-2 pl-7 text-xs"
          />
        </div>

        <div className="max-h-64 overflow-y-auto px-1 pb-1">
          {loading
            ? (
              <div className="text-muted-foreground flex items-center gap-2 p-2 text-xs">
                <Spinner className="size-3" />
                {t("common.loading")}
              </div>
            )
            : visible.length === 0
            ? (
              <p className="text-muted-foreground p-2 text-xs">
                {query.trim()
                  ? t("chat.sessions.searchEmpty")
                  : t("chat.sessions.manageEmpty")}
              </p>
            )
            : visible.map((session) => {
              const checked = selected.has(session.id);
              return (
                <div
                  key={session.id}
                  className={cn(ROW, checked && ROW_SELECTED)}
                  role="presentation"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      className="accent-primary mt-0.5 size-3.5 shrink-0"
                      checked={checked}
                      onChange={() => toggleOne(session.id)}
                      disabled={busy}
                      aria-label={t("chat.sessions.selectOne", {
                        title: session.title ?? session.id,
                      })}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate">{session.title || session.id}</span>
                        {session.source === "cursor"
                          ? (
                            <Badge variant="outline" className="shrink-0 text-[10px]">
                              Cursor
                            </Badge>
                          )
                          : null}
                        {currentSessionId && session.id === currentSessionId
                          ? (
                            <Badge variant="secondary" className="shrink-0 text-[10px]">
                              {t("chat.sessions.currentBadge")}
                            </Badge>
                          )
                          : null}
                      </span>
                      <span className="text-muted-foreground block text-[10px]">
                        {formatSessionWhen(session.updatedAt)}
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    className={ROW_DELETE}
                    disabled={busy}
                    onClick={() => void remove([session.id])}
                    title={t("chat.sessions.deleteAria")}
                    aria-label={t("chat.sessions.deleteOneAria", {
                      title: session.title ?? session.id,
                    })}
                  >
                    <Trash2 />
                  </button>
                </div>
              );
            })}
        </div>

        {error ? (
          <p className="text-destructive px-3 pb-1 text-[11px]" role="alert">{error}</p>
        ) : null}

        <div className="flex items-center justify-between gap-2 border-t px-2 py-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-1.5 text-[11px]"
            disabled={visible.length === 0 || busy}
            onClick={toggleAll}
          >
            {allVisibleSelected
              ? t("chat.sessions.clearSelection")
              : t("chat.sessions.selectAll")}
          </Button>
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-[10px]">
              {t("chat.sessions.selectedCount", { count: selected.size })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-6 px-2 text-[11px]"
              disabled={busy || selected.size === 0}
              onClick={() => void remove([...selected])}
            >
              {busy
                ? t("chat.sessions.deleting")
                : t("chat.sessions.deleteSelected", { count: selected.size })}
            </Button>
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
