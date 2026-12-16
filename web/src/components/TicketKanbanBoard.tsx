import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { ExternalLink, GitBranch, GripVertical, Inbox, LayoutGrid } from "lucide-react";
import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanColumnContent,
  KanbanItem,
  KanbanItemHandle,
  KanbanOverlay,
} from "@/components/reui/kanban";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { TicketSummary } from "@/lib/api";
import { requestChatOpen, setChatDragData } from "@/lib/chat-drag";
import { useI18n } from "@/lib/i18n";
import {
  assigneeInitials,
  columnTone,
  externalProviderLabel,
  localBadge,
  priorityStyle,
  sortColumnTickets,
} from "@/lib/ticket-board";
import { CANONICAL_COLUMNS, canonicalTicketColumn } from "@/lib/ticket-columns";
import { cn } from "@/lib/utils";

export type TicketColumns = Record<string, TicketSummary[]>;

// PROD-8: grafik dependensi memakai React Flow (chunk vendor `xyflow` yang
// sudah dipakai tab Workflow). Di-lazy supaya tab Ticket tidak menambah berat
// chunk board saat pengguna hanya melihat kanban.
const TicketDependencyGraph = lazy(() =>
  import("@/components/tickets/TicketDependencyGraph").then((module) => ({
    default: module.TicketDependencyGraph,
  }))
);

interface Board {
  columns: TicketColumns;
  target: Record<string, string>;
}

function buildBoard(tickets: TicketSummary[]): Board {
  const columns: TicketColumns = {};
  const target: Record<string, string> = {};

  for (const column of CANONICAL_COLUMNS) columns[column.title] = [];

  for (const ticket of tickets) {
    const column = canonicalTicketColumn(ticket.status);
    (columns[column] ??= []).push(ticket);
    if (!target[column] && ticket.status) target[column] = ticket.status;
  }

  for (const column of CANONICAL_COLUMNS) {
    if (!target[column.title]) target[column.title] = column.title;
  }

  // Kartu mendesak selalu di atas supaya kolom bisa dibaca sekilas.
  for (const [name, items] of Object.entries(columns)) {
    columns[name] = sortColumnTickets(items);
  }

  return { columns, target };
}

interface TicketCardProps {
  ticket: TicketSummary;
  onOpenDetail: (ticket: TicketSummary) => void;
}

/**
 * Satu kartu tiket: aksen prioritas di kiri, key + prioritas di baris atas,
 * judul 3 baris, badge status sync, lalu assignee + link remote di footer.
 * Grip kecil di kanan-atas tetap drag HTML5 ke chat (dnd-kit di-stop).
 */
function TicketCard({ ticket, onOpenDetail }: TicketCardProps) {
  const { t } = useI18n();
  const priority = priorityStyle(ticket.priority);
  const badge = localBadge(ticket);
  const provider = externalProviderLabel(ticket);

  const open = () => onOpenDetail(ticket);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      }}
      title={ticket.summary}
      className={cn(
        "group/card bg-card relative flex w-full cursor-grab flex-col gap-1.5 overflow-hidden rounded-md border p-2.5 pl-3 text-left shadow-xs transition-[box-shadow,border-color]",
        "hover:border-primary/40 hover:shadow-sm active:cursor-grabbing",
        "focus-visible:ring-ring outline-none focus-visible:ring-2",
      )}
    >
      {priority.accent
        ? <span aria-hidden className={cn("absolute inset-y-0 left-0 w-0.5", priority.accent)} />
        : null}

      <div className="flex items-start justify-between gap-2">
        <span className="truncate font-mono text-[10px] font-medium tracking-wide text-muted-foreground">
          {ticket.key}
        </span>
        <div className="flex shrink-0 items-start gap-1">
          {/* Grip terpisah: pointerdown di-stop supaya dnd-kit kanban
              tidak aktif, sehingga drag HTML5 ke chat berjalan. */}
          <button
            type="button"
            draggable
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onDragStart={(event) => {
              event.stopPropagation();
              setChatDragData(event.dataTransfer, {
                kind: "ticket",
                key: ticket.key,
                title: ticket.summary,
                localId: ticket.localId,
                source: ticket.source,
              });
              requestChatOpen();
            }}
            onClick={(event) => event.stopPropagation()}
            aria-label={t("tickets.kanban.dragAria", { key: ticket.key })}
            title={t("tickets.kanban.dragTitle")}
            className="text-muted-foreground/50 hover:text-foreground -mt-0.5 -mr-1 shrink-0 cursor-grab rounded p-0.5 opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
          >
            <GripVertical className="size-3.5" />
          </button>
          {ticket.priority
            ? (
              <Badge
                variant="outline"
                className={cn("h-4 max-w-24 px-1 text-[10px]", priority.badge)}
              >
                {ticket.priority}
              </Badge>
            )
            : null}
        </div>
      </div>

      <p className="line-clamp-3 text-xs leading-snug font-medium">{ticket.summary}</p>

      {badge
        ? (
          <div className="flex flex-wrap gap-1">
            {badge === "error"
              ? (
                <Badge variant="destructive" className="h-4 px-1 text-[10px]">
                  {t("tickets.kanban.syncError")}
                </Badge>
              )
              : (
                <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                  {t("tickets.kanban.local")}
                </Badge>
              )}
          </div>
        )
        : null}

      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden
            className="bg-muted text-foreground/70 flex size-4 shrink-0 items-center justify-center rounded-full text-[8px] font-semibold"
          >
            {assigneeInitials(ticket.assignee)}
          </span>
          <span className="truncate">{ticket.assignee ?? t("tickets.kanban.unassigned")}</span>
        </span>
        {ticket.url
          ? (
            <a
              href={ticket.url}
              target="_blank"
              rel="noreferrer"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              aria-label={t("tickets.kanban.openIn", { provider })}
              title={t("tickets.kanban.openIn", { provider })}
              className="hover:bg-accent hover:text-foreground inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 transition-colors"
            >
              <ExternalLink className="size-3" />
              {provider}
            </a>
          )
          : ticket.source === "local"
          ? <span className="shrink-0">{t("tickets.kanban.notSynced")}</span>
          : null}
      </div>
    </div>
  );
}

interface Props {
  tickets: TicketSummary[];
  onMove: (key: string, fromStatus: string, toStatus: string) => Promise<void>;
  onOpenDetail: (ticket: TicketSummary) => void;
  onError: (message: string) => void;
}

/**
 * Board tiket (LOCAL-9FEA29 untuk tampilan, LOCAL-B0F2C7 untuk scroll).
 *
 * **Sumbu scroll dipisah tegas** - ini sumber bug "scroll CSS kadang tidak
 * terapply":
 *
 * | Elemen | Sumbu | Kelas |
 * | --- | --- | --- |
 * | `KanbanBoard` (deret kolom) | horizontal saja | `scroll-x` + `overflow-y-hidden` |
 * | `KanbanColumnContent` (isi kolom) | vertikal saja | `scroll-y` (gutter stabil) |
 *
 * `overflow-x-auto` sendirian membuat `overflow-y` terhitung `auto`, sehingga
 * padding board memunculkan scrollbar vertikal 4 px - tak terlihat di macOS
 * (scrollbar overlay) tetapi jelas di Windows/Linux. `overflow-y-hidden`
 * mengunci sumbu kedua. `scroll-y` pada isi kolom memberi `scrollbar-gutter:
 * stable` supaya lebar kartu tidak bergeser saat scrollbar muncul.
 *
 * PROD-8 menambah tampilan **Grafik** (React Flow) di atas board: node = tiket,
 * edge = `depends_on`, jalur kritis + tiket yang memblokir ditandai.
 */
export function TicketKanbanBoard({ tickets, onMove, onOpenDetail, onError }: Props) {
  const { t } = useI18n();
  const board = useMemo(() => buildBoard(tickets), [tickets]);
  const [columns, setColumns] = useState<TicketColumns>(() => buildBoard(tickets).columns);
  const [view, setView] = useState<"board" | "graph">("board");

  useEffect(() => {
    setColumns(board.columns);
  }, [board]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 pb-1.5">
        <Button
          variant={view === "board" ? "secondary" : "ghost"}
          size="sm"
          className="h-6 gap-1 px-2 text-[11px]"
          aria-pressed={view === "board"}
          onClick={() => setView("board")}
        >
          <LayoutGrid className="size-3" />
          {t("tickets.graph.viewBoard")}
        </Button>
        <Button
          variant={view === "graph" ? "secondary" : "ghost"}
          size="sm"
          className="h-6 gap-1 px-2 text-[11px]"
          aria-pressed={view === "graph"}
          onClick={() => setView("graph")}
        >
          <GitBranch className="size-3" />
          {t("tickets.graph.viewGraph")}
        </Button>
      </div>

      {view === "graph"
        ? (
          <div className="min-h-0 flex-1">
            <Suspense
              fallback={
                <div className="text-muted-foreground flex h-full items-center justify-center">
                  <Spinner />
                </div>
              }
            >
              <TicketDependencyGraph onOpenDetail={onOpenDetail} />
            </Suspense>
          </div>
        )
        : (
          <Kanban
            value={columns}
            onValueChange={setColumns}
            getItemValue={(ticket) => ticket.key}
            className="flex h-full min-h-0 flex-col"
            onValueCommit={async (next, meta) => {
              if (meta.kind === "column") {
                setColumns(next);
                return;
              }
              if (meta.overContainer === meta.activeContainer) return;
              const previous = meta.previousValue;
              try {
                await onMove(
                  String(meta.event.active.id),
                  meta.activeContainer,
                  board.target[meta.overContainer] ?? meta.overContainer,
                );
              } catch (error) {
                setColumns(previous);
                onError((error as Error).message);
              }
            }}
          >
            <KanbanBoard
              aria-label={t("tickets.kanban.boardAria")}
              className="scroll-x flex h-full min-h-0 items-stretch gap-2.5 overflow-y-hidden pb-1.5"
            >
              {Object.entries(columns).map(([status, items]) => {
                const tone = columnTone(status);
                return (
                  <KanbanColumn
                    key={status}
                    value={status}
                    className={cn(
                      "bg-muted/20 flex h-full w-72 shrink-0 flex-col overflow-hidden rounded-lg border border-t-2 border-border/70 shadow-xs",
                      tone.bar,
                    )}
                  >
                    <div
                      className={cn(
                        "flex items-center gap-2 border-b border-border/60 px-2.5 py-2",
                        tone.header,
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn("size-1.5 shrink-0 rounded-full", tone.dot)}
                      />
                      <span className="truncate text-[11px] font-semibold tracking-wide uppercase">
                        {status}
                      </span>
                      <Badge
                        variant="secondary"
                        className="ml-auto h-4 min-w-4 shrink-0 justify-center rounded px-1 text-[10px] tabular-nums"
                      >
                        {items.length}
                      </Badge>
                    </div>
                    <KanbanColumnContent
                      value={status}
                      className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-1.5"
                    >
                      {items.length === 0
                        ? (
                          <div className="text-muted-foreground/50 flex min-h-20 flex-1 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border/60 px-2 py-4 text-center">
                            <Inbox aria-hidden className="size-4" />
                            <span className="text-[11px]">{t("tickets.kanban.empty")}</span>
                          </div>
                        )
                        : null}
                      {items.map((ticket) => (
                        <KanbanItem key={ticket.key} value={ticket.key}>
                          <KanbanItemHandle>
                            <TicketCard ticket={ticket} onOpenDetail={onOpenDetail} />
                          </KanbanItemHandle>
                        </KanbanItem>
                      ))}
                    </KanbanColumnContent>
                  </KanbanColumn>
                );
              })}
            </KanbanBoard>
            <KanbanOverlay>
              <div className="border-primary/40 bg-muted/20 size-full rounded-md border-2 border-dashed" />
            </KanbanOverlay>
          </Kanban>
        )}
    </div>
  );
}
