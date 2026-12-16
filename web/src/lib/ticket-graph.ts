import type { TicketGraphResponse } from "@/lib/api";

/**
 * PROD-8 — helper murni untuk grafik dependensi tiket (React Flow).
 *
 * Server sudah menghitung `blocking`/`critical`/`order`; di sini hanya tata
 * letak (kolom = rank dependensi, baris = urutan dalam kolom) + bentuk node/
 * edge React Flow. Tanpa DOM supaya bisa diuji di vitest.
 */

export const GRAPH_COLUMN_GAP = 272;
export const GRAPH_ROW_GAP = 122;
const NODE_WIDTH = 224;
const NODE_HEIGHT = 92;

export interface TicketFlowNodeData extends Record<string, unknown> {
  key: string;
  title: string;
  status: string;
  type: string;
  priority: string | null;
  blocking: boolean;
  critical: boolean;
  /** Kedalaman hierarki (1 = epic). */
  depth: number;
  /** Kolom dependensi (0 = tidak punya blocker). */
  rank: number;
}

export interface TicketFlowNode {
  id: string;
  type: "ticket";
  position: { x: number; y: number };
  data: TicketFlowNodeData;
  draggable: boolean;
}

export interface TicketFlowEdge {
  id: string;
  source: string;
  target: string;
  type: "smoothstep";
  animated: boolean;
  className: string;
  data: { critical: boolean };
}

export interface TicketGraphElements {
  nodes: TicketFlowNode[];
  edges: TicketFlowEdge[];
  width: number;
  height: number;
}

type GraphNode = TicketGraphResponse["nodes"][number];

/** Kedalaman hierarki dari `parentId` (1 = akar). Aman untuk parent hilang/siklus. */
export function hierarchyDepths(nodes: readonly GraphNode[]): Record<string, number> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const cache: Record<string, number> = {};
  const depthOf = (id: string, seen: Set<string>): number => {
    if (cache[id] !== undefined) return cache[id];
    if (seen.has(id)) return 1;
    seen.add(id);
    const parentId = byId.get(id)?.parentId ?? null;
    const value = parentId && byId.has(parentId) ? 1 + depthOf(parentId, seen) : 1;
    cache[id] = value;
    return value;
  };
  for (const node of nodes) depthOf(node.id, new Set());
  return cache;
}

/**
 * Rank dependensi: 0 untuk tiket tanpa blocker, `max(rank(blocker)) + 1`
 * untuk sisanya. Iterasi mengikuti `order` (topologis dari server) lalu
 * di-relax beberapa putaran supaya graf dengan siklus tetap stabil.
 */
export function dependencyRanks(
  graph: Pick<TicketGraphResponse, "nodes" | "edges" | "order">,
): Record<string, number> {
  const ranks: Record<string, number> = {};
  const incoming = new Map<string, string[]>();
  for (const node of graph.nodes) {
    ranks[node.id] = 0;
    incoming.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (ranks[edge.from] === undefined) continue;
    incoming.get(edge.to)?.push(edge.from);
  }

  const order = graph.order.length === graph.nodes.length
    ? graph.order
    : graph.nodes.map((node) => node.id);
  const maxRounds = Math.max(1, graph.nodes.length);
  for (let round = 0; round < maxRounds; round++) {
    let changed = false;
    for (const id of order) {
      const blockers = incoming.get(id) ?? [];
      if (blockers.length === 0) continue;
      const next = Math.max(...blockers.map((blocker) => ranks[blocker] ?? 0)) + 1;
      if (next !== ranks[id]) {
        ranks[id] = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return ranks;
}

/** Susun node/edge React Flow: kolom = rank dependensi, baris = urutan stabil. */
export function buildTicketFlow(graph: TicketGraphResponse): TicketGraphElements {
  const ranks = dependencyRanks(graph);
  const depths = hierarchyDepths(graph.nodes);
  const rows: Record<number, number> = {};
  const order = graph.order.length === graph.nodes.length
    ? graph.order
    : graph.nodes.map((node) => node.id);
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const placed: TicketFlowNode[] = [];

  for (const id of order) {
    const node = nodesById.get(id);
    if (!node) continue;
    const rank = ranks[id] ?? 0;
    const row = rows[rank] ?? 0;
    rows[rank] = row + 1;
    placed.push({
      id: node.id,
      type: "ticket",
      position: { x: rank * GRAPH_COLUMN_GAP, y: row * GRAPH_ROW_GAP },
      data: {
        key: node.key,
        title: node.title,
        status: node.status ?? "",
        type: node.type ?? "",
        priority: node.priority ?? null,
        blocking: Boolean(node.blocking),
        critical: Boolean(node.critical),
        depth: depths[node.id] ?? 1,
        rank,
      },
      draggable: false,
    });
  }

  const edges: TicketFlowEdge[] = graph.edges.map((edge) => ({
    id: `${edge.from}->${edge.to}`,
    source: edge.from,
    target: edge.to,
    type: "smoothstep",
    animated: false,
    className: edge.critical ? "ticket-edge-critical" : "ticket-edge",
    data: { critical: Boolean(edge.critical) },
  }));

  const columns = Math.max(1, ...placed.map((node) => node.data.rank + 1));
  const maxRows = Math.max(1, ...Object.values(rows));
  return {
    nodes: placed,
    edges,
    width: columns * GRAPH_COLUMN_GAP + NODE_WIDTH,
    height: maxRows * GRAPH_ROW_GAP + NODE_HEIGHT,
  };
}

export interface TicketGraphSummary {
  total: number;
  links: number;
  critical: number;
  blocking: number;
  hasCycle: boolean;
  cycle: string[];
}

export function graphSummary(
  graph: Pick<TicketGraphResponse, "nodes" | "edges" | "cycle">,
): TicketGraphSummary {
  return {
    total: graph.nodes.length,
    links: graph.edges.length,
    critical: graph.nodes.filter((node) => node.critical).length,
    blocking: graph.nodes.filter((node) => node.blocking).length,
    hasCycle: Boolean(graph.cycle && graph.cycle.length > 0),
    cycle: graph.cycle ?? [],
  };
}

/** Urutan pengerjaan yang disarankan (blocker dulu), dipetakan ke key tiket. */
export function suggestedOrder(graph: TicketGraphResponse): string[] {
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  return graph.order
    .map((id) => nodesById.get(id)?.key)
    .filter((key): key is string => Boolean(key));
}
