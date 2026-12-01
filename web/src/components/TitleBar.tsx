import { useEffect, useRef } from "react";
import { syncWindowTitle } from "@/lib/bindings";
import { CHAT_OPEN_REQUEST_EVENT } from "@/lib/chat-drag";
import { publishChromeState, subscribeChromeCommand } from "@/lib/chrome";
import { setLayoutMode } from "@/lib/layout-mode";
import { documentTitle, titleText } from "@/lib/window-title";
import { useLayoutMode } from "@/hooks/useLayoutMode";

interface Props {
  chatOpen: boolean;
  onToggleChat: () => void;
  projectName?: string;
  workspace?: string | null;
}

/**
 * **Host chrome** tanpa DOM (LOCAL-C7E1A4 rev. 2).
 *
 * Riwayat: top bar 52 px (LOCAL-53944F) -> rail vertikal kanan 36 px
 * (LOCAL-8A470B) -> title bar 36 px (LOCAL-C7E1A4) -> sekarang **tab bar sebagai
 * title bar kustom**: tombolnya dirender `TabBarChrome` di ujung strip tab,
 * sehingga tidak ada baris tambahan di layar.
 *
 * Komponen ini tetap ada - dan tetap dirender shell sebagai `<RightRail ... />` -
 * karena ia satu-satunya pemilik hal-hal yang harus hidup terus:
 *
 * 1. `useLayoutMode()` - memasang `data-layout`, auto-membuka chat, dan
 *    memfokuskan tab Ticket saat masuk focus mode. Hook ini **wajib** ter-mount
 *    di komponen yang selalu ada; jangan dipindah ke panel conditional.
 * 2. listener `rnd:chat-open-request` - dipakai drag dokumen/tiket ke chat dan
 *    tombol "Kerjakan tiket".
 * 3. `document.title` + binding `setWindowTitle` - judul window native mengikuti
 *    nama project yang dipilih (perilaku yang diminta sejak LOCAL-C7E1A4).
 * 4. jembatan perintah: tombol di strip tab mengirim `ChromeCommand` lewat bus
 *    `web/src/lib/chrome.ts`; komponen ini yang mengeksekusinya karena ia yang
 *    memegang `onToggleChat` dan state layout.
 *
 * Konsekuensi: `App.tsx` **tidak perlu diubah** lagi. Hapus/tambah baris render
 * `<RightRail />` tidak memindahkan tombol, hanya memindahkan host-nya.
 */
export function TitleBar({ chatOpen, onToggleChat, projectName, workspace }: Props) {
  const layout = useLayoutMode();
  const focusMode = layout === "focus";

  /** Ref supaya listener (dipasang sekali) selalu memakai nilai terbaru. */
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const toggleChatRef = useRef(onToggleChat);
  toggleChatRef.current = onToggleChat;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;

  /**
   * Publikasikan state ke tombol chrome di strip tab. Nama project ikut
   * dipublikasikan karena tombol itu berada di subtree lain (`TabWorkspace`)
   * yang tidak menerima props shell.
   */
  useEffect(() => {
    publishChromeState({
      chatOpen,
      focusMode,
      projectName: projectName?.trim() ? projectName.trim() : null,
      workspacePath: workspace?.trim() ? workspace.trim() : null,
      title: titleText(projectName),
    });
  }, [chatOpen, focusMode, projectName, workspace]);

  /**
   * Panel chat bisa diminta terbuka dari komponen mana pun (drag dokumen/tiket).
   * Visibility tetap milik `App`, jadi request diteruskan lewat toggle yang sama
   * dengan tombol chrome.
   */
  useEffect(() => {
    const handler = () => {
      if (!chatOpenRef.current) toggleChatRef.current();
    };
    window.addEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
    return () => window.removeEventListener(CHAT_OPEN_REQUEST_EVENT, handler);
  }, []);

  /** Perintah dari `TabBarChrome` (toggle chat / toggle deep work). */
  useEffect(() => {
    return subscribeChromeCommand((command) => {
      if (command.type === "toggle-chat") toggleChatRef.current();
      else if (command.type === "toggle-layout") {
        setLayoutMode(focusModeRef.current ? "standard" : "focus");
      }
    });
  }, []);

  /**
   * Judul window: `document.title` (dipakai webview + `BrowserWindow` yang
   * mengikuti judul dokumen) dan binding `setWindowTitle` bila runtime
   * menyediakannya.
   */
  const fullTitle = documentTitle(projectName);
  useEffect(() => {
    document.title = fullTitle;
    void syncWindowTitle(fullTitle);
  }, [fullTitle]);

  return null;
}
