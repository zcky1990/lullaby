import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { AlertTriangle, GitBranch, Link2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { readActiveProjectId } from "@/lib/active-project";
import { api, type TicketGraphResponse, type TicketSummary } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { columnTone, priorityStyle } from "@/lib/ticket-board";
import { buildTicketFlow, graphSummary, type TicketFlowNodeData } from "@/lib/ticket-graph";
import { cn } from "@/lib/utils";

/**
 * PROD-8 — grafik dependensi tiket (React Flow, pustaka yang sama dengan tab
 * Workflow). Node = tiket lokal, edge = `depends_on` (blocker → dependent).
 * Tiket yang memblokir dan jalur kritis ditandai; data datang dari
 * `GET /api/projects/:id/ticket-graph`.
 */

const TicketNode = memo(function TicketNode({ data }: NodeProps) {
  const { t } = useI18n();
  const node = data as TicketFlowNodeData;
  const tone = columnTone(node.status);
  const priority = priorityStyle(node.priority);
  return (
    <div
      className={cn(
        "bg-card relative flex w-[224px] flex-col gap-1 overflow-hidden rounded-md border p-2 pl-3 text-left shadow-xs",
        tone.bar,
        node.critical && "border-destructive/60 ring-destructive/30 ring-1",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!bg-muted-foreground/60 !size-1.5 !border-0"
      />
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-0.5", tone.dot)} />
      <div className="flex items-center gap-1">
        <span className="truncate font-mono text-[10px] font-medium tracking-wide text-muted-foreground">
          {node.key}
        </span>
        {node.blocking
          ? (
            <Badge variant="destructive" className="h-4 px-1 text-[9px]">
              {t("tickets.graph.blockingBadge")}
            </Badge>
          )
          : null}
        {node.critical
          ? (
            <Badge variant="outline" className="h-4 px-1 text-[9px]">
              {t("tickets.graph.criticalBadge")}
            </Badge>
          )
          : null}
      </div>
      <p className="line-clamp-2 text-[11px] leading-snug font-medium">{node.title}</p>
      <div className="text-muted-foreground flex items-center gap-1 text-[10px]">
        <span className="truncate">{node.status}</span>
        {node.type ? <span className="shrink-0">· {node.type}</span> : null}
        {node.priority
          ? <span className={cn("ml-auto shrink-0", priority.badge)}>{node.priority}</span>
          : null}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-muted-foreground/60 !size-1.5 !border-0"
      />
    </div>
  );
});

const NODE_TYPES = { ticket: TicketNode };

export interface TicketDependencyGraphProps {
  /** Buka dialog detail saat node diklik. */
  onOpenDetail?: (ticket: TicketSummary) => void;
}

function TicketDependencyGraphInner({ onOpenDetail }: TicketDependencyGraphProps) {
  const { t } = useI18n();
  const [graph, setGraph] = useState<TicketGraphResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const projectId = readActiveProjectId();
    if (!projectId) {
      setLoading(false);
      setError(t("tickets.graph.noProject"));
      return;
    }
    let alive = true;
    setLoading(true);
    api.ticketGraph(projectId)
      .then((data) => {
        if (!alive) return;
        setGraph(data);
        setError(null);
      })
      .catch((cause) => {
        if (alive) setError((cause as Error).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [t]);

  const elements = useMemo(() => (graph ? buildTicketFlow(graph) : null), [graph]);
  const summary = useMemo(() => (graph ? graphSummary(graph) : null), [graph]);

  const flowNodes = useMemo<Node[]>(
    () => (elements ? (elements.nodes as unknown as Node[]) : []),
    [elements],
  );
  const flowEdges = useMemo<Edge[]>(
    () =>
      elements
        ? elements.edges.map((edge) => ({
          ...edge,
          style: {
            strokeWidth: edge.data.critical ? 2.5 : 1.5,
            stroke: edge.data.critical ? "var(--destructive)" : "var(--muted-foreground)",
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 14,
            height: 14,
            color: edge.data.critical ? "var(--destructive)" : "var(--muted-foreground)",
          },
        }))
        : [],
    [elements],
  );

  const openDetail = useCallback(
    (_event: unknown, node: Node) => {
      if (!onOpenDetail || !graph) return;
      const source = graph.nodes.find((item) => item.id === node.id);
      if (!source) return;
      onOpenDetail({
        key: source.key,
        summary: source.title,
        status: source.status,
        priority: source.priority ?? undefined,
        url: "",
        source: "local",
        localId: source.id,
      });
    },
    [graph, onOpenDetail],
  );

  if (loading) {
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center gap-2 text-xs">
        <Spinner />
        {t("tickets.graph.loading")}
      </div>
    );
  }
  if (error) {
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center px-4 text-center text-xs">
        {t("tickets.graph.error", { message: error })}
      </div>
    );
  }
  if (!graph || !elements || !summary || graph.nodes.length === 0) {
    return (
      <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-xs">
        <GitBranch aria-hidden className="size-4" />
        {t("tickets.graph.empty")}
      </div>
    );
  }

  const keys = new Map(graph.nodes.map((node) => [node.id, node.key]));
  const cycleKeys = summary.cycle.map((id) => keys.get(id) ?? id);

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 px-0.5 text-[11px]">
        <span>
          {t("tickets.graph.summary", {
            total: summary.total,
            links: summary.links,
            critical: summary.critical,
            blocking: summary.blocking,
          })}
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="bg-destructive size-1.5 rounded-full" />
          {t("tickets.graph.legendCritical")}
        </span>
        <span className="inline-flex items-center gap-1">
          <Link2 aria-hidden className="size-3" />
          {t("tickets.graph.legendBlocking")}
        </span>
        {summary.hasCycle
          ? (
            <span className="text-destructive inline-flex items-center gap-1">
              <AlertTriangle aria-hidden className="size-3" />
              {t("tickets.graph.cycle", { items: cycleKeys.join(" → ") })}
            </span>
          )
          : null}
      </div>
      <div className="bg-muted/10 min-h-0 flex-1 overflow-hidden rounded-lg border">
        <ReactFlow
          aria-label={t("tickets.graph.aria")}
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={NODE_TYPES}
          fitView
          nodesConnectable={false}
          elementsSelectable
          onNodeClick={openDetail}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={16} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}

export function TicketDependencyGraph(props: TicketDependencyGraphProps) {
  return (
    <ReactFlowProvider>
      <TicketDependencyGraphInner {...props} />
    </ReactFlowProvider>
  );
}
