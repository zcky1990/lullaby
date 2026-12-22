export const CHAT_SESSION_OPEN_EVENT = "rnd:open-chat-session";

export interface ChatSessionOpenDetail {
  projectId: string;
  sessionId: string;
}

export function requestOpenChatSession(detail: ChatSessionOpenDetail): void {
  window.dispatchEvent(new CustomEvent(CHAT_SESSION_OPEN_EVENT, { detail }));
}
