import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Background,
  Controls,
  type Edge,
  type Node,
  type NodeTypes,
  ReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  FileCode2,
  GitBranch,
  Network,
  Play,
  Redo2,
  RefreshCw,
  Save,
  Square,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useTheme } from "@/components/ThemeProvider";
import { WorkflowParamsDialog } from "@/components/WorkflowParamsDialog";
import { WorkflowRouterNode } from "@/components/WorkflowRouterNode";
import {
  api,
  type LlmProvider,
  type WorkflowDefinition,
  type WorkflowDefinitionStep,
  type WorkflowRunStep,
  type WorkflowRunSummary,
  type WorkflowSummary,
  type WorkflowWebhookInfo,
} from "@/lib/api";
import { formatApiError } from "@/lib/api-error";
import { copyText } from "@/lib/clipboard";
import { useI18n } from "@/lib/i18n";
import {
  runBadgeVariant,
  stepBadgeVariant,
  stepBorderClass,
} from "@/lib/workflow-status";
import { cn } from "@/lib/utils";

const MonacoViewer = lazy(() => import("@/components/MonacoViewer"));

const workflowNodeTypes: NodeTypes = {
  router: WorkflowRouterNode,
};

function stepCommand(step: WorkflowDefinitionStep): string {
  if (step.run) return step.run;
  if (step.kind === "router") {
    return `[router] ${step.router?.value ?? step.action ?? "route"}`;
  }
  if (step.kind === "notify") {
    return `[notify] ${step.notify?.channel ?? step.action ?? "channel"}`;
  }
  const prompt = step.with?.prompt ?? step.with?.messages?.[0]?.content ??
    (step.kind === "agent" ? "agent" : "chat.completion");
  return step.kind === "agent" ? `[agent] ${prompt}` : `[llm] ${prompt}`;
}

const STATUS_BORDER: Record<string, string> = {
  success: "#10b981",
  failed: "#ef4444",
  running: "#f59e0b",
  skipped: "#6b7280",
  canceled: "#6b7280",
  pending: "var(--border)",
};

interface Props {
  projectId: string | null;
  slug: string | null;
  providers?: LlmProvider[];
  onSaved: () => void;
  onDeleted: () => void;
}

export function WorkflowTab({
  projectId,
  slug,
  providers = [],
  onSaved,
  onDeleted,
}: Props) {
  const { resolvedEditorTheme } = useTheme();
  const { t } = useI18n();
  const [yaml, setYaml] = useState("");
  const [definition, setDefinition] = useState<WorkflowDefinition | null>(null);
  const [summary, setSummary] = useState<WorkflowSummary | null>(null);
  const [runs, setRuns] = useState<WorkflowRunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [steps, setSteps] = useState<WorkflowRunStep[]>([]);
  const [selectedStep, setSelectedStep] = useState<string | null>(null);
  const [view, setView] = useState<"editor" | "graph">("editor");
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [paramsOpen, setParamsOpen] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [scheduleBusy, setScheduleBusy] = useState(false);
  // NEXT-11: URL webhook + tombol rotate secret (token tampil sekali).
  const [webhook, setWebhook] = useState<WorkflowWebhookInfo | null>(null);
  const [webhookToken, setWebhookToken] = useState<string | null>(null);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookCopied, setWebhookCopied] = useState(false);

  const refreshRuns = useCallback(async () => {
    if (!projectId || !slug) return;
    const result = await api.listWorkflowRuns(projectId, {
      workflow: slug,
      limit: 30,
    });
    setRuns(result.runs);
    return result.runs;
  }, [projectId, slug]);

  const loadRun = useCallback(
    async (runId: string) => {
      if (!projectId) return;
      const result = await api.getWorkflowRun(projectId, runId);
      setSelectedRunId(runId);
      setSteps(result.steps);
      setRuns((current) =>
        current.map((run) => (run.id === result.run.id ? result.run : run))
      );
      setSelectedStep((current) => {
        if (current && result.steps.some((step) => step.stepId === current)) {
          return current;
        }
        const active = result.steps.find((step) => step.status === "running") ??
          result.steps.find((step) => step.status === "failed") ??
          result.steps[0];
        return active?.stepId ?? null;
      });
    },
    [projectId],
  );

  const load = useCallback(async () => {
    if (!projectId || !slug) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(undefined);
    try {
      const [workflow, runList] = await Promise.all([
        api.getWorkflow(projectId, slug),
        api.listWorkflowRuns(projectId, { workflow: slug, limit: 30 }),
      ]);
      setYaml(workflow.yaml);
      setDefinition(workflow.definition);
      setSummary(workflow.workflow);
      setDirty(false);
      setRuns(runList.runs);
      const latest = runList.runs[0];
      if (latest) {
        await loadRun(latest.id);
      } else {
        setSelectedRunId(null);
        setSteps([]);
        setSelectedStep(workflow.definition.steps[0]?.id ?? null);
      }
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setLoading(false);
    }
  }, [projectId, slug, loadRun]);

  useEffect(() => {
    void load();
  }, [projectId, slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const webhookEnabled = definition?.trigger === "webhook";

  useEffect(() => {
    setWebhookToken(null);
    setWebhookCopied(false);
    if (!projectId || !slug || !webhookEnabled) {
      setWebhook(null);
      return;
    }
    let cancelled = false;
    void api.getWorkflowWebhook(projectId, slug)
      .then((res) => {
        if (!cancelled) setWebhook(res.webhook ?? null);
      })
      .catch(() => {
        if (!cancelled) setWebhook(null);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, slug, webhookEnabled]);

  const rotateWebhookSecret = async () => {
    if (!projectId || !slug || webhookBusy) return;
    setWebhookBusy(true);
    setError(undefined);
    try {
      const res = await api.rotateWorkflowWebhookSecret(projectId, slug);
      setWebhook(res.webhook);
      setWebhookToken(res.token);
      setWebhookCopied(false);
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setWebhookBusy(false);
    }
  };

  const copyWebhookUrl = async () => {
    if (!webhook?.url) return;
    const ok = await copyText(webhook.url);
    if (!ok) return;
    setWebhookCopied(true);
    setTimeout(() => setWebhookCopied(false), 1500);
  };

  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? null;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (!selectedRun || selectedRun.status !== "running" || !projectId) return;
    const timer = setInterval(() => {
      if (!selectedRunId) return;
      void (async () => {
        const refreshed = await refreshRuns();
        const latest = refreshed?.find((run) => run.id === selectedRunId);
        // Re-load detail so `continuable` (and steps) stay accurate after finish.
        await loadRun(selectedRunId);
        if (latest && latest.status !== "running") onSaved();
      })();
    }, 1000);
    return () => clearInterval(timer);
  }, [
    selectedRun?.status,
    selectedRunId,
    projectId,
    loadRun,
    refreshRuns,
    onSaved,
  ]);

  const startRun = async (params?: Record<string, string>) => {
    if (!projectId || !slug || running || selectedRun?.status === "running") {
      return;
    }
    setRunning(true);
    setError(undefined);
    try {
      const { runId } = await api.runWorkflow(
        projectId,
        slug,
        params ? { params } : undefined,
      );
      setParamsOpen(false);
      setSelectedStep(null);
      await refreshRuns();
      await loadRun(runId);
      onSaved();
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setRunning(false);
    }
  };

  const runNow = () => {
    if (!projectId || !slug || running || selectedRun?.status === "running") {
      return;
    }
    if ((definition?.params.length ?? 0) > 0) {
      setParamsOpen(true);
      return;
    }
    void startRun();
  };

  const cancelRun = async () => {
    if (!projectId || !selectedRunId) return;
    setError(undefined);
    try {
      await api.cancelWorkflowRun(projectId, selectedRunId);
      await loadRun(selectedRunId);
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const continueRun = async (fromStep?: string) => {
    if (!projectId || !selectedRunId || running || selectedRun?.status === "running") {
      return;
    }
    if (!selectedRun?.continuable) return;
    setRunning(true);
    setError(undefined);
    try {
      const { runId } = await api.continueWorkflowRun(
        projectId,
        selectedRunId,
        fromStep ? { fromStep } : undefined,
      );
      await refreshRuns();
      await loadRun(runId);
      onSaved();
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setRunning(false);
    }
  };

  const removeRun = async (runId: string) => {
    if (!projectId) return;
    if (!confirm(t("workflow.tab.confirmDeleteRun"))) return;
    setError(undefined);
    try {
      await api.deleteWorkflowRun(projectId, runId);
      const nextRuns = await refreshRuns();
      if (selectedRunId === runId) {
        const latest = nextRuns?.[0];
        if (latest) await loadRun(latest.id);
        else {
          setSelectedRunId(null);
          setSteps([]);
          setSelectedStep(definition?.steps[0]?.id ?? null);
        }
      }
      onSaved();
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const save = useCallback(async () => {
    if (!projectId || !slug || saving || !dirty) return;
    setSaving(true);
    setError(undefined);
    try {
      await api.saveWorkflow(projectId, slug, yaml);
      await load();
      onSaved();
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setSaving(false);
    }
  }, [projectId, slug, saving, dirty, yaml, load, onSaved]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void save();
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true });
  }, [save]);

  const remove = async () => {
    if (!projectId || !slug) return;
    if (
      !confirm(
        t("workflow.tab.confirmDeleteWorkflow", { name: summary?.name ?? slug }),
      )
    ) {
      return;
    }
    try {
      await api.deleteWorkflow(projectId, slug);
      onDeleted();
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const toggleSchedule = async (enabled: boolean) => {
    if (!projectId || !slug || !summary?.schedule) return;
    setScheduleBusy(true);
    setError(undefined);
    try {
      const { schedule } = await api.patchWorkflowSchedule(projectId, slug, enabled);
      setSummary((current) => current ? { ...current, schedule } : current);
      onSaved();
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setScheduleBusy(false);
    }
  };

  const formatNextRun = (iso?: string) => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  };

  const statusByStep = useMemo(() => {
    const map = new Map<string, WorkflowRunStep["status"]>();
    for (const step of steps) map.set(step.stepId, step.status);
    return map;
  }, [steps]);

  const { nodes, edges } = useMemo(() => {
    if (!definition) return { nodes: [] as Node[], edges: [] as Edge[] };
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const routeEdgeKeys = new Set<string>();

    definition.layers.forEach((layer, layerIndex) => {
      layer.forEach((stepId, index) => {
        const step = definition.steps.find((item) => item.id === stepId);
        const status = statusByStep.get(stepId) ?? "pending";
        const border = STATUS_BORDER[status] ?? "var(--border)";
        if (step?.kind === "router") {
          nodes.push({
            id: stepId,
            type: "router",
            position: { x: layerIndex * 240, y: index * 120 },
            data: { label: stepId, borderColor: border },
          });
        } else {
          nodes.push({
            id: stepId,
            position: { x: layerIndex * 240, y: index * 110 },
            data: { label: stepId },
            style: {
              width: 180,
              padding: 10,
              borderRadius: 6,
              background: "var(--card)",
              color: "var(--card-foreground)",
              border: `2px solid ${border}`,
              fontFamily: "monospace",
              fontSize: 12,
            },
          });
        }
      });
    });

    for (const step of definition.steps) {
      if (step.kind === "router" && step.router) {
        const loopBacks = new Set(step.router.loopBacks ?? []);
        for (const [key, targets] of Object.entries(step.router.routes)) {
          for (const target of targets) {
            const edgeId = `${step.id}-[${key}]->${target}`;
            routeEdgeKeys.add(`${step.id}->${target}`);
            const targetStatus = statusByStep.get(target);
            edges.push({
              id: edgeId,
              source: step.id,
              target,
              label: key,
              animated: targetStatus === "running" || loopBacks.has(target),
              style: {
                stroke: key === "failed" || key === "error"
                  ? "#ef4444"
                  : key === "success" || key === "ok"
                  ? "#10b981"
                  : "var(--border)",
                strokeDasharray: loopBacks.has(target) ? "6 4" : undefined,
              },
              labelStyle: { fontSize: 10, fill: "var(--muted-foreground)" },
            });
          }
        }
      }
      for (const dependency of step.depends) {
        if (routeEdgeKeys.has(`${dependency}->${step.id}`)) continue;
        const targetStatus = statusByStep.get(step.id);
        edges.push({
          id: `${dependency}->${step.id}`,
          source: dependency,
          target: step.id,
          animated: targetStatus === "running",
          style: { stroke: "var(--border)" },
        });
      }
      for (const nextId of step.next ?? []) {
        edges.push({
          id: `${step.id}-next->${nextId}`,
          source: step.id,
          target: nextId,
          label: "next",
          animated: true,
          style: { stroke: "#f59e0b", strokeDasharray: "6 4" },
          labelStyle: { fontSize: 10, fill: "var(--muted-foreground)" },
        });
      }
    }
    return { nodes, edges };
  }, [definition, statusByStep]);

  const selectedStepData = steps.find((step) => step.stepId === selectedStep) ??
    (selectedStep && definition?.steps.find((step) => step.id === selectedStep)
      ? {
        id: selectedStep,
        stepId: selectedStep,
        status: "pending" as const,
        command: stepCommand(definition.steps.find((step) => step.id === selectedStep)!),
        log: "",
      }
      : null);

  if (!slug) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-xs text-muted-foreground">
        {t("workflow.tab.noSelection")}
      </div>
    );
  }

  if (loading) return <Skeleton className="h-full w-full rounded-none" />;

  return (
    <div className="flex h-full flex-col">
      <WorkflowParamsDialog
        open={paramsOpen}
        params={definition?.params ?? []}
        providers={providers}
        running={running}
        onOpenChange={setParamsOpen}
        onConfirm={(values) => void startRun(values)}
      />
      <div className="flex h-[35px] shrink-0 items-center justify-between gap-2 border-b px-3">
        <div className="flex min-w-0 items-center gap-2">
          <GitBranch className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium">
            {summary?.name ?? slug}
          </span>
          <span className="truncate font-mono text-[10px] text-muted-foreground">
            {summary?.path ?? slug}
          </span>
          {dirty ? <span className="size-1.5 rounded-full bg-primary" /> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {selectedRun?.status === "running"
            ? (
              <Button
                size="sm"
                variant="outline"
                onClick={cancelRun}
                data-icon="inline-start"
                title={t("workflow.tab.cancelRun")}
                aria-label={t("workflow.tab.cancelRun")}
              >
                <Square color="red"/>
              </Button>
            )
            : null}
          {selectedRun?.continuable
            ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void continueRun()}
                disabled={running || selectedRun?.status === "running" ||
                  !!summary?.error}
                data-icon="inline-start"
                title={t("workflow.tab.continueRun")}
                aria-label={t("workflow.tab.continueRun")}
              >
                {running ? <Spinner /> : <Redo2 />}
              </Button>
            )
            : null}
          <Button
            size="sm"
            variant="outline"
            onClick={runNow}
            disabled={running || selectedRun?.status === "running" ||
              !!summary?.error}
            data-icon="inline-start"
            title={t("workflow.tab.run")}
            aria-label={t("workflow.tab.run")}
          >
            {running ? <Spinner /> : <Play />}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void save()}
            disabled={saving || !dirty}
            title="Cmd/Ctrl+S"
            data-icon="inline-start"
          >
            {saving ? <Spinner /> : <Save />}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={remove}
            aria-label={t("workflow.tab.deleteWorkflow")}
            className="text-destructive"
          >
            <Trash2 />
          </Button>
        </div>
      </div>

      {error
        ? (
          <pre className="border-b px-3 py-2 text-xs whitespace-pre-wrap text-destructive">
            {error}
          </pre>
        )
        : null}
      {summary?.error
        ? (
          <p className="border-b px-3 py-2 text-xs text-destructive">
            {t("workflow.tab.yamlError", { error: summary.error })}
          </p>
        )
        : null}

      {webhookEnabled
        ? (
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-[11px]">
            <span className="font-semibold tracking-wide text-muted-foreground uppercase">
              {t("workflow.webhook.title")}
            </span>
            {webhook?.url
              ? (
                <>
                  <code
                    className="max-w-[320px] truncate font-mono text-muted-foreground"
                    title={webhook.url}
                  >
                    {webhook.url}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => void copyWebhookUrl()}
                  >
                    {webhookCopied
                      ? t("workflow.webhook.copied")
                      : t("workflow.webhook.copy")}
                  </Button>
                </>
              )
              : (
                <span className="text-muted-foreground">
                  {t("workflow.webhook.loading")}
                </span>
              )}
            <Button
              size="sm"
              variant="outline"
              className="ml-auto h-6 px-2 text-[11px]"
              onClick={() => void rotateWebhookSecret()}
              disabled={webhookBusy}
              title={t("workflow.webhook.rotateTitle")}
            >
              {webhookBusy ? <Spinner /> : t("workflow.webhook.rotate")}
            </Button>
            {webhookToken
              ? (
                <code
                  className="w-full truncate font-mono text-[10px] text-muted-foreground"
                  title={webhookToken}
                >
                  {t("workflow.webhook.tokenHint")} {webhookToken}
                </code>
              )
              : null}
          </div>
        )
        : null}

      {summary?.schedule
        ? (
          <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-[11px]">
            {summary.schedule.cron
              ? (
                <span className="font-mono text-muted-foreground">
                  cron: {summary.schedule.cron}
                  {summary.schedule.timezone
                    ? ` (${summary.schedule.timezone})`
                    : ""}
                </span>
              )
              : null}
            {(summary.schedule.events?.length ?? 0) > 0
              ? (
                <span className="text-muted-foreground">
                  on: {summary.schedule.events.map((item) =>
                    item.status ? `${item.event}[${item.status}]` : item.event
                  ).join(", ")}
                </span>
              )
              : null}
            {summary.schedule.nextRunAt && summary.schedule.enabled
              ? (
                <span className="text-muted-foreground">
                  {t("workflow.tab.nextRun", {
                    value: formatNextRun(summary.schedule.nextRunAt) ?? "",
                  })}
                </span>
              )
              : null}
            <div className="ml-auto flex items-center gap-2">
              <Label htmlFor="workflow-schedule-enabled" className="text-[11px]">
                {t("workflow.tab.schedule")}
              </Label>
              <Switch
                id="workflow-schedule-enabled"
                checked={summary.schedule.enabled}
                disabled={scheduleBusy}
                onCheckedChange={(checked) => void toggleSchedule(checked)}
              />
            </div>
          </div>
        )
        : null}

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-[32px] shrink-0 items-center gap-1 border-b px-2">
            <Button
              size="sm"
              variant={view === "editor" ? "secondary" : "ghost"}
              className="h-6 px-2 text-[11px]"
              onClick={() => setView("editor")}
              data-icon="inline-start"
            >
              <FileCode2 />
              {t("workflow.tab.editor")}
            </Button>
            <Button
              size="sm"
              variant={view === "graph" ? "secondary" : "ghost"}
              className="h-6 px-2 text-[11px]"
              onClick={() => setView("graph")}
              data-icon="inline-start"
            >
              <Network />
              {t("workflow.tab.graph")}
            </Button>
          </div>

          <div className="min-h-0 flex-1">
            {view === "editor"
              ? (
                <Suspense
                  fallback={<Skeleton className="h-full w-full rounded-none" />}
                >
                  <MonacoViewer
                    path={`${slug}.yaml`}
                    language="yaml"
                    content={yaml}
                    theme={resolvedEditorTheme}
                    readOnly={false}
                    onChange={(value) => {
                      setYaml(value);
                      setDirty(true);
                    }}
                  />
                </Suspense>
              )
              : (
                <div className="h-full w-full">
                  <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={workflowNodeTypes}
                    fitView
                    nodesDraggable={false}
                    nodesConnectable={false}
                    elementsSelectable
                    onNodeClick={(_event, node) => setSelectedStep(node.id)}
                  >
                    <Background />
                    <Controls showInteractive={false} />
                  </ReactFlow>
                </div>
              )}
          </div>

          <div className="h-[220px] shrink-0 overflow-auto border-t bg-background">
            <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
              <span className="truncate font-mono text-[11px]">
                {selectedStepData?.stepId ?? t("workflow.tab.log")}
              </span>
              {selectedStepData
                ? (
                  <div className="flex items-center gap-2">
                    <Badge variant={stepBadgeVariant(selectedStepData.status)}>
                      {selectedStepData.status}
                    </Badge>
                    {selectedStepData.exitCode !== undefined
                      ? (
                        <span className="text-[10px] text-muted-foreground">
                          exit {selectedStepData.exitCode}
                        </span>
                      )
                      : null}
                  </div>
                )
                : null}
            </div>
            <div className="px-3 py-2">
              <p className="mb-1 font-mono text-[11px] text-muted-foreground">
                $ {selectedStepData?.command ?? ""}
              </p>
              <pre className="font-mono text-[11px] whitespace-pre-wrap">
                {selectedStepData?.log || t("workflow.tab.noLog")}
              </pre>
            </div>
          </div>
        </div>

        <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-l">
          <div className="flex items-center justify-between border-b px-3 py-1.5">
            <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {t("workflow.runs.title")}
            </span>
            <Button
              size="icon"
              variant="ghost"
              className="size-6"
              onClick={() => void load()}
              aria-label={t("workflow.runs.refresh")}
            >
              <RefreshCw className="size-3" />
            </Button>
          </div>
          {runs.length === 0
            ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {t("workflow.runs.empty")}
              </p>
            )
            : (
              runs.map((run) => (
                <div
                  key={run.id}
                  className={cn(
                    "flex items-center gap-1 border-b px-2 py-1 text-[11px] hover:bg-accent",
                    run.id === selectedRunId && "bg-accent",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void loadRun(run.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-1 py-0.5 text-left"
                  >
                    <span className="min-w-0 flex-1 truncate font-mono">
                      {run.id.slice(0, 8)}
                    </span>
                    {run.trigger && run.trigger !== "manual"
                      ? (
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {run.trigger.startsWith("event:") ? "event" : run.trigger}
                        </span>
                      )
                      : null}
                    <Badge
                      variant={runBadgeVariant(run.status)}
                      className="h-5 px-1.5 text-[10px]"
                    >
                      {run.status}
                    </Badge>
                  </button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={(event) => {
                      event.stopPropagation();
                      void removeRun(run.id);
                    }}
                    aria-label={t("workflow.runs.deleteAria", {
                      id: run.id.slice(0, 8),
                    })}
                    title={t("workflow.runs.delete")}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              ))
            )}

          <div className="border-b px-3 py-1.5">
            <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {t("workflow.tab.steps")}
            </span>
          </div>
          {(steps.length > 0 ? steps : definition?.steps.map((step) => ({
            id: step.id,
            stepId: step.id,
            status: "pending" as const,
            command: stepCommand(step),
            log: "",
          })) ?? []).map((step) => (
            <div
              key={step.stepId}
              className={cn(
                "flex items-center gap-1 border-b px-2 py-1 text-[11px] hover:bg-accent",
                step.stepId === selectedStep && "bg-accent",
                stepBorderClass(step.status).replace(
                  "border-",
                  "border-l-2 border-l-",
                ),
              )}
            >
              <button
                type="button"
                onClick={() => setSelectedStep(step.stepId)}
                className="min-w-0 flex-1 truncate px-1 py-0.5 text-left font-mono"
              >
                {step.stepId}
              </button>
              {selectedRun?.continuable
                ? (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6 shrink-0"
                    disabled={running || selectedRun?.status === "running" || !!summary?.error}
                    title={t("workflow.tab.playFromStep", { step: step.stepId })}
                    aria-label={t("workflow.tab.playFromStepAria", { step: step.stepId })}
                    onClick={() => void continueRun(step.stepId)}
                  >
                    <Play className="size-3" />
                  </Button>
                )
                : null}
              <Badge
                variant={stepBadgeVariant(step.status)}
                className="h-5 shrink-0 px-1.5 text-[10px]"
              >
                {step.status}
              </Badge>
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}
