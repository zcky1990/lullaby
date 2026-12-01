import { useState } from "react";
import type { DragEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightToLine,
  CircleX,
  Columns2,
  ListX,
  X,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useI18n } from "@/lib/i18n";
import { requestTabMenuAction } from "@/lib/tab-menu";
import { dropEdgeAt, requestTabReorder, type TabDropEdge } from "@/lib/tab-order";
import { tabIcon } from "@/lib/tab-shell";
import { cn } from "@/lib/utils";

export type TabKind =
  | "workspace"
  | "ticket"
  | "settings"
  | "global"
  | "document"
  | "file"
  | "review"
  | "git"
  | "workflow"
  | "workflow-docs"
  | "cron"
  | "cron-docs";

export interface EditorTab {
  id: string;
  kind: TabKind;
  title: string;
  ref?: string;
  loading?: boolean;
  error?: string;
  content?: string;
  binary?: boolean;
  size?: number;
  source?: "local" | "docmost" | "notion" | "confluence";
  syncStatus?: "local" | "synced" | "error";
  syncTarget?: "docmost" | "notion" | "confluence";
  pageId?: string;
  preview?: boolean;
  dirty?: boolean;
  line?: number;
}

interface Props {
  tabs: EditorTab[];
  activeId: string | null;
  /** Tab yang dipin di pane split (kanan); `null` = split view tertutup. */
  splitId?: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}

/**
 * Tab strip.
 *
 * Urutan bisa diubah dengan **drag & drop** (HTML5 DnD, tanpa dependency baru)
 * atau `Alt+←` / `Alt+→` saat tombol tab fokus. Seperti `tab-menu.ts`, komponen
 * ini tidak memegang state tab: permintaan pindah dikirim lewat
 * `requestTabReorder` / `requestTabMenuAction` dan diterapkan `useEditorTabs`.
 *
 * `splitId` menandai tab yang dipin di pane kanan (split view A/B). Penanda
 * `Columns2` dirender di tab itu supaya status pin terlihat langsung di strip.
 */
export function TabsBar({ tabs, activeId, splitId = null, onSelect, onClose }: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; edge: TabDropEdge } | null>(null);

  if (tabs.length === 0) return null;

  const resetDrag = () => {
    setDragId(null);
    setDrop(null);
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, id: string) => {
    setDragId(id);
    setDrop(null);
    event.dataTransfer.effectAllowed = "move";
    // Firefox tidak memulai drag tanpa payload.
    event.dataTransfer.setData("text/plain", id);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, id: string) => {
    if (!dragId || dragId === id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const edge = dropEdgeAt(event.clientX, event.currentTarget.getBoundingClientRect());
    setDrop((current) => (current?.id === id && current.edge === edge ? current : { id, edge }));
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, id: string) => {
    if (!dragId || dragId === id) return;
    event.preventDefault();
    const edge = drop?.id === id
      ? drop.edge
      : dropEdgeAt(event.clientX, event.currentTarget.getBoundingClientRect());
    requestTabReorder({ id: dragId, targetId: id, edge });
    resetDrag();
  };

  return (
    <div className="flex items-stretch overflow-x-auto border-b bg-[var(--tabbar)]">
      {tabs.map((tab, index) => (
        <TabItem
          key={tab.id}
          tab={tab}
          index={index}
          total={tabs.length}
          active={tab.id === activeId}
          pinned={tab.id === splitId}
          splitOpen={splitId !== null}
          dragging={tab.id === dragId}
          dropEdge={drop?.id === tab.id ? drop.edge : null}
          onSelect={onSelect}
          onClose={onClose}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          onDragEnd={resetDrag}
        />
      ))}
    </div>
  );
}

interface TabItemProps {
  tab: EditorTab;
  index: number;
  total: number;
  active: boolean;
  pinned: boolean;
  splitOpen: boolean;
  dragging: boolean;
  dropEdge: TabDropEdge | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>, id: string) => void;
  onDragOver: (event: DragEvent<HTMLDivElement>, id: string) => void;
  onDrop: (event: DragEvent<HTMLDivElement>, id: string) => void;
  onDragEnd: () => void;
}

function TabItem({
  tab,
  index,
  total,
  active,
  pinned,
  splitOpen,
  dragging,
  dropEdge,
  onSelect,
  onClose,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: TabItemProps) {
  const { t } = useI18n();
  const Icon = tabIcon(tab.kind);
  const hasAfter = index < total - 1;
  const hasBefore = index > 0;
  /**
   * Tab aktif tidak bisa dipin: pane kanan akan menampilkan isi yang sama
   * dengan pane kiri (dua instance editor untuk file yang sama).
   */
  const canPin = !pinned && !active && total > 1;

  /** `Alt+←/→` = pindahkan tab satu langkah (tanpa mouse). */
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    requestTabMenuAction(event.key === "ArrowLeft" ? "move-left" : "move-right", tab.id);
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          data-tab-id={tab.id}
          data-pinned={pinned ? "true" : undefined}
          draggable
          onDragStart={(event) => onDragStart(event, tab.id)}
          onDragOver={(event) => onDragOver(event, tab.id)}
          onDrop={(event) => onDrop(event, tab.id)}
          onDragEnd={onDragEnd}
          className={cn(
            "group relative flex h-[35px] cursor-grab items-center gap-2 border-t border-r",
            "border-t-transparent px-3 text-xs transition-colors",
            dragging && "opacity-40",
            active
              ? "border-t-primary bg-background text-foreground"
              : "text-muted-foreground hover:bg-accent",
          )}
          onAuxClick={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            onClose(tab.id);
          }}
        >
          {dropEdge ? (
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-y-0 w-0.5 rounded-full bg-primary",
                dropEdge === "before" ? "left-0" : "right-0",
              )}
            />
          ) : null}
          {pinned ? (
            <Columns2
              className="size-3 shrink-0 text-primary"
              aria-label={t("nav.tab.splitPane")}
            />
          ) : null}
          <button
            type="button"
            onClick={() => onSelect(tab.id)}
            onKeyDown={handleKeyDown}
            className="flex max-w-[14rem] items-center gap-2"
            title={tab.title}
            aria-label={tab.title}
          >
            <Icon className="size-3.5 shrink-0" />
            <span className="truncate">{tab.title}</span>
            {tab.dirty ? <span className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
          </button>
          <button
            type="button"
            onClick={() => onClose(tab.id)}
            aria-label={t("nav.tab.closeTab", { title: tab.title })}
            className={cn(
              "rounded p-0.5 hover:bg-accent",
              active ? "opacity-60" : "opacity-0 group-hover:opacity-60",
            )}
          >
            <X className="size-3" />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-60">
        <ContextMenuItem onSelect={() => onClose(tab.id)}>
          <X />
          {t("nav.tab.close")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={total <= 1}
          onSelect={() => requestTabMenuAction("close-others", tab.id)}
        >
          <CircleX />
          {t("nav.tab.closeOthers")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={!hasBefore}
          onSelect={() => requestTabMenuAction("move-left", tab.id)}
        >
          <ArrowLeft />
          {t("nav.tab.moveLeft")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!hasAfter}
          onSelect={() => requestTabMenuAction("move-right", tab.id)}
        >
          <ArrowRight />
          {t("nav.tab.moveRight")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={!canPin}
          onSelect={() => requestTabMenuAction("split", tab.id)}
        >
          <Columns2 />
          {t("nav.tab.split")}
        </ContextMenuItem>
        {splitOpen ? (
          <ContextMenuItem onSelect={() => requestTabMenuAction("close-split")}>
            <X />
            {t("nav.tab.splitClose")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={!hasAfter}
          onSelect={() => requestTabMenuAction("close-after", tab.id)}
        >
          <ArrowRightToLine />
          {t("nav.tab.closeRight")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!hasBefore}
          onSelect={() => requestTabMenuAction("close-before", tab.id)}
        >
          <ArrowLeftToLine />
          {t("nav.tab.closeLeft")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => requestTabMenuAction("close-all")}>
          <ListX />
          {t("nav.tab.closeAll")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
