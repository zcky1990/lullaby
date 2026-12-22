import type { MessageDict } from "../../types";

export const cliSessions: MessageDict = {
  "cliSessions.title": "Agent sessions",
  "cliSessions.scope.label": "Scope",
  "cliSessions.scope.workspace": "Workspace",
  "cliSessions.scope.project": "Project",
  "cliSessions.scope.all": "All",
  "cliSessions.search": "Search sessions",
  "cliSessions.searchPlaceholder": "Title, preview, or path…",
  "cliSessions.refresh": "Refresh",
  "cliSessions.filters": "Scope and refresh",
  "cliSessions.groupsAria": "Agent sessions by workspace",
  "cliSessions.loading": "Loading sessions…",
  "cliSessions.empty": "No Cursor or Antigravity sessions in this scope.",
  "cliSessions.needProject":
    "Select a project first, or switch the scope to All.",
  "cliSessions.unknownWorkspace": "Unknown workspace",
  "cliSessions.agent.cursor": "Cursor",
  "cliSessions.agent.antigravity": "Antigravity",
  "cliSessions.pickTitle": "Select a session",
  "cliSessions.pickHint":
    "Pick a Cursor or Antigravity session in Manage chat sessions to continue it in Lullaby chat.",
  "cliSessions.resume": "Continue in chat",
  "cliSessions.resuming": "Opening…",
  "cliSessions.resumeNoCli":
    "The transcript is open in chat. Add a Cursor CLI or Antigravity CLI provider so the next turn resumes the native session.",
  "cliSessions.role.user": "You",
  "cliSessions.role.assistant": "Agent",
};
