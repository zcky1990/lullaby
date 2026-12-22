export const CHAT_SESSION_OPEN_EVENT = "rnd:open-chat-session";
export const CHAT_SESSIONS_MENU_EVENT = "rnd:chat-sessions-menu";

export type ChatSessionsMenuView = "chat" | "agent";

export interface ChatSessionsMenuDetail {
  view?: ChatSessionsMenuView;
}

export function requestChatSessionsMenu(
  detail: ChatSessionsMenuDetail = {},
): void {
  window.dispatchEvent(new CustomEvent(CHAT_SESSIONS_MENU_EVENT, { detail }));
}

export interface ChatSessionOpenDetail {
  projectId: string;
  sessionId: string;
}

export function requestOpenChatSession(detail: ChatSessionOpenDetail): void {
  window.dispatchEvent(new CustomEvent(CHAT_SESSION_OPEN_EVENT, { detail }));
}
