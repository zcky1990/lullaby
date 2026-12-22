import { type CommandHandler, registerCommandHandler } from "@/lib/commands";
import {
  DYNAMIC_COMMANDS,
  MENU_COMMAND_IDS,
  menuCommandId,
} from "@/lib/keybindings";
import { openCommandPalette } from "@/lib/command-palette";
import { openReportsDialog } from "@/lib/reports-dialog";
import { toggleLayoutMode } from "@/lib/layout-mode";
import { toggleProblemsPanel } from "@/lib/problems";
import { triggerFind } from "@/lib/find";
import { zoomIn, zoomOut, zoomReset } from "@/lib/zoom";
import { requestChatOpen } from "@/lib/chat-drag";
import { dispatchChatPreset } from "@/lib/chat-preset-events";
import { requestChatSessionsMenu } from "@/lib/cli-session-events";

/**
 * NEXT-13 (LOCAL-F7E518) — handler default untuk aksi yang tidak butuh state
 * shell. Aksi yang butuh state (`App.tsx`: tab, project, chat) mendaftarkan
 * handler-nya sendiri lewat `registerCommandHandler` di dalam `useEffect`.
 *
 * Dipasang sekali dari `main.tsx` bersamaan dengan `installKeybindings()`.
 */

/**
 * Buka menu activity bar dengan mengklik tombolnya — jalur publik yang sama
 * dengan `activateTicketBoard()` (`lib/layout-mode.ts`), jadi `App.onMenuChange`
 * tetap satu-satunya pemilik state menu.
 */
export function activateMenu(menu: string, doc: Document = document): boolean {
  const button = doc.querySelector<HTMLElement>(
    `nav button[data-menu="${menu}"]`,
  );
  if (!button) return false;
  button.click();
  return true;
}

function stringArg(
  args: Record<string, unknown> | undefined,
  key: string,
): string {
  const value = args?.[key];
  return typeof value === "string" ? value.trim() : "";
}

export function installDefaultCommandHandlers(): () => void {
  const disposers: Array<() => void> = [];
  const on = (id: string, handler: CommandHandler) => {
    disposers.push(registerCommandHandler(id, handler));
  };

  on("palette.open", () => openCommandPalette());
  on("view.toggleFocusMode", () => toggleLayoutMode());
  on("view.toggleProblems", () => toggleProblemsPanel());
  on("view.openReports", () => openReportsDialog());
  on("chat.manageSessions", () => requestChatSessionsMenu({ view: "agent" }));
  on("find.open", () => {
    triggerFind();
  });
  on("zoom.in", () => zoomIn());
  on("zoom.out", () => zoomOut());
  on("zoom.reset", () => zoomReset());

  for (const menu of MENU_COMMAND_IDS) {
    on(menuCommandId(menu), () => {
      activateMenu(menu);
    });
  }

  on(DYNAMIC_COMMANDS.chatStartWithRole, (args) => {
    const roleId = stringArg(args, "roleId");
    if (!roleId) return;
    requestChatOpen();
    dispatchChatPreset({ roleId, focus: true });
  });
  on(DYNAMIC_COMMANDS.chatStartWithSkill, (args) => {
    const skillName = stringArg(args, "skillName");
    if (!skillName) return;
    requestChatOpen();
    dispatchChatPreset({ skillName, focus: true });
  });

  return () => {
    for (const dispose of disposers) dispose();
  };
}
