import type { MessageDict } from "../../types";

/** Global Settings → Tools: mode "tutup aplikasi saat run chat masih berjalan" (BG-2/BG-4). */
export const background: MessageDict = {
  "settings.tools.backgroundTitle": "When the app is closed",
  "settings.tools.backgroundDescription":
    "Only matters while a chat run is still working: with no active run the window always quits the process.",
  "settings.tools.backgroundModeAria": "Mode when the app is closed",
  "settings.tools.backgroundMode.off": "Quit the app",
  "settings.tools.backgroundMode.park": "Minimize the window",
  "settings.tools.backgroundMode.background": "Hide to tray (background)",
  "settings.tools.backgroundModeHint.off":
    "Closing the window ends the process and kills the running chat.",
  "settings.tools.backgroundModeHint.park":
    "Default: the window is minimized (hidden when minimize is unavailable) and the run keeps going; bring the window back to reattach.",
  "settings.tools.backgroundModeHint.background":
    "The window is hidden to the tray (Show window / Running sessions / Cancel all runs / Quit). While the window is hidden, file writes are always reviewed at the end and the run result is sent to the channels in Global Settings → Notifications. Without a tray it falls back to minimizing.",
};
