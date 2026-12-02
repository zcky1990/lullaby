import { TabStrip } from "@/components/TabStrip";
import { PRIMARY } from "@/lib/tab-groups";
import { requestTabMenuAction } from "@/lib/tab-menu";
import type { EditorTab } from "@/lib/tab-types";
import { useI18n } from "@/lib/i18n";

export type { EditorTab, TabKind } from "@/lib/tab-types";

interface Props {
  tabs: EditorTab[];
  activeId: string | null;
  /** Diabaikan; dipertahankan agar call site lama tetap valid (lihat catatan). */
  splitId?: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}

/**
 * Strip tab **shell lama** (satu strip di atas area konten).
 *
 * Sejak split view memakai model editor group (ala VS Code), strip dirender per
 * pane oleh `TabStrip` di dalam `TabWorkspace`. Komponen ini tinggal adapter
 * tipis untuk call site lama.
 *
 * Window chrome lives in the dedicated `TitleBar` — this strip is tabs only.
 */
export function TabsBar({ tabs, activeId, onSelect, onClose }: Props) {
  const { t } = useI18n();
  if (tabs.length === 0) {
    return (
      <div className="flex h-[35px] shrink-0 items-stretch border-b border-b-border/60 bg-[var(--tabbar)]" />
    );
  }
  return (
    <TabStrip
      groupId={PRIMARY}
      tabs={tabs}
      activeId={activeId}
      focused
      totalTabs={tabs.length}
      splitOpen={false}
      label={t("nav.tab.groupPrimary")}
      onSelect={onSelect}
      onClose={onClose}
      onMoveToGroup={(id) => requestTabMenuAction("split", id)}
    />
  );
}
