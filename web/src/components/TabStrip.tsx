import { useState } from "react";
import type {
  DragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from "react";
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
import { useScrollFade } from "@/hooks/useScrollFade";
import { useI18n } from "@/lib/i18n";
import { horizontalWheelDelta } from "@/lib/scroll-fade";
import { PRIMARY, requestTabGroupMove, type TabGroupId } from "@/lib/tab-groups";
import { requestTabMenuAction } from "@/lib/tab-menu";
import { dropEdgeAt, requestTabReorder, type TabDropEdge } from "@/lib/tab-order";
import { tabIcon } from "@/lib/tab-shell";
import type { EditorTab } from "@/lib/tab-types";
import { toggleMaximizeWindow } from "@/lib/window-controls";
import { endWindowDrag, hasWindowDrag, moveWindowDrag, startWindowDrag } from "@/lib/window-drag";
import { cn } from "@/lib/utils";

interface Props {
  /** Grup yang diwakili strip ini. */
  groupId: TabGroupId;
  /** Tab grup ini, sudah urut. */
  tabs: EditorTab[];
  activeId: string | null;
  /** Grup ini grup yang sedang fokus (judul tab aktif lebih tegas). */
  focused: boolean;
  /** Jumlah tab seluruh grup - dasar status nonaktif "tutup tab lain". */
  totalTabs: number;
  /** Split sedang terbuka (menu "pindah ke pane lain" selalu tersedia). */
  splitOpen: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onMoveToGroup: (id: string, groupId: TabGroupId) => void;
  /** Slot kanan strip (chrome jendela, tombol gabung pane, ...). */
  trailing?: ReactNode;
  /** `aria-label` strip. */
  label: string;
}

/**
 * Strip tab **satu editor group** (ala VS Code: setiap pane punya stripnya).
 *
 * Seperti `tab-menu.ts`, komponen ini tidak memegang state tab: drag mengirim
 * `requestTabReorder` (urutan di grup yang sama) atau `requestTabGroupMove`
 * (pindah pane), context menu mengirim `requestTabMenuAction`, dan
 * `useEditorTabs` yang menerapkan semuanya.
 *
 * Struktur: `div` pembungkus (border + latar tab bar) -> `role="tablist"`
 * (tab + area drag kosong) -> optional slot `trailing` di luar tablist. Slot dipisah dari
 * tablist supaya tombol non-tab tidak berada di dalam `tablist` (ARIA), dan
 * supaya area drag tidak menutupi tombol chrome.
 *
 * **Scroll horizontal (LOCAL-B0F2C7).** Tab tidak pernah menyusut (`shrink-0`
 * pada `TabItem`): ketika tidak muat, strip yang menggulir - bukan judul tab
 * yang terpotong tanpa bisa dijangkau. Strip memakai kelas `.tabbar-scroll`
 * (`web/src/scroll.css`) yang mengunci **satu sumbu** (`overflow-y: hidden`)
 * dan menyembunyikan scrollbar; sebagai penanda ada fade tepi
 * (`data-scroll-fade`, diukur `useScrollFade`) dan roda mouse vertikal
 * diterjemahkan ke scroll horizontal (`horizontalWheelDelta`).
 *
 * **Area drag** (`data-tabbar-drag`) adalah satu-satunya pegangan untuk
 * memindahkan window `frameless`: title bar OS tidak ada lagi, dan
 * `-webkit-app-region: drag` tidak terdokumentasi untuk webview Deno. Karena itu
 * drag dikerjakan lewat binding `windowDrag` (`web/src/lib/window-drag.ts`).
 * Klik dua kali di area itu = toggle maximize lewat `setSize` + screen.avail*.
 */
export function TabStrip({
  groupId,
  tabs,
  activeId,
  focused,
  totalTabs,
  splitOpen,
  onSelect,
  onClose,
  onMoveToGroup,
  trailing,
  label,
}: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; edge: TabDropEdge } | null>(null);
  /** Fade tepi: mengukur `scrollLeft`/`scrollWidth` tanpa memicu render ulang. */
  const stripRef = useScrollFade<HTMLDivElement>(tabs.length);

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
    event.preventDefault();
    const dragged = dragId ?? event.dataTransfer.getData("text/plain");
    if (!dragged || dragged === id) {
      resetDrag();
      return;
    }
    const edge = drop?.id === id
      ? drop.edge
      : dropEdgeAt(event.clientX, event.currentTarget.getBoundingClientRect());
    if (tabs.some((tab) => tab.id === dragged)) {
      // Satu grup: ubah urutan.
      requestTabReorder({ id: dragged, targetId: id, edge });
    } else {
      // Beda grup: pindahkan tab ke pane ini, di sisi yang ditunjuk pointer.
      requestTabGroupMove({ id: dragged, toGroup: groupId, targetId: id, edge });
    }
    resetDrag();
  };

  /** Drop di ruang kosong strip = taruh di akhir strip grup ini. */
  const handleStripDrop = (event: DragEvent<HTMLDivElement>) => {
    const dragged = dragId ?? event.dataTransfer.getData("text/plain");
    if (!dragged || tabs.some((tab) => tab.id === dragged)) {
      resetDrag();
      return;
    }
    event.preventDefault();
    requestTabGroupMove({ id: dragged, toGroup: groupId });
    resetDrag();
  };

  const handleStripDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!dragId || tabs.some((tab) => tab.id === dragId)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };

  /**
   * Roda mouse vertikal di atas strip = scroll horizontal.
   *
   * Tidak memanggil `preventDefault()` (listener `wheel` React bersifat pasif dan
   * strip tidak punya sumbu vertikal), jadi tidak ada warning "passive listener".
   */
  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    if (element.scrollWidth <= element.clientWidth) return;
    const delta = horizontalWheelDelta(event.deltaX, event.deltaY, event.shiftKey);
    if (delta === 0) return;
    element.scrollLeft += delta;
  };

  /**
   * Drag window dari area kosong strip.
   *
   * `screenX`/`screenY` (bukan `clientX`) yang dikirim: posisi window dihitung
   * dari koordinat layar, jadi pergeseran tidak terpengaruh perubahan layout di
   * dalam halaman.
   */
  const beginWindowDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !hasWindowDrag()) return;
    event.preventDefault();
    startWindowDrag(event.screenX, event.screenY);
    const onMove = (moveEvent: PointerEvent) => {
      moveWindowDrag(moveEvent.screenX, moveEvent.screenY);
    };
    const onUp = () => {
      endWindowDrag();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      className={cn(
        "flex shrink-0 items-stretch border-b bg-[var(--tabbar)]",
        focused ? "border-b-border" : "border-b-border/60",
      )}
    >
      <div
        ref={stripRef}
        role="tablist"
        aria-label={label}
        aria-orientation="horizontal"
        data-tab-group={groupId}
        data-focused={focused ? "true" : undefined}
        onDragOver={handleStripDragOver}
        onDrop={handleStripDrop}
        onWheel={handleWheel}
        className="tabbar-scroll flex min-w-0 flex-1 items-stretch"
      >
        {tabs.map((tab, index) => (
          <TabItem
            key={tab.id}
            tab={tab}
            groupId={groupId}
            index={index}
            total={tabs.length}
            totalTabs={totalTabs}
            active={tab.id === activeId}
            focused={focused}
            splitOpen={splitOpen}
            dragging={tab.id === dragId}
            dropEdge={drop?.id === tab.id ? drop.edge : null}
            onSelect={onSelect}
            onClose={onClose}
            onMoveToGroup={onMoveToGroup}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onDragEnd={resetDrag}
          />
        ))}
        <div
          data-tabbar-drag
          aria-hidden="true"
          onPointerDown={beginWindowDrag}
          onDoubleClick={() => {
            void toggleMaximizeWindow();
          }}
          className="min-w-6 flex-1 self-stretch"
        />
      </div>
      {trailing
        ? (
          <div data-tabbar-chrome-slot className="flex shrink-0 items-center pr-1">
            {trailing}
          </div>
        )
        : null}
    </div>
  );
}

interface TabItemProps {
  tab: EditorTab;
  groupId: TabGroupId;
  index: number;
  /** Jumlah tab di strip ini. */
  total: number;
  /** Jumlah tab seluruh grup. */
  totalTabs: number;
  active: boolean;
  focused: boolean;
  splitOpen: boolean;
  dragging: boolean;
  dropEdge: TabDropEdge | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onMoveToGroup: (id: string, groupId: TabGroupId) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>, id: string) => void;
  onDragOver: (event: DragEvent<HTMLDivElement>, id: string) => void;
  onDrop: (event: DragEvent<HTMLDivElement>, id: string) => void;
  onDragEnd: () => void;
}

function TabItem({
  tab,
  groupId,
  index,
  total,
  totalTabs,
  active,
  focused,
  splitOpen,
  dragging,
  dropEdge,
  onSelect,
  onClose,
  onMoveToGroup,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: TabItemProps) {
  const { t } = useI18n();
  const Icon = tabIcon(tab.kind);
  const hasAfter = index < total - 1;
  const hasBefore = index > 0;
  const target: TabGroupId = groupId === PRIMARY ? "secondary" : "primary";

  /** `Alt+Left/Right` = pindahkan tab satu langkah (tanpa mouse). */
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
          draggable
          onDragStart={(event) => onDragStart(event, tab.id)}
          onDragOver={(event) => onDragOver(event, tab.id)}
          onDrop={(event) => onDrop(event, tab.id)}
          onDragEnd={onDragEnd}
          className={cn(
            // `shrink-0`: tab tidak boleh menyusut - kelebihan tab diselesaikan
            // dengan scroll horizontal strip (LOCAL-B0F2C7).
            "group relative flex h-[35px] shrink-0 cursor-grab items-center gap-2 border-t border-r",
            "border-t-transparent px-3 text-xs transition-colors",
            dragging && "opacity-40",
            active && focused && "border-t-primary bg-background text-foreground",
            active && !focused && "border-t-transparent bg-accent/70 text-foreground",
            !active && "text-muted-foreground hover:bg-accent",
          )}
          onAuxClick={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            onClose(tab.id);
          }}
        >
          {dropEdge
            ? (
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-y-0 w-0.5 rounded-full bg-primary",
                  dropEdge === "before" ? "left-0" : "right-0",
                )}
              />
            )
            : null}
          <button
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(tab.id)}
            onKeyDown={handleKeyDown}
            className="flex max-w-[14rem] items-center gap-2"
            title={tab.title}
            aria-label={tab.title}
          >
            <Icon className="size-3.5 shrink-0" />
            <span className={cn("truncate", active && !focused && "text-muted-foreground")}>
              {tab.title}
            </span>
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
          disabled={totalTabs <= 1}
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
          onSelect={() => onMoveToGroup(tab.id, target)}
          title={t("nav.tab.splitToggle")}
        >
          <Columns2 />
          {target === "secondary" ? t("nav.tab.splitToRight") : t("nav.tab.splitToLeft")}
        </ContextMenuItem>
        {splitOpen
          ? (
            <ContextMenuItem onSelect={() => requestTabMenuAction("close-split")}>
              <X />
              {t("nav.tab.splitMerge")}
            </ContextMenuItem>
          )
          : null}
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
        <ContextMenuItem onSelect={() => requestTabMenuAction("close-all", tab.id)}>
          <ListX />
          {t("nav.tab.closeAll")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
