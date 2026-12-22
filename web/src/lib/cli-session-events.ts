import { requestChatOpen } from "@/lib/chat-drag";

export const CHAT_SESSION_OPEN_EVENT = "rnd:open-chat-session";
export const CHAT_SESSIONS_MENU_EVENT = "rnd:chat-sessions-menu";
export const CHAT_SIDEBAR_TAB_EVENT = "rnd:chat-sidebar-tab";

export type ChatSessionsMenuView = "chat" | "agent";
export type ChatSidebarTab = "chat" | "session";

export interface ChatSessionsMenuDetail {
  view?: ChatSessionsMenuView;
}

export interface ChatSidebarTabDetail {
  tab: ChatSidebarTab;
}

export function requestChatSessionsMenu(
  detail: ChatSessionsMenuDetail = {},
): void {
  requestChatOpen();
  requestChatSidebarTab({ tab: "session" });
  window.dispatchEvent(new CustomEvent(CHAT_SESSIONS_MENU_EVENT, { detail }));
}

export function requestChatSidebarTab(detail: ChatSidebarTabDetail): void {
  window.dispatchEvent(new CustomEvent(CHAT_SIDEBAR_TAB_EVENT, { detail }));
}

export interface ChatSessionOpenDetail {
  projectId: string;
  sessionId: string;
}

export function requestOpenChatSession(detail: ChatSessionOpenDetail): void {
  window.dispatchEvent(new CustomEvent(CHAT_SESSION_OPEN_EVENT, { detail }));
}
