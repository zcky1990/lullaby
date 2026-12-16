import { describe, expect, it } from "vitest";
import type { TicketGraphResponse } from "@/lib/api";
import {
  buildTicketFlow,
  dependencyRanks,
  GRAPH_COLUMN_GAP,
  graphSummary,
  hierarchyDepths,
  suggestedOrder,
} from "@/lib/ticket-graph";

function graph(partial: Partial<TicketGraphResponse> = {}): TicketGraphResponse {
  const nodes = partial.nodes ?? [
    {
      id: "a",
      key: "LOCAL-AAAAAA",
      title: "Epic",
      status: "To Do",
      type: "Story",
      priority: "High",
      parentId: null,
      dependsOn: [],
      blocking: true,
      critical: true,
    },
    {
      id: "b",
      key: "LOCAL-BBBBBB",
      title: "Story",
      status: "To Do",
      type: "Task",
      priority: null,
      parentId: "a",
      dependsOn: ["a"],
      blocking: false,
      critical: true,
    },
  ];
  return {
    nodes,
    edges: partial.edges ?? [{ from: "a", to: "b", critical: true }],
    order: partial.order ?? nodes.map((node) => node.id),
    criticalPath: partial.criticalPath ?? ["a", "b"],
    cycle: partial.cycle ?? null,
  };
}

describe("ticket-graph: rank dependensi", () => {
  it("blocker selalu di kolom kiri (rank lebih kecil)", () => {
    const ranks = dependencyRanks({
      nodes: [
        { id: "deploy", key: "D", title: "", dependsOn: ["test"] },
        { id: "test", key: "T", title: "", dependsOn: ["impl"] },
        { id: "impl", key: "I", title: "", dependsOn: [] },
        { id: "docs", key: "O", title: "", dependsOn: [] },
      ],
      edges: [
        { from: "impl", to: "test", critical: false },
        { from: "test", to: "deploy", critical: false },
      ],
      order: ["impl", "docs", "test", "deploy"],
    } as unknown as TicketGraphResponse);
    expect(ranks.impl).toBe(0);
    expect(ranks.docs).toBe(0);
    expect(ranks.test).toBe(1);
    expect(ranks.deploy).toBe(2);
  });

  it("graf dengan siklus tidak membuat loop tak berujung", () => {
    const ranks = dependencyRanks({
      nodes: [
        { id: "a", key: "A", title: "", dependsOn: ["b"] },
        { id: "b", key: "B", title: "", dependsOn: ["a"] },
      ],
      edges: [
        { from: "a", to: "b", critical: false },
        { from: "b", to: "a", critical: false },
      ],
      order: [],
    } as unknown as TicketGraphResponse);
    expect(Number.isFinite(ranks.a)).toBe(true);
    expect(Number.isFinite(ranks.b)).toBe(true);
  });
});

describe("ticket-graph: elemen React Flow", () => {
  it("node dipetakan ke kolom sesuai rank + membawa tanda blocker/kritis", () => {
    const elements = buildTicketFlow(graph());
    expect(elements.nodes).toHaveLength(2);
    const epic = elements.nodes.find((node) => node.id === "a")!;
    const story = elements.nodes.find((node) => node.id === "b")!;
    expect(epic.position.x).toBe(0);
    expect(story.position.x).toBe(GRAPH_COLUMN_GAP);
    expect(epic.data.blocking).toBe(true);
    expect(epic.data.critical).toBe(true);
    expect(story.data.depth).toBe(2);
    expect(epic.type).toBe("ticket");
    expect(elements.width).toBeGreaterThan(GRAPH_COLUMN_GAP);
  });

  it("edge dependsOn memakai kelas kritis hanya untuk jalur kritis", () => {
    const critical = buildTicketFlow(graph());
    expect(critical.edges[0].className).toBe("ticket-edge-critical");
    const normal = buildTicketFlow(
      graph({ edges: [{ from: "a", to: "b", critical: false }] }),
    );
    expect(normal.edges[0].className).toBe("ticket-edge");
    expect(normal.edges[0].source).toBe("a");
    expect(normal.edges[0].target).toBe("b");
  });

  it("ringkasan menghitung jalur kritis, blocker, dan siklus", () => {
    const summary = graphSummary(graph());
    expect(summary.total).toBe(2);
    expect(summary.links).toBe(1);
    expect(summary.critical).toBe(2);
    expect(summary.blocking).toBe(1);
    expect(summary.hasCycle).toBe(false);
    expect(graphSummary(graph({ cycle: ["a", "b", "a"] })).hasCycle).toBe(true);
  });

  it("kedalaman hierarki & urutan pengerjaan dipetakan ke key", () => {
    expect(hierarchyDepths(graph().nodes).b).toBe(2);
    expect(suggestedOrder(graph())).toEqual(["LOCAL-AAAAAA", "LOCAL-BBBBBB"]);
  });
});
