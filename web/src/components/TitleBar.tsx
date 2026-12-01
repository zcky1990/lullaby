import { useEffect, useRef } from "react";
import { Maximize2, MessageSquare, Minimize2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { syncWindowTitle } from "@/lib/bindings";
import { CHAT_OPEN_REQUEST_EVENT } from "@/lib/chat-drag";
import { useI18n } from "@/lib/i18n";
import { LAYOUT_SHORTCUT, setLayoutMode } from "@/lib/layout-mode";
import { compactPath, documentTitle, titleText } from "@/lib/window-title";
import { useLayoutMode } from "@/hooks/useLayoutMode";
import { cn } from "@/lib/utils";

interface Props {
  chatOpen: boolean;
  onToggleChat: () => void;
  projectName?: string;
  workspace?: string | null;
}

/** Tombol title bar: target klik 28 px, ikon 16 px (`[&_svg]:size-4`). */
const BAR_BUTTON = "size-7 rounded-md border border-transparent transition-all [&_svg]:size-4";
const BAR_BUTTON_ACTIVE =
  "border-primary/20 bg-primary/10 text-primary shadow-sm hover:bg-primary/15";
const BAR_BUTTON_IDLE = "text-muted-foreground hover:bg-accent hover:text-foreground";

/**
 * Title bar shell (LOCAL-C7E1A4).
 *
 * Sejarah singkat: top bar 52 px dihapus di LOCAL-53944F, tombol Chat/Focus
 * pindah ke rail vertikal kanan (LOCAL-8A470B). Di LOCAL-C7E1A4 tombol itu
 * pindah lagi ke **title bar 36 px** di atas shell, karena judul jendela harus
 * menampilkan nama project dan rail vertikal tidak punya tempat untuk teks.
 *
 * Kenapa `position: fixed` (bukan anak flow shell)?
 * `App.tsx` 70,8 KB tidak bisa ditulis ulang utuh lewat tool chat (batas baca
 * ±50.000 karakter), jadi komponen ini **tidak boleh** menuntut perubahan
 * shell. Bar di-`fixed` di atas, dan ruangnya dikompensasi CSS
 * (`web/src/titlebar.css` → `.flex.h-full.flex-col:has(.app-titlebar)`), jadi
 * benar untuk dua bentuk `App.tsx`: anak langsung shell kolom (bentuk lama
 * `<WindowToolbar/>`) maupun flex sibling terakhir di baris
 * `div.flex.min-h-0.flex-1` (bentuk setelah `deno task ui:right-rail --write`).
 *
 * Kontrak yang **wajib** dipertahankan (lihat `web/src/lib/title-bar.test.ts`):
 * - `useLayoutMode()` — memasang `data-layout`, auto-membuka chat, dan
 *   memfokuskan tab Ticket saat masuk focus mode. Komponen ini selalu
 *   ter-mount, jadi hook tidak boleh dipindah ke komponen conditional.
 * - listener `rnd:chat-open-request` — dipakai drag dokumen/tiket ke chat.
 * - root `<div class="app-titlebar">` (bukan `nav`/`aside`/`footer`, tanpa
 *   `w-12`), karena `web/src/focus-layout.css` menyembunyikan elemen tersebut;
 *   bar ini satu-satunya jalan keluar focus mode.
 * - bar tetap `-webkit-app-region: drag` (satu-satunya drag handle window
 *   desktop) sementara tombolnya `no-drag`.
 */
export function TitleBar({ chatOpen, onToggleChat, projectName, workspace }: Props) {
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
   * lewat toggle yang sama dengan tombol title bar.
   */
  useEffect(() => {
    const handler = () => {
      if (!chatOpenRef.current) toggleChatRef.current();
    };
    window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
    return () => window.removeEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
  }, []);

  const title = titleText(projectName);
  const fullTitle = documentTitle(projectName);
  const pathLabel = compactPath(workspace);

  /**
   * Judul jendela: `document.title` (dipakai webview + `BrowserWindow` yang
   * mengikuti judul dokumen) dan binding desktop `setWindowTitle` bila runtime
   * menyediakannya (`web/src/lib/bindings.ts` → no-op di browser biasa).
   */
  useEffect(() => {
    document.title = fullTitle;
    void syncWindowTitle(fullTitle);
  }, [fullTitle]);

  return (
    <div
      className="app-titlebar"
      role="toolbar"
      aria-orientation="horizontal"
      aria-label={t("toolbar.titlebar.label")}
    >
      <div className="app-titlebar__lead">
        <Sparkles className="app-titlebar__mark size-3.5" aria-hidden="true" />
        <span className="app-titlebar__title" title={fullTitle}>
          {title}
        </span>
        {pathLabel ? (
          <span className="app-titlebar__path" title={workspace ?? undefined}>
            {pathLabel}
          </span>
        ) : null}
      </div>

      <div className="app-titlebar__actions">
        <Button
          size="icon"
          variant="ghost"
          onClick={() => setLayoutMode(focusMode ? "standard" : "focus")}
          className={cn(BAR_BUTTON, focusMode ? BAR_BUTTON_ACTIVE : BAR_BUTTON_IDLE)}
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
          className={cn(BAR_BUTTON, chatOpen ? BAR_BUTTON_ACTIVE : BAR_BUTTON_IDLE)}
          aria-label={t("toolbar.chat")}
          aria-pressed={chatOpen}
          title={chatOpen ? t("toolbar.chat.close") : t("toolbar.chat")}
        >
          <MessageSquare className="size-4" />
        </Button>
      </div>
    </div>
  );
}
