/**
 * NEXT-13 (LOCAL-F7E518) — preset composer chat dari Command Palette.
 *
 * Palette tidak memegang state composer (`ChatSidebar`), jadi permintaan
 * "mulai chat dengan role/skill X" dikirim lewat event — pola yang sama dengan
 * `lib/auto-build-events.ts` dan `lib/tab-menu.ts`.
 */

export const CHAT_PRESET_EVENT = "rnd:chat-preset";

export interface ChatPresetDetail {
  roleId?: string;
  skillName?: string;
  /** Fokuskan composer setelah preset dipasang (default true). */
  focus?: boolean;
}

/** Buang field kosong + trim supaya payload stabil (dipakai juga oleh test). */
export function normalizeChatPreset(detail: ChatPresetDetail): ChatPresetDetail | null {
  const roleId = detail.roleId?.trim() ?? "";
  const skillName = detail.skillName?.trim() ?? "";
  if (!roleId && !skillName) return null;
  return {
    ...(roleId ? { roleId } : {}),
    ...(skillName ? { skillName } : {}),
    focus: detail.focus !== false,
  };
}

export function dispatchChatPreset(detail: ChatPresetDetail): boolean {
  const payload = normalizeChatPreset(detail);
  if (!payload) return false;
  window.dispatchEvent(new CustomEvent<ChatPresetDetail>(CHAT_PRESET_EVENT, { detail: payload }));
  return true;
}

export function subscribeChatPreset(
  handler: (detail: ChatPresetDetail) => void,
): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<ChatPresetDetail>).detail;
    if (!detail) return;
    handler(detail);
  };
  window.addEventListener(CHAT_PRESET_EVENT, listener);
  return () => window.removeEventListener(CHAT_PRESET_EVENT, listener);
}
