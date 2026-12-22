import { useEffect, useRef, useState } from "react";
import {
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  PanelLeft,
  Settings,
  X,
} from "lucide-react";
import { ChatSessionsMenu } from "@/components/chat/ChatSessionsMenu";
import { readActiveProjectId } from "@/lib/active-project";
import { syncWindowTitle } from "@/lib/bindings";
import { CHAT_OPEN_REQUEST_EVENT } from "@/lib/chat-drag";
import { publishChromeState, subscribeChromeCommand } from "@/lib/chrome";
import { LAYOUT_SHORTCUT, setLayoutMode } from "@/lib/layout-mode";
import { useI18n } from "@/lib/i18n";
import {
  NO_WINDOW_CAPABILITIES,
  readWindowCapabilities,
  runWindowAction,
  type WindowCapabilities,
} from "@/lib/window-controls";
import { compactPath, documentTitle, titleText } from "@/lib/window-title";
import { useLayoutMode } from "@/hooks/useLayoutMode";
import { useTitlebarDrag } from "@/hooks/useTitlebarDrag";
import { cn } from "@/lib/utils";

interface Props {
  chatOpen: boolean;
  onToggleChat: () => void;
  projectName?: string;
  workspace?: string | null;
  asideCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
}

const CHROME_BUTTON =
  "flex size-6 items-center justify-center rounded-md border border-transparent transition-colors [&_svg]:size-3.5";
const CHROME_ACTIVE = "border-primary/20 bg-primary/10 text-primary";
const CHROME_IDLE =
  "text-muted-foreground hover:bg-accent hover:text-foreground";
const CHROME_WINDOW =
  "text-muted-foreground hover:bg-accent hover:text-foreground";
const CHROME_CLOSE =
  "text-muted-foreground hover:bg-destructive hover:text-destructive-foreground";

/**
 * Dedicated Cursor-style title bar (full-width row above the shell).
 *
 * Also owns host duties that must stay mounted: `useLayoutMode`, chat-open
 * listener, native window title sync, and the chrome command bridge.
 *
 * **Drag + klik ganda** ditangani `useTitlebarDrag()` di seluruh `<header>`,
 * bukan per-elemen. Alasannya (LOCAL-C7E1A4 rev. 3): handler `onDoubleClick`
 * tidak bisa diandalkan di webview Deno begitu `pointerdown` memanggil
 * `preventDefault()` dan window mulai bergeser - lihat
 * `web/src/lib/window-gesture.ts`. Dengan satu handler di header, seluruh
 * permukaan bar (termasuk area kosong di antara tombol kanan) bisa dipakai
 * memindahkan window dan klik ganda untuk maximize/restore.
 *
 * Tombol **Kelola sesi chat** (`ChatSessionsMenu`) duduk di antara tombol Chat
 * dan Settings: menu (bukan dialog) untuk sesi chat (cari/hapus, termasuk hapus
 * banyak) dan sesi agent Cursor/Antigravity. `projectId` dibaca dari
 * `readActiveProjectId()` (localStorage) supaya `App.tsx` tidak perlu prop baru
 * — nilainya diambil ulang setiap render, dan bar ini ikut ter-render ulang saat
 * `projectName` berganti.
 */
export function TitleBar({
  chatOpen,
  onToggleChat,
  projectName,
  workspace,
  asideCollapsed,
  onToggleSidebar,
  onOpenSettings,
}: Props) {
  const { t } = useI18n();
  const layout = useLayoutMode();
  const focusMode = layout === "focus";
  const [caps, setCaps] = useState<WindowCapabilities>(NO_WINDOW_CAPABILITIES);
  /** Drag window + klik ganda maximize untuk seluruh area bar. */
  const { onPointerDown } = useTitlebarDrag();
  /** Project aktif untuk menu sesi chat (dibaca ulang tiap render). */
  const activeProjectId = readActiveProjectId();

  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const toggleChatRef = useRef(onToggleChat);
  toggleChatRef.current = onToggleChat;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const toggleSidebarRef = useRef(onToggleSidebar);
  toggleSidebarRef.current = onToggleSidebar;
  const openSettingsRef = useRef(onOpenSettings);
  openSettingsRef.current = onOpenSettings;

  useEffect(() => {
    let alive = true;
    void readWindowCapabilities().then((next) => {
      if (alive) setCaps(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.titlebar = caps.titlebar;
    if (caps.frameless) root.dataset.frameless = "1";
    else delete root.dataset.frameless;
    return () => {
      delete root.dataset.titlebar;
      delete root.dataset.frameless;
    };
  }, [caps.frameless, caps.titlebar]);

  useEffect(() => {
    publishChromeState({
      chatOpen,
      focusMode,
      asideCollapsed,
      projectName: projectName?.trim() ? projectName.trim() : null,
      workspacePath: workspace?.trim() ? workspace.trim() : null,
      title: titleText(projectName),
    });
  }, [asideCollapsed, chatOpen, focusMode, projectName, workspace]);

  useEffect(() => {
    const handler = () => {
      if (!chatOpenRef.current) toggleChatRef.current();
    };
    window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
    return () => window.removeEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
  }, []);

  useEffect(() => {
    return subscribeChromeCommand((command) => {
      if (command.type === "toggle-chat") toggleChatRef.current();
      else if (command.type === "toggle-layout") {
        setLayoutMode(focusModeRef.current ? "standard" : "focus");
      } else if (command.type === "toggle-sidebar") {
        toggleSidebarRef.current();
      } else if (command.type === "open-settings") {
        openSettingsRef.current();
      }
    });
  }, []);

  const fullTitle = documentTitle(projectName);
  useEffect(() => {
    document.title = fullTitle;
    void syncWindowTitle(fullTitle);
  }, [fullTitle]);

  const label = titleText(projectName);
  const pathLabel = compactPath(workspace);
  const hasWindowControls = caps.minimize || caps.close;
  const sidebarOpen = !asideCollapsed;

  return (
    <header
      data-app-titlebar
      data-titlebar-style={caps.titlebar}
      role="toolbar"
      aria-orientation="horizontal"
      aria-label={t("toolbar.titlebar.label")}
      onPointerDown={onPointerDown}
      className="app-titlebar"
    >
      <div className="app-titlebar__left">
        <button
          type="button"
          onClick={onToggleSidebar}
          className={cn(
            CHROME_BUTTON,
            sidebarOpen ? CHROME_ACTIVE : CHROME_IDLE,
          )}
          aria-label={sidebarOpen
            ? t("toolbar.sidebar.hide")
            : t("toolbar.sidebar.show")}
          aria-pressed={sidebarOpen}
          title={sidebarOpen
            ? t("toolbar.sidebar.hide")
            : t("toolbar.sidebar.show")}
        >
          <PanelLeft />
        </button>
        <div
          data-titlebar-drag
          aria-hidden="true"
          className="app-titlebar__drag"
        />
      </div>

      <div data-titlebar-drag className="app-titlebar__center">
        <span
          data-chrome-title
          className="app-titlebar__title"
          title={pathLabel ? `${label} — ${pathLabel}` : label}
        >
          {label}
        </span>
      </div>

      <div className="app-titlebar__right">
        <button
          type="button"
          onClick={() => setLayoutMode(focusMode ? "standard" : "focus")}
          className={cn(CHROME_BUTTON, focusMode ? CHROME_ACTIVE : CHROME_IDLE)}
          aria-label={focusMode
            ? t("toolbar.focus.off")
            : t("toolbar.focus.on")}
          aria-pressed={focusMode}
          title={`${
            focusMode
              ? t("toolbar.focus.deactivate")
              : t("toolbar.focus.activate")
          } - ${LAYOUT_SHORTCUT}`}
        >
          {focusMode ? <Minimize2 /> : <Maximize2 />}
        </button>

        <button
          type="button"
          onClick={onToggleChat}
          className={cn(CHROME_BUTTON, chatOpen ? CHROME_ACTIVE : CHROME_IDLE)}
          aria-label={t("toolbar.chat")}
          aria-pressed={chatOpen}
          title={chatOpen ? t("toolbar.chat.close") : t("toolbar.chat")}
        >
          <MessageSquare />
        </button>

        <ChatSessionsMenu projectId={activeProjectId} variant="titlebar" />

        <button
          type="button"
          onClick={onOpenSettings}
          className={cn(CHROME_BUTTON, CHROME_IDLE)}
          aria-label={t("toolbar.settings")}
          title={t("toolbar.settings")}
        >
          <Settings />
        </button>

        {hasWindowControls
          ? <span aria-hidden="true" className="app-titlebar__sep" />
          : null}

        {caps.minimize
          ? (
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
          )
          : null}

        {caps.close
          ? (
            <button
              type="button"
              data-window-control="close"
              onClick={() => {
                // Deno workaround: never win.close() — hit /quit → Deno.exit(0).
                void fetch("/quit", { method: "POST" }).catch(() => {
                  void runWindowAction("close");
                });
              }}
              className={cn(CHROME_BUTTON, CHROME_CLOSE)}
              aria-label={t("toolbar.window.close")}
              title={t("toolbar.window.close")}
            >
              <X />
            </button>
          )
          : null}
      </div>
    </header>
  );
}
