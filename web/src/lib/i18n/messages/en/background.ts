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

  /** BG-9: popover panel sesi di bawah ikon tray (`/panel/sessions`). */
  "panel.sessions.title": "Running sessions",
  "panel.sessions.count": "{count} active",
  "panel.sessions.loading": "Loading sessions…",
  "panel.sessions.empty": "No active run",
  "panel.sessions.failed": "Could not read the running sessions.",
  "panel.sessions.unauthorized":
    "This panel has no session token. Open the app window to control the runs.",
  "panel.sessions.cancel": "Cancel",
  "panel.sessions.cancelAll": "Cancel all",
  "panel.sessions.quit": "Quit",
  "panel.sessions.close": "Close",

  /** BG-10: daftar workflow + dialog params di panel tray. */
  "panel.workflows.title": "Workflows",
  "panel.workflows.count": "{count} available",
  "panel.workflows.loading": "Loading workflows…",
  "panel.workflows.empty": "No workflow yet",
  "panel.workflows.failed": "Could not read the workflows.",
  "panel.workflows.unauthorized":
    "This panel has no session token. Open the app window to run workflows.",
  "panel.workflows.run": "Run",
  "panel.workflows.runNamed": "Run {name}",
  "panel.workflows.reload": "Reload",
  "panel.workflows.needsParams": "needs params",
  "panel.workflows.started": "{name}: workflow started.",
  "panel.workflows.startFailed": "{name}: could not start the workflow.",

  /** BG-11: dialog params workflow dari menu tray native (`/panel/workflow-params`). */
  "panel.workflowParams.title": "Workflow parameters",
  "panel.workflowParams.missing": "Workflow not found in this project.",
};
