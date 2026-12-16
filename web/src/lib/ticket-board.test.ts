import { describe, expect, it } from "vitest";
import {
  assigneeInitials,
  columnTone,
  externalProviderLabel,
  localBadge,
  priorityStyle,
  providerLabel,
  sortColumnTickets,
} from "@/lib/ticket-board";
import type { TicketSummary } from "@/lib/api";

function ticket(partial: Partial<TicketSummary> & { key: string }): TicketSummary {
  return {
    key: partial.key,
    summary: partial.summary ?? "Ticket",
    status: partial.status,
    assignee: partial.assignee,
    priority: partial.priority,
    url: partial.url ?? "",
    source: partial.source,
    localId: partial.localId,
    syncStatus: partial.syncStatus,
    syncProvider: partial.syncProvider,
  };
}

describe("ticket-board: warna kolom", () => {
  it("memakai aksen kanonik untuk kolom standar", () => {
    expect(columnTone("In Progress").dot).toContain("amber");
    expect(columnTone("Done").dot).toContain("emerald");
    expect(columnTone("Backlog").bar).toContain("slate");
  });

  it("status custom memakai tone netral", () => {
    const tone = columnTone("Waiting for vendor");
    expect(tone.dot).toBe("bg-muted-foreground/40");
    expect(tone.header).toBe("");
  });
});

describe("ticket-board: prioritas", () => {
  it("memetakan prioritas ke rank dan aksen", () => {
    expect(priorityStyle("Urgent").rank).toBe(0);
    expect(priorityStyle("Highest").rank).toBe(0);
    expect(priorityStyle("High").rank).toBe(1);
    expect(priorityStyle("Medium").rank).toBe(2);
    expect(priorityStyle("Low").rank).toBe(3);
    expect(priorityStyle("Blocker").accent).toBe("bg-destructive");
    expect(priorityStyle("High").accent).toBe("bg-orange-500");
  });

  it("prioritas kosong/tidak dikenal tidak punya aksen", () => {
    for (const value of [undefined, null, "", "   ", "whenever"]) {
      const style = priorityStyle(value);
      expect(style.rank).toBe(4);
      expect(style.accent).toBeNull();
      expect(style.badge).toBe("");
    }
  });

  it("urutan kartu: prioritas paling mendesak dulu, lalu key", () => {
    const sorted = sortColumnTickets([
      ticket({ key: "LOCAL-3", priority: "Low" }),
      ticket({ key: "LOCAL-2", priority: undefined }),
      ticket({ key: "LOCAL-1", priority: "Urgent" }),
      ticket({ key: "LOCAL-4", priority: "High" }),
      ticket({ key: "LOCAL-5", priority: "Low" }),
    ]);
    expect(sorted.map((item) => item.key)).toEqual([
      "LOCAL-1",
      "LOCAL-4",
      "LOCAL-3",
      "LOCAL-5",
      "LOCAL-2",
    ]);
  });

  it("tidak mengubah array masukan", () => {
    const input = [ticket({ key: "B", priority: "Low" }), ticket({ key: "A", priority: "High" })];
    const copy = [...input];
    sortColumnTickets(input);
    expect(input).toEqual(copy);
  });
});

describe("ticket-board: metadata kartu", () => {
  it("badge lokal hanya untuk tiket lokal yang belum synced", () => {
    expect(localBadge({ source: "local", syncStatus: "local" })).toBe("local");
    expect(localBadge({ source: "local", syncStatus: undefined })).toBe("local");
    expect(localBadge({ source: "local", syncStatus: "error" })).toBe("error");
    expect(localBadge({ source: "local", syncStatus: "synced" })).toBeNull();
    expect(localBadge({ source: "jira" })).toBeNull();
  });

  it("label provider remote mengikuti source/syncProvider", () => {
    expect(externalProviderLabel({ source: "jira", syncProvider: "jira" })).toBe("Jira");
    expect(externalProviderLabel({ source: "clickup" })).toBe("ClickUp");
    expect(externalProviderLabel({ source: "local", syncProvider: "clickup" })).toBe("ClickUp");
    expect(externalProviderLabel({ source: "local" })).toBe("Jira");
    expect(externalProviderLabel({ source: "linear" })).toBe("Linear");
    expect(externalProviderLabel({ source: "local", syncProvider: "linear" }))
      .toBe("Linear");
  });

  it("label provider dari kind integrasi", () => {
    expect(providerLabel("jira")).toBe("Jira");
    expect(providerLabel("clickup")).toBe("ClickUp");
    expect(providerLabel("linear")).toBe("Linear");
  });

  it("inisial assignee", () => {
    expect(assigneeInitials("Ada Lovelace")).toBe("AL");
    expect(assigneeInitials("dika.pratama")).toBe("DP");
    expect(assigneeInitials("solo")).toBe("S");
    expect(assigneeInitials("  grace  hopper ")).toBe("GH");
    expect(assigneeInitials(undefined)).toBe("?");
    expect(assigneeInitials("   ")).toBe("?");
  });
});
