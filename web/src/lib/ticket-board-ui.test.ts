import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard UI board tiket.
 *
 * Board dirapikan supaya bisa dibaca sekilas:
 * - header kolom punya aksen status + jumlah kartu (`columnTone`),
 * - kartu punya aksen prioritas, inisial assignee, dan link provider
 *   (`priorityStyle`, `assigneeInitials`, `externalProviderLabel`),
 * - kartu diurutkan prioritas → key (`sortColumnTickets`).
 *
 * Semua keputusan presentasional hidup di `web/src/lib/ticket-board.ts`
 * (dites di `ticket-board.test.ts`), jadi komponen ini tidak menyimpan map
 * warna/prioritas sendiri.
 */
const board = readFileSync(
  new URL("../components/TicketKanbanBoard.tsx", import.meta.url),
  "utf8",
);

describe("tampilan board tiket", () => {
  it("memakai helper presentasional dari lib (bukan map lokal)", () => {
    expect(board).toContain('from "@/lib/ticket-board"');
    expect(board).toContain("columnTone(status)");
    expect(board).toContain("sortColumnTickets(items)");
    expect(board).toContain("priorityStyle(ticket.priority)");
    expect(board).toContain("assigneeInitials(ticket.assignee)");
    expect(board).toContain("externalProviderLabel(ticket)");
    expect(board).toContain("localBadge(ticket)");
    // Map warna lama di komponen sudah dipindah.
    expect(board).not.toContain("function priorityTone(");
  });

  it("header kolom punya jumlah kartu dan label aksesibel", () => {
    expect(board).toContain('aria-label={t("tickets.kanban.boardAria")}');
    expect(board).toContain('t("tickets.kanban.openIn"');
    expect(board).toContain("tabular-nums");
  });

  it("board tetap satu-satunya pemakai kanban ReUI", () => {
    expect(board).toContain('from "@/components/reui/kanban"');
    expect(board).toContain("export function TicketKanbanBoard(");
    expect(board).toContain("export type TicketColumns");
  });
});
