import { useCallback, useEffect, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from "react";
import { ArrowLeftToLine } from "lucide-react";
import { TabBarChrome } from "@/components/TabBarChrome";
import { TabStrip } from "@/components/TabStrip";
import type { TabWorkspaceModel } from "@/hooks/useEditorTabs";
import { useI18n } from "@/lib/i18n";
import { PRIMARY, SECONDARY, tabsOfGroup, tabById } from "@/lib/tab-groups";
import { tabContentClass } from "@/lib/tab-shell";
import {
  SPLIT_MAX_WIDTH,
  SPLIT_MIN_WIDTH,
  clampSplitWidth,
  persistSplitWidth,
  readSplitWidth,
  resetSplitWidth,
} from "@/lib/tab-split";
import type { EditorTab } from "@/lib/tab-types";

interface Props {
  /** Semua state + aksi tab (grup, strip, split) dari `useEditorTabs`. */
  workspace: TabWorkspaceModel;
  /** Renderer konten tab milik shell (`App.renderTab`). */
  renderTab: (tab: EditorTab) => ReactNode;
  /** Isi area saat tidak ada tab aktif. */
  fallback: ReactNode;
}

/**
 * Area konten tab dengan **dua editor group** seperti VS Code.
 *
 * | Aksi | Hasil |
 * | --- | --- |
 * | `Cmd/Ctrl+\` | Tab aktif pindah ke pane kanan; tekan lagi = gabung kembali |
 * | `Cmd/Ctrl+1` / `2` | Fokuskan pane kiri / kanan |
 * | Klik di dalam pane | Pane itu jadi pane aktif (strip-nya lebih tegas) |
 * | Drag tab ke strip pane lain | Tab pindah pane, urutan mengikuti sisi drop |
 * | Tutup tab terakhir pane kanan | Split otomatis tertutup |
 * | Drag grip | Ubah lebar (min 280 px, maks 60% area) |
 * | Double-click / `Enter` pada grip | Kembalikan lebar ke setengah area |
 *
 * Setiap pane punya strip sendiri, jadi mengklik tab di pane kanan tidak lagi
 * menukar isi pane kiri (batasan model "pin tab" sebelumnya). Sebuah tab hanya
 * boleh berada di satu pane - tidak ada dua Monaco untuk file yang sama.
 *
 * Pembungkus luar sengaja tidak memakai perataan regang silang, supaya tidak
 * tersapu aturan focus layout di `web/src/focus-layout.css` (split view harus
 * tetap hidup di focus mode). Kontrak ini dijaga `web/src/lib/tab-ui.test.ts`.
 *
 * **Chrome jendela** (`TabBarChrome`: nama project, Chat, Focus, minimize/close)
 * dirender sebagai slot `trailing` pada strip paling kanan - strip kanan bila
 * split terbuka, strip kiri bila tidak. Dengan begitu tombol selalu berada di
 * ujung kanan tab bar tanpa baris tambahan (LOCAL-C7E1A4 rev. 2).
 */
export function TabWorkspace({ workspace, renderTab, fallback }: Props) {
  const { t } = useI18n();
  const { tabs, groups, splitOpen } = workspace;
  const [width, setWidth] = useState(readSplitWidth);
  const containerRef = useRef<HTMLDivElement>(null);

  const primaryTabs = tabsOfGroup(tabs, groups.primary.ids);
  const secondaryTabs = tabsOfGroup(tabs, groups.secondary.ids);
  const primaryTab = tabById(tabs, groups.primary.activeId);
  const secondaryTab = tabById(tabs, groups.secondary.activeId);
  const { select, close, focusGroup, moveToGroup, split, mergeSplit } = workspace;

  const availableWidth = useCallback(
    () => containerRef.current?.getBoundingClientRect().width ?? Number.POSITIVE_INFINITY,
    [],
  );

  const applyWidth = useCallback((next: number) => {
    setWidth(clampSplitWidth(next, availableWidth()));
  }, [availableWidth]);

  const resetWidth = useCallback(() => {
    const next = resetSplitWidth(availableWidth());
    setWidth(next);
    persistSplitWidth(next);
  }, [availableWidth]);

  const startResize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const available = availableWidth();
    let latest = startWidth;
    const onMove = (moveEvent: MouseEvent) => {
      // Geser grip ke kiri = pane kanan melebar.
      latest = clampSplitWidth(startWidth + (startX - moveEvent.clientX), available);
      setWidth(latest);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      persistSplitWidth(latest);
    };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleDividerKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      applyWidth(width + 24);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      applyWidth(width - 24);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      resetWidth();
    }
  };

  /**
   * Lebar dipersempit otomatis saat area konten mengecil (chat dibuka, window
   * di-resize) supaya pane kiri tidak pernah hilang dari layar.
   */
  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const total = entries[0]?.contentRect.width;
      if (!total) return;
      setWidth((current) => {
        const next = clampSplitWidth(current, total);
        return next === current ? current : next;
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /** Shortcut pane: `Cmd/Ctrl+\` split/toggle, `Cmd/Ctrl+1|2` fokus pane. */
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === "\\") {
        event.preventDefault();
        split();
        return;
      }
      if (event.key === "1") {
        event.preventDefault();
        focusGroup(PRIMARY);
        return;
      }
      if (event.key === "2" && splitOpen) {
        event.preventDefault();
        focusGroup(SECONDARY);
      }
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true });
  }, [split, focusGroup, splitOpen]);

  const paneContent = (tab: EditorTab | null, stripCount: number) => (
    <div className={tabContentClass(tab?.kind)}>
      {tab
        ? renderTab(tab)
        : (
          <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
            {stripCount === 0 ? t("nav.tab.emptyPane") : fallback}
          </div>
        )}
    </div>
  );

  /** Chrome hanya dirender sekali: di strip paling kanan. */
  const chrome = <TabBarChrome />;

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1">
      <section
        data-pane={PRIMARY}
        data-focused={groups.focused === PRIMARY ? "true" : undefined}
        aria-label={t("nav.tab.groupPrimary")}
        onMouseDownCapture={() => focusGroup(PRIMARY)}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <TabStrip
          groupId={PRIMARY}
          tabs={primaryTabs}
          activeId={groups.primary.activeId}
          focused={groups.focused === PRIMARY}
          totalTabs={tabs.length}
          splitOpen={splitOpen}
          label={t("nav.tab.groupPrimary")}
          onSelect={select}
          onClose={close}
          onMoveToGroup={moveToGroup}
          trailing={splitOpen ? undefined : chrome}
        />
        {paneContent(primaryTab, primaryTabs.length)}
      </section>
      {splitOpen
        ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("nav.tab.splitResize")}
              aria-valuenow={width}
              aria-valuemin={SPLIT_MIN_WIDTH}
              aria-valuemax={SPLIT_MAX_WIDTH}
              aria-valuetext={`${width}px`}
              tabIndex={0}
              title={t("nav.tab.splitReset")}
              onMouseDown={startResize}
              onDoubleClick={resetWidth}
              onKeyDown={handleDividerKey}
              className="w-1 shrink-0 cursor-col-resize bg-border/40 transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
            />
            <section
              data-pane={SECONDARY}
              data-split-pane="true"
              data-focused={groups.focused === SECONDARY ? "true" : undefined}
              aria-label={t("nav.tab.groupSecondary")}
              style={{ width }}
              onMouseDownCapture={() => focusGroup(SECONDARY)}
              className="flex min-h-0 shrink-0 flex-col overflow-hidden border-l"
            >
              <TabStrip
                groupId={SECONDARY}
                tabs={secondaryTabs}
                activeId={groups.secondary.activeId}
                focused={groups.focused === SECONDARY}
                totalTabs={tabs.length}
                splitOpen={splitOpen}
                label={t("nav.tab.groupSecondary")}
                onSelect={select}
                onClose={close}
                onMoveToGroup={moveToGroup}
                trailing={(
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={mergeSplit}
                      aria-label={t("nav.tab.splitMerge")}
                      title={t("nav.tab.splitMerge")}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <ArrowLeftToLine className="size-3" />
                    </button>
                    {chrome}
                  </div>
                )}
              />
              {paneContent(secondaryTab, secondaryTabs.length)}
            </section>
          </>
        )
        : null}
    </div>
  );
}

/** Jangan bajak shortcut saat user mengetik (input/textarea/Monaco). */
function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tag = element.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (element.isContentEditable) return true;
  return !!element.closest?.(".monaco-editor");
}
