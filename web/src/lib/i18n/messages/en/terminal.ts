import type { MessageDict } from "../../types";

/** Panel + sesi terminal. */
export const terminal: MessageDict = {
  // TerminalPanel
  "terminal.panel.title": "Terminal",
  "terminal.panel.appTitle": "App terminal (no project)",
  "terminal.panel.resize": "Resize terminal",
  "terminal.panel.closeTab": "Close {title}",
  "terminal.panel.sessionTitle": "{title} · session {id}",
  "terminal.panel.shellLabel": "Shell for new terminal",
  "terminal.panel.newSession": "New terminal",
  "terminal.panel.newSessionTitle": "New terminal ({shell})",
  "terminal.panel.newWithShell": "New {shell}",
  "terminal.panel.clear": "Clear",
  "terminal.panel.clearSession": "Clear terminal",
  "terminal.panel.killSession": "Kill terminal",
  "terminal.panel.hide": "Hide panel",
  "terminal.panel.hideSession": "Hide terminal",
  "terminal.panel.noProject": "No project yet",
  "terminal.panel.noProjectHint":
    "Select a project in Workspace, or turn on the app terminal in Global Settings → Terminal.",
  "terminal.panel.empty": "No terminals",
  "terminal.panel.emptyHint": "Click + to create a new session.",
  "terminal.panel.connecting": "Connecting…",
  "terminal.panel.reconnecting": "Reconnecting…",
  "terminal.panel.error": "Terminal error",

  // Terminal session status labels
  "terminal.status.ready": "Ready",
  "terminal.status.connecting": "Connecting",
  "terminal.status.reconnecting": "Reconnecting",
  "terminal.status.error": "Error",
  "terminal.status.closed": "Exited",

  // TerminalSession
  "terminal.session.findPlaceholder": "Find",
  "terminal.session.previous": "Previous",
  "terminal.session.previousMatch": "Previous match",
  "terminal.session.next": "Next",
  "terminal.session.nextMatch": "Next match",
  "terminal.session.close": "Close",
  "terminal.session.closeFind": "Close find",

  // Global Settings → Terminal (terminal milik aplikasi)
  "settings.terminal.appTerminal": "App terminal",
  "settings.terminal.appTerminalDescription":
    "Shell session owned by the app (no project), opened in your home directory. Off by default.",

  // Per-chat-session terminal isolate activity (LOCAL-67BE3F)
  "terminal.isolate.open": "AI terminal isolate activity",
  "terminal.isolate.title": "AI terminal isolate",
  "terminal.isolate.readOnly": "Read-only",
  "terminal.isolate.subtitle":
    "This isolate belongs to this chat session — separate from your own terminal.",
  "terminal.isolate.close": "Close isolate activity",
  "terminal.isolate.footer":
    "Every command here was requested by the AI in this session's isolate. This panel is read-only: you cannot type into the isolate.",
  "terminal.isolate.loading": "Loading isolate activity…",
  "terminal.isolate.loadFailed": "Failed to load isolate activity: {error}",
  "terminal.isolate.isolateMeta": "Isolate {id} · {shell} · {workspace}",
  "terminal.isolate.commandCount": "{count} commands",
  "terminal.isolate.activeCommands": "{count} running",
  "terminal.isolate.terminated": "Stopped: {reason}",
  "terminal.isolate.actorAi": "AI",
  "terminal.isolate.output": "Output",
  "terminal.isolate.noOutput": "(no output)",
  "terminal.isolate.runningNoOutput": "Waiting for output…",
  "terminal.isolate.truncated": "Output was truncated by isolate retention.",
  "terminal.isolate.exitCode": "exit {code}",
  "terminal.isolate.emptyNoSessionTitle": "No chat session yet",
  "terminal.isolate.emptyNoSessionHint":
    "Send a message first. A terminal isolate is created per chat session when the AI needs to run a command.",
  "terminal.isolate.emptyNoIsolateTitle": "No isolate yet",
  "terminal.isolate.emptyNoIsolateHint":
    "This session's terminal isolate is created the first time the AI runs a command.",
  "terminal.isolate.emptyNoCommandsTitle": "No commands yet",
  "terminal.isolate.emptyNoCommandsHint":
    "The isolate is ready, but the AI has not run any command in this session.",
  "terminal.isolate.status.ready": "Ready",
  "terminal.isolate.status.terminated": "Stopped",
  "terminal.isolate.commandStatus.running": "Running",
  "terminal.isolate.commandStatus.done": "Done",
  "terminal.isolate.commandStatus.failed": "Failed",
  "terminal.isolate.commandStatus.timeout": "Timeout",
  "terminal.isolate.commandStatus.canceled": "Canceled",
  "terminal.isolate.commandStatus.error": "Error",
  "terminal.isolate.commandStatus.rejected": "Rejected",
};
