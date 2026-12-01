import { TabBarChrome } from "@/components/TabBarChrome";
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
 * tipis untuk `App.tsx` yang belum dijalankan patch ber-anchor
 * (`deno task ui:tab-split --write`).
 *
 * Kontrak `EditorTab`/`TabKind` di-re-export dari sini supaya import lama
 * (`tab-shell.ts`, `useEditorTabs.ts`) tidak perlu diubah pemakainya.
 *
 * Chrome jendela (`TabBarChrome`) ditempel sebagai slot `trailing`, sama seperti
 * di `TabWorkspace`. Saat belum ada tab sama sekali, bar tetap dirender supaya
 * tombol chat/focus + kontrol jendela `frameless` tidak hilang dari layar.
 */
export function TabsBar({ tabs, activeId, onSelect, onClose }: Props) {
  const { t } = useI18n();
  if (tabs.length === 0) {
    return (
      <div className="flex h-[35px] shrink-0 items-center justify-end border-b border-b-border/60 bg-[var(--tabbar)] pr-1">
        <TabBarChrome />
      </div>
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
      trailing={<TabBarChrome />}
    />
  );
}
