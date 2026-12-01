import { useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { Maximize2, X } from "lucide-react";
import type { EditorTab } from "@/components/TabsBar";
import { useI18n } from "@/lib/i18n";
import { tabContentClass, tabIcon } from "@/lib/tab-shell";
import { clampSplitWidth, persistSplitWidth, readSplitWidth } from "@/lib/tab-split";

interface Props {
  activeTab: EditorTab | null;
  /** Tab yang dipin di pane kanan; `null` = tampilan satu pane. */
  splitTab: EditorTab | null;
  onActivateSplit: (id: string) => void;
  onCloseSplit: () => void;
  /** Renderer konten tab milik shell (`App.renderTab`). */
  renderTab: (tab: EditorTab) => ReactNode;
  /** Isi area saat tidak ada tab aktif. */
  fallback: ReactNode;
}

/**
 * Area konten tab dengan dukungan **split view A/B**.
 *
 * Pane kiri selalu menampilkan tab aktif; pane kanan menampilkan tab yang
 * dipin (`splitTab`). Membuka split tidak mengubah state apa pun di sini:
 * pin/lepas dikelola `useEditorTabs` (`openInSplit` / `closeSplit`) lewat
 * context menu tab, jadi `TabWorkspace` tetap presentasional.
 *
 * Karena `renderTab` diteruskan sebagai prop, komponen ini tidak perlu tahu
 * jenis tab apa pun. Dua pane tidak boleh menampilkan tab yang sama — `App`
 * menukar pane saat tab yang dipin diklik (Monaco ganda dicegah di sana).
 *
 * Pembungkus luar **tidak** memakai `items-stretch` supaya tidak tersapu
 * `html[data-layout="focus"] main > div.flex.items-stretch` di
 * `web/src/focus-layout.css` (split view harus tetap hidup di focus mode).
 */
export function TabWorkspace({
  activeTab,
  splitTab,
  onActivateSplit,
  onCloseSplit,
  renderTab,
  fallback,
}: Props) {
  const { t } = useI18n();
  const [width, setWidth] = useState(readSplitWidth);
  const containerRef = useRef<HTMLDivElement>(null);

  const startResize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const available = containerRef.current?.getBoundingClientRect().width ??
      Number.POSITIVE_INFINITY;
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

  const SplitIcon = splitTab ? tabIcon(splitTab.kind) : null;

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1">
      <div className={tabContentClass(activeTab?.kind)}>
        {activeTab ? renderTab(activeTab) : fallback}
      </div>
      {splitTab && SplitIcon ? (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("nav.tab.splitResize")}
            onMouseDown={startResize}
            className="w-1 shrink-0 cursor-col-resize bg-border/40 transition-colors hover:bg-primary/40"
          />
          <section
            aria-label={t("nav.tab.splitPane")}
            style={{ width }}
            className="flex min-h-0 shrink-0 flex-col overflow-hidden border-l bg-background"
            data-split-pane="true"
          >
            <header className="flex h-[35px] shrink-0 items-center gap-2 border-b px-3 text-xs">
              <SplitIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate" title={splitTab.title}>{splitTab.title}</span>
              {splitTab.dirty ? (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-primary"
                  title={t("nav.tab.splitUnsaved")}
                />
              ) : null}
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => onActivateSplit(splitTab.id)}
                  aria-label={t("nav.tab.splitFocus")}
                  title={t("nav.tab.splitFocus")}
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Maximize2 className="size-3" />
                </button>
                <button
                  type="button"
                  onClick={onCloseSplit}
                  aria-label={t("nav.tab.splitClose")}
                  title={t("nav.tab.splitClose")}
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </div>
            </header>
            <div className={tabContentClass(splitTab.kind)}>{renderTab(splitTab)}</div>
          </section>
        </>
      ) : null}
    </div>
  );
}
