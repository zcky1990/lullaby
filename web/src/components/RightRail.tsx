import { useEffect, useRef } from "react";
import { Maximize2, MessageSquare, Minimize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CHAT_OPEN_REQUEST_EVENT } from "@/lib/chat-drag";
import { useI18n } from "@/lib/i18n";
import { LAYOUT_SHORTCUT, setLayoutMode } from "@/lib/layout-mode";
import { useLayoutMode } from "@/hooks/useLayoutMode";
import { cn } from "@/lib/utils";

interface Props {
  chatOpen: boolean;
  onToggleChat: () => void;
  projectName?: string;
  workspace?: string | null;
}

/** Tombol rail: target klik 28 px, ikon 16 px (`[&_svg]:size-4`). */
const RAIL_BUTTON = "size-7 rounded-md border border-transparent transition-all [&_svg]:size-4";
const RAIL_BUTTON_ACTIVE =
  "border-primary/20 bg-primary/10 text-primary shadow-sm hover:bg-primary/15";
const RAIL_BUTTON_IDLE = "text-muted-foreground hover:bg-accent hover:text-foreground";

/**
 * Rail kanan shell (LOCAL-53944F → LOCAL-8A470B).
 *
 * Dulu ini top bar 52 px berisi branding + tombol Chat/Focus. Bar itu dihapus
 * supaya area konten bertambah ±52 px; tombolnya pindah ke rail vertikal 36 px.
 * Sejak LOCAL-8A470B rail adalah **flex sibling** sungguhan di dalam baris
 * `div.flex.min-h-0.flex-1` milik `App.tsx` (elemen terakhir), bukan lagi
 * `position: fixed`:
 *
 * - tidak perlu `padding-right` kompensasi di `#root` (rail memakan ruangnya
 *   sendiri di baris flex),
 * - tidak perlu `z-index` untuk mengalahkan panel chat,
 * - tinggi rail otomatis mengikuti baris, dan urutan tab-order DOM natural.
 *
 * Branding (logo, nama project, `workspace_path`) tidak dirender di sini;
 * informasinya ada di `StatusBar` dan sebagai tooltip area drag rail.
 *
 * Yang **wajib** tetap di file ini:
 * - `useLayoutMode()` — efeknya memasang `data-layout`, auto-membuka chat, dan
 *   memfokuskan tab Ticket saat masuk focus mode. Rail selalu ter-mount, jadi
 *   hook tidak boleh dipindah ke komponen conditional.
 * - listener `rnd:chat-open-request` — dipakai drag dokumen/tiket ke chat.
 * - root rail harus `<div>` (bukan `nav`/`aside`/`footer`) dan tanpa lebar
 *   activity bar, karena `web/src/focus-layout.css` menyembunyikan elemen
 *   tersebut; kalau rail ikut hilang, user terkunci di focus mode.
 */
export function RightRail({ chatOpen, onToggleChat, projectName, workspace }: Props) {
  const { t } = useI18n();
  const layout = useLayoutMode();
  const focusMode = layout === "focus";
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const toggleChatRef = useRef(onToggleChat);
  toggleChatRef.current = onToggleChat;

  /**
   * Panel chat bisa diminta terbuka dari komponen mana pun (drag dokumen/tiket,
   * tombol "Kerjakan tiket"). Visibility tetap milik App, jadi request diteruskan
   * lewat toggle yang sama dengan tombol rail.
   */
  useEffect(() => {
    const handler = () => {
      if (!chatOpenRef.current) toggleChatRef.current();
    };
    window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
    return () => window.removeEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
  }, []);

  const workspaceLabel = workspace ?? t("toolbar.noWorkspace");

  return (
    <div
      className="chrome-rail w-9 shrink-0"
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t("toolbar.rail.label")}
    >
      <Button
        size="icon"
        variant="ghost"
        onClick={() => setLayoutMode(focusMode ? "standard" : "focus")}
        className={cn(RAIL_BUTTON, focusMode ? RAIL_BUTTON_ACTIVE : RAIL_BUTTON_IDLE)}
        aria-label={focusMode ? t("toolbar.focus.off") : t("toolbar.focus.on")}
        aria-pressed={focusMode}
        title={`${
          focusMode ? t("toolbar.focus.deactivate") : t("toolbar.focus.activate")
        } — ${LAYOUT_SHORTCUT}`}
      >
        {focusMode ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
      </Button>
      <Button
        size="icon"
        variant="ghost"
        onClick={onToggleChat}
        className={cn(RAIL_BUTTON, chatOpen ? RAIL_BUTTON_ACTIVE : RAIL_BUTTON_IDLE)}
        aria-label={t("toolbar.chat")}
        aria-pressed={chatOpen}
        title={t("toolbar.chat")}
      >
        <MessageSquare className="size-4" />
      </Button>
      {chatOpen ? (
        <Button
          size="icon"
          variant="ghost"
          onClick={onToggleChat}
          className={cn(RAIL_BUTTON, RAIL_BUTTON_IDLE)}
          aria-label={t("toolbar.chat.close")}
          title={t("toolbar.chat.close")}
        >
          <X className="size-4" />
        </Button>
      ) : null}

      <div className="chrome-rail__divider" aria-hidden="true" />
      {/* Area drag window desktop: rail satu-satunya handle setelah bar atas hilang. */}
      <div
        className="chrome-rail__drag"
        aria-hidden="true"
        title={`${projectName ?? "Lullaby"} — ${workspaceLabel}`}
      />
    </div>
  );
}
