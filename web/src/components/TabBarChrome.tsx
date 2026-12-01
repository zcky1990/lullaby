import { useEffect, useState } from "react";
import { Maximize2, MessageSquare, Minimize2, Minus, X } from "lucide-react";
import { useChromeState } from "@/hooks/useChromeState";
import { requestChromeCommand } from "@/lib/chrome";
import { useI18n } from "@/lib/i18n";
import { LAYOUT_SHORTCUT } from "@/lib/layout-mode";
import { compactPath } from "@/lib/window-title";
import {
  NO_WINDOW_CAPABILITIES,
  readWindowCapabilities,
  runWindowAction,
  type WindowCapabilities,
} from "@/lib/window-controls";
import { cn } from "@/lib/utils";

/**
 * Tombol chrome di ujung kanan **tab bar** (LOCAL-C7E1A4 rev. 2).
 *
 * Isi: nama project, toggle Chat, toggle Focus (deep work), lalu kontrol jendela
 * (minimize + close) yang hanya muncul pada window `frameless`.
 *
 * Kenapa di sini, bukan di bar terpisah?
 * Title bar 36 px sebelumnya memakan satu baris penuh. Dengan `frameless: true`
 * title bar OS juga hilang, jadi strip tab adalah tempat paling wajar: sudah
 * setinggi 35 px, selalu terlihat (termasuk focus mode), dan sejajar dengan
 * tombol window pada aplikasi desktop lain.
 *
 * Tinggi tombol 24 px (ikon 14 px) supaya strip tetap ramping - permintaan
 * eksplisit: ikon lebih kecil daripada tombol 28 px di iterasi sebelumnya.
 *
 * Komponen ini **tidak** memegang state shell: perintah dikirim lewat
 * `requestChromeCommand` (ditangani `TitleBar` yang ter-mount di shell), dan
 * state dibaca dari bus (`useChromeState`).
 */
const CHROME_BUTTON =
  "flex size-6 items-center justify-center rounded-md border border-transparent transition-colors [&_svg]:size-3.5";
const CHROME_ACTIVE = "border-primary/20 bg-primary/10 text-primary";
const CHROME_IDLE = "text-muted-foreground hover:bg-accent hover:text-foreground";
const CHROME_WINDOW = "text-muted-foreground hover:bg-accent hover:text-foreground";
/** Tombol close merah saat hover, mengikuti konvensi title bar OS. */
const CHROME_CLOSE = "text-muted-foreground hover:bg-destructive hover:text-destructive-foreground";

export function TabBarChrome() {
  const { t } = useI18n();
  const state = useChromeState();
  const [caps, setCaps] = useState<WindowCapabilities>(NO_WINDOW_CAPABILITIES);

  useEffect(() => {
    let alive = true;
    void readWindowCapabilities().then((next) => {
      if (alive) setCaps(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  /**
   * Tandai mode frameless untuk CSS: `index.css` memasang inset traffic light
   * macOS pada activity bar, dan inset itu hanya benar untuk window ber-frame
   * (`web/src/chrome.css` -> `[data-frameless="1"]`).
   */
  useEffect(() => {
    const root = document.documentElement;
    if (!caps.frameless) {
      delete root.dataset.frameless;
      return;
    }
    root.dataset.frameless = "1";
    return () => {
      delete root.dataset.frameless;
    };
  }, [caps.frameless]);

  const pathLabel = compactPath(state.workspacePath);
  const hasWindowControls = caps.minimize || caps.close;

  return (
    <div
      data-tabbar-chrome
      role="toolbar"
      aria-orientation="horizontal"
      aria-label={t("toolbar.titlebar.label")}
      className="tabbar-chrome"
    >
      <span
        data-chrome-title
        className="tabbar-chrome__title hidden lg:inline"
        title={pathLabel ? `${state.title} - ${pathLabel}` : state.title}
      >
        {state.title}
      </span>

      <button
        type="button"
        onClick={() => requestChromeCommand({ type: "toggle-chat" })}
        className={cn(CHROME_BUTTON, state.chatOpen ? CHROME_ACTIVE : CHROME_IDLE)}
        aria-label={t("toolbar.chat")}
        aria-pressed={state.chatOpen}
        title={state.chatOpen ? t("toolbar.chat.close") : t("toolbar.chat")}
      >
        <MessageSquare />
      </button>

      <button
        type="button"
        onClick={() => requestChromeCommand({ type: "toggle-layout" })}
        className={cn(CHROME_BUTTON, state.focusMode ? CHROME_ACTIVE : CHROME_IDLE)}
        aria-label={state.focusMode ? t("toolbar.focus.off") : t("toolbar.focus.on")}
        aria-pressed={state.focusMode}
        title={`${
          state.focusMode ? t("toolbar.focus.deactivate") : t("toolbar.focus.activate")
        } - ${LAYOUT_SHORTCUT}`}
      >
        {state.focusMode ? <Minimize2 /> : <Maximize2 />}
      </button>

      {hasWindowControls ? <span aria-hidden="true" className="tabbar-chrome__sep" /> : null}

      {caps.minimize ? (
        <button
          type="button"
          data-window-control="minimize"
          onClick={() => void runWindowAction("minimize")}
          className={cn(CHROME_BUTTON, CHROME_WINDOW)}
          aria-label={t("toolbar.window.minimize")}
          title={t("toolbar.window.minimize")}
        >
          <Minus />
        </button>
      ) : null}

      {caps.close ? (
        <button
          type="button"
          data-window-control="close"
          onClick={() => void runWindowAction("close")}
          className={cn(CHROME_BUTTON, CHROME_CLOSE)}
          aria-label={t("toolbar.window.close")}
          title={t("toolbar.window.close")}
        >
          <X />
        </button>
      ) : null}
    </div>
  );
}
