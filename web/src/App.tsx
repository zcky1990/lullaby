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
  Braces,
  Code2,
  Eye,
  Inbox,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
} from "lucide-react";
import type { ActivityEvent } from "@/components/ActivityFeed";
import { ActivityBar, type Menu } from "@/components/ActivityBar";
import { ChatSidebar } from "@/components/ChatSidebar";
import { DocumentPanel, type PanelDocSource } from "@/components/DocumentPanel";
import {
  Empty as EmptyState,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { FileTreePanel } from "@/components/FileTreePanel";
import { FindTab } from "@/components/FindTab";
import { SessionsPanel } from "@/components/sessions/SessionsPanel";
import { SessionsTab } from "@/components/sessions/SessionsTab";
import { AddToChatDialog } from "@/components/AddToChatDialog";
import { QuickOpen } from "@/components/QuickOpen";
import {
  readEditorSelection,
  shouldIgnoreAddToChatShortcut,
} from "@/lib/selection-to-chat";
import { GitPanel } from "@/components/GitPanel";
import { GitTab } from "@/components/GitTab";
import {
  type GlobalSection,
  GlobalSettingsPanel,
} from "@/components/GlobalSettingsPanel";
import { GlobalSettingsView } from "@/components/GlobalSettingsView";
import {
  SettingsPanel,
  type SettingsSection,
} from "@/components/SettingsPanel";
import { SettingsView } from "@/components/SettingsView";
import { ReviewTab } from "@/components/ReviewTab";
import { StatusBar } from "@/components/StatusBar";
import { TerminalPanel } from "@/components/TerminalPanel";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { type EditorTab, type TabKind, TabsBar } from "@/components/TabsBar";
import { PANEL_FOR_KIND, useEditorTabs } from "@/hooks/useEditorTabs";
import { TicketCreateDialog } from "@/components/TicketCreateDialog";
import { TicketPanel } from "@/components/TicketPanel";
import { TicketDetailDialog } from "@/components/TicketDetailDialog";
import { TicketKanban } from "@/components/TicketKanban";
import { useTheme } from "@/components/ThemeProvider";
import { CronDocsTab } from "@/components/CronDocsTab";
import { CronPanel } from "@/components/CronPanel";
import { CronTab } from "@/components/CronTab";
// NEXT-14: panel Test Explorer (lazy di dalam wrapper-nya sendiri).
import { TestsPanel } from "@/components/TestsPanel";
import { WorkflowDocsTab } from "@/components/WorkflowDocsTab";
import { WorkflowPanel } from "@/components/WorkflowPanel";
import { WorkflowTemplateGallery } from "@/components/WorkflowTemplateGallery";
import { RightRail } from "@/components/RightRail";
import { TabWorkspace } from "@/components/TabWorkspace";
import { WorkspacePanel } from "@/components/WorkspacePanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { registerCommandHandler } from "@/lib/commands";
import { formatActiveEditor, formatContentForSave } from "@/lib/format-on-save";
import { getAppPlatform } from "@/lib/bindings";
import { languageForPath } from "@/lib/languages";
import { type LspStatusEvent, normalizeWorkspacePath } from "@/lib/lsp";
import { LSP_SETTINGS_CHANGED_EVENT } from "@/lib/lsp-events";
import { dispatchAutoBuild } from "@/lib/auto-build-events";
import {
  CHANGES_APPLIED_EVENT,
  REVIEW_EVENT,
  type ReviewDetail,
} from "@/lib/review-events";
import type { MonacoLspConfig } from "@/components/MonacoViewer";
import { isTodoToInProgress } from "@/lib/ticket-columns";
import { cn } from "@/lib/utils";
import {
  api,
  type CreatedTicket,
  type DocSummary,
  type DocumentSource,
  type GitBranch,
  type GitCommit,
  type GitRemoteBranch,
  type GitStash,
  type GitStatus,
  type IntegrationPayload,
  type LlmProvider,
  type LlmProviderPayload,
  type LocalDocSummary,
  type PendingFileChange,
  type Project,
  type ProjectDetail,
  type Role,
  type TestResult,
  type TicketSummary,
  type WorkflowRunSummary,
  type WorkflowSummary,
} from "@/lib/api";
import { useEventSubscription } from "@/lib/events-provider";
import { apiTabKey } from "@/lib/api-tab";
import { isPreviewableHtml } from "@/lib/preview-url";

const MonacoViewer = lazy(() => import("@/components/MonacoViewer"));
const SearchableMarkdown = lazy(() =>
  import("@/components/SearchableMarkdown")
);
const WorkflowTabComponent = lazy(() =>
  import("@/components/WorkflowTab").then((module) => ({
    default: module.WorkflowTab,
  }))
);
// Menu API (LOCAL-3730A9): panel & tab request tetap chunk terpisah.
const ApiPanel = lazy(() =>
  import("@/components/ApiPanel").then((module) => ({ default: module.ApiPanel }))
);
const ApiRequestTab = lazy(() =>
  import("@/components/api/ApiRequestTab").then((module) => ({
    default: module.ApiRequestTab,
  }))
);
// PREVIEW-04: preview HTML tetap chunk terpisah (PERF-9).
const HtmlPreviewTab = lazy(() => import("@/components/HtmlPreviewTab"));

const ACTIVE_PROJECT_KEY = "rnd.activeProjectId:v1";
const PANEL_WIDTH_KEY = "rnd.panelWidth:v1";
const PANEL_MIN_WIDTH = 180;
const PANEL_MAX_WIDTH = 560;

function readActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

function readPanelWidth(): number {
  try {
    const value = Number(localStorage.getItem(PANEL_WIDTH_KEY));
    if (
      Number.isFinite(value) && value >= PANEL_MIN_WIDTH &&
      value <= PANEL_MAX_WIDTH
    ) {
      return value;
    }
  } catch {
    // ignore
  }
  return 256;
}

export default function App() {
  const [menu, setMenu] = useState<Menu>("workspace");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(
    "workspace",
  );
  const [globalSection, setGlobalSection] = useState<GlobalSection>(
    "appearance",
  );
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [addingProvider, setAddingProvider] = useState(false);
  const [llmProviders, setLlmProviders] = useState<LlmProvider[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [addingRole, setAddingRole] = useState(false);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRunSummary[]>([]);
  const [workflowRootPath, setWorkflowRootPath] = useState<
    string | undefined
  >();
  const [workflowSource, setWorkflowSource] = useState<"workspace" | "app">(
    "app",
  );
  const [workflowLoading, setWorkflowLoading] = useState(false);
  const [workflowError, setWorkflowError] = useState<string | undefined>();
  // NEXT-11: galeri template saat klik "Workflow baru".
  const [workflowGalleryOpen, setWorkflowGalleryOpen] = useState(false);

  const {
    tabs,
    setTabs,
    tabsRef,
    activeTabId,
    setActiveTabId,
    focusTab,
    patchTab,
    closeTab,
    openSingleton,
    // Split view ala VS Code: grup editor + strip per pane + aksi split.
    tabWorkspace,
  } = useEditorTabs(setMenu, currentId);

  const [docSource, setDocSource] = useState<PanelDocSource>("local");
  const [docs, setDocs] = useState<DocSummary[]>([]);
  const [docsConfigured, setDocsConfigured] = useState(true);
  const [docsError, setDocsError] = useState<string | undefined>();
  const [docsDebug, setDocsDebug] = useState<string | undefined>();
  const [docsLoading, setDocsLoading] = useState(false);

  const [localDocs, setLocalDocs] = useState<LocalDocSummary[]>([]);
  const [localDocsConfigured, setLocalDocsConfigured] = useState(false);
  const [localDocsError, setLocalDocsError] = useState<string | undefined>();
  const [localDocsLoading, setLocalDocsLoading] = useState(false);

  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [ticketsError, setTicketsError] = useState<string | undefined>();
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [detailTicket, setDetailTicket] = useState<TicketSummary | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [createTicketOpen, setCreateTicketOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [asideCollapsed, setAsideCollapsed] = useState(false);
  const [autoBuildOnInProgress, setAutoBuildOnInProgress] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [gitStatusData, setGitStatusData] = useState<GitStatus | null>(null);
  const [gitBranchList, setGitBranchList] = useState<GitBranch[]>([]);
  const [gitRemoteList, setGitRemoteList] = useState<GitRemoteBranch[]>([]);
  const [gitStashList, setGitStashList] = useState<GitStash[]>([]);
  const [gitCommits, setGitCommits] = useState<GitCommit[]>([]);
  const [gitLoading, setGitLoading] = useState(false);
  const [gitError, setGitError] = useState<string | undefined>();
  const [review, setReview] = useState<
    {
      runId: string;
      changes: PendingFileChange[];
    } | null
  >(null);
  const [panelWidth, setPanelWidth] = useState(readPanelWidth);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [addToChatOpen, setAddToChatOpen] = useState(false);
  const [addToChatSelection, setAddToChatSelection] = useState("");
  const [addToChatSource, setAddToChatSource] = useState<string | undefined>();
  const [activeLspStatus, setActiveLspStatus] = useState<LspStatusEvent>({
    status: "off",
  });

  useEffect(() => {
    void getAppPlatform().then((platform) => {
      if (platform) document.documentElement.dataset.platform = platform;
    });
  }, []);

  const hasWorkspace = !!detail?.project.workspace_path;
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const activeFileLanguage = activeTab?.kind === "file"
    ? languageForPath(activeTab.ref ?? activeTab.title)
    : undefined;

  const assignees = useMemo(() => {
    const set = new Set<string>();
    for (const ticket of tickets) {
      if (ticket.assignee) set.add(ticket.assignee);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [tickets]);

  const hasUnassigned = useMemo(
    () => tickets.some((ticket) => !ticket.assignee),
    [tickets],
  );

  const enabledDocRemotes = useMemo(() => {
    const kinds = new Set(
      (detail?.integrations ?? [])
        .map((item) => item.kind)
        .filter((kind): kind is DocumentSource =>
          kind === "docmost" || kind === "notion" || kind === "confluence"
        ),
    );
    return (["docmost", "notion", "confluence"] as DocumentSource[]).filter((
      kind,
    ) => kinds.has(kind));
  }, [detail]);

  const visibleTickets = useMemo(() => {
    if (assigneeFilter === "all") return tickets;
    if (assigneeFilter === "none") {
      return tickets.filter((ticket) => !ticket.assignee);
    }
    return tickets.filter((ticket) => ticket.assignee === assigneeFilter);
  }, [tickets, assigneeFilter]);

  const loadProjects = useCallback(async () => {
    const data = await api.listProjects();
    setProjects(data.projects);
    setCurrentId((current) => {
      if (current) return current;
      const stored = readActiveProjectId();
      const saved = stored
        ? data.projects.find((project) => project.id === stored)
        : undefined;
      return saved?.id ?? data.projects[0]?.id ?? null;
    });
  }, []);

  const loadLlmProviders = useCallback(async () => {
    try {
      const result = await api.listLlm();
      setLlmProviders(result.providers);
    } catch (error) {
      console.error(error);
    }
  }, []);

  const loadRoles = useCallback(async () => {
    try {
      const result = await api.listRoles();
      setRoles(result.roles);
    } catch (error) {
      console.error(error);
    }
  }, []);

  const loadAutomationSettings = useCallback(async () => {
    try {
      const result = await api.getAutomationSettings();
      setAutoBuildOnInProgress(result.autoBuildOnInProgress);
    } catch (error) {
      console.error(error);
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setDetail(await api.projectDetail(id));
  }, []);

  const loadDocuments = useCallback(
    async (id: string, source: DocumentSource = "docmost") => {
      setDocsLoading(true);
      setDocsError(undefined);
      setDocsDebug(undefined);
      try {
        const res = await api.listDocuments(id, undefined, source);
        setDocsConfigured(res.configured);
        setDocs(res.documents);
        setDocsError(res.error);
        setDocsDebug(res.debug);
      } catch (error) {
        setDocsError((error as Error).message);
        setDocs([]);
      } finally {
        setDocsLoading(false);
      }
    },
    [],
  );

  const loadLocalDocuments = useCallback(async (id: string) => {
    setLocalDocsLoading(true);
    setLocalDocsError(undefined);
    try {
      const res = await api.listLocalDocuments(id);
      setLocalDocs(res.documents);
      setLocalDocsConfigured(res.configured);
      setLocalDocsError(res.error);
    } catch (error) {
      setLocalDocsError((error as Error).message);
      setLocalDocs([]);
    } finally {
      setLocalDocsLoading(false);
    }
  }, []);

  const loadGit = useCallback(async (id: string) => {
    setGitLoading(true);
    setGitError(undefined);
    try {
      const [status, branches, log] = await Promise.all([
        api.gitStatus(id),
        api.gitBranches(id),
        api.gitLog(id),
      ]);
      setGitStatusData(status.status);
      setGitBranchList(branches.branches);
      setGitRemoteList(branches.remotes ?? []);
      setGitStashList(branches.stashes ?? []);
      setGitCommits(log.commits);
    } catch (error) {
      setGitError((error as Error).message);
      setGitStatusData(null);
      setGitBranchList([]);
      setGitRemoteList([]);
      setGitStashList([]);
      setGitCommits([]);
    } finally {
      setGitLoading(false);
    }
  }, []);

  const loadWorkflows = useCallback(async (id: string) => {
    setWorkflowLoading(true);
    setWorkflowError(undefined);
    try {
      const [list, runs] = await Promise.all([
        api.listWorkflows(id),
        api.listWorkflowRuns(id, { limit: 20 }),
      ]);
      setWorkflows(list.workflows);
      setWorkflowRuns(runs.runs);
      setWorkflowRootPath(list.root);
      setWorkflowSource(list.source);
    } catch (error) {
      setWorkflowError((error as Error).message);
      setWorkflows([]);
      setWorkflowRuns([]);
    } finally {
      setWorkflowLoading(false);
    }
  }, []);

  const openWorkflow = useCallback(
    (slug: string, title: string) => {
      if (!currentId) return;
      focusTab({
        id: `workflow:${currentId}:${slug}`,
        kind: "workflow",
        title,
        ref: slug,
      });
    },
    [currentId, focusTab],
  );

  const openWorkflowDocs = useCallback(() => {
    if (!currentId) return;
    focusTab({
      id: `workflow-docs:${currentId}`,
      kind: "workflow-docs",
      title: "Workflow Docs",
    });
  }, [currentId, focusTab]);

  const openCronDocs = useCallback(() => {
    if (!currentId) return;
    focusTab({
      id: `cron-docs:${currentId}`,
      kind: "cron-docs",
      title: "Cron Docs",
    });
  }, [currentId, focusTab]);

  // Menu API: buka tab request (key stabil lewat apiTabKey).
  const openApiRequest = useCallback(
    (collectionId: string, slug: string, title?: string) => {
      if (!currentId) return;
      focusTab({
        id: apiTabKey(currentId, collectionId, slug),
        kind: "api",
        title: title ?? slug,
        ref: slug,
        apiCollectionId: collectionId,
        apiSlug: slug,
      });
    },
    [currentId, focusTab],
  );

  const createWorkflow = useCallback(async () => {
    if (!currentId) return;
    const existing = new Set(workflows.map((workflow) => workflow.slug));
    let slug = "new-workflow";
    let index = 2;
    while (existing.has(slug)) slug = `new-workflow-${index++}`;
    try {
      const result = await api.createWorkflow(currentId, { name: slug });
      await loadWorkflows(currentId);
      openWorkflow(result.workflow.slug, result.workflow.name);
    } catch (error) {
      setWorkflowError((error as Error).message);
    }
  }, [currentId, workflows, loadWorkflows, openWorkflow]);

  const stageGit = useCallback(
    async (paths: string[]) => {
      if (!currentId) return;
      await api.gitStage(currentId, paths);
      await loadGit(currentId);
    },
    [currentId, loadGit],
  );

  const unstageGit = useCallback(
    async (paths: string[]) => {
      if (!currentId) return;
      await api.gitUnstage(currentId, paths);
      await loadGit(currentId);
    },
    [currentId, loadGit],
  );

  const commitGit = useCallback(
    async (message: string) => {
      if (!currentId) return;
      await api.gitCommit(currentId, message);
      await loadGit(currentId);
    },
    [currentId, loadGit],
  );

  const checkoutGit = useCallback(
    async (branch: string) => {
      if (!currentId) return;
      await api.gitCheckout(currentId, branch);
      await loadGit(currentId);
    },
    [currentId, loadGit],
  );

  const applyGitStash = useCallback(
    async (index: number, pop = false) => {
      if (!currentId) return;
      await api.gitStashApply(currentId, { index, pop });
      await loadGit(currentId);
    },
    [currentId, loadGit],
  );

  const loadTickets = useCallback(async (id: string) => {
    setTicketsLoading(true);
    setTicketsError(undefined);
    try {
      const res = await api.listTickets(id);
      setTickets(res.tickets);
      setTicketsError(res.error);
    } catch (error) {
      setTicketsError((error as Error).message);
      setTickets([]);
    } finally {
      setTicketsLoading(false);
    }
  }, []);

  useEffect(() => {
    setActiveLspStatus({ status: "off" });
  }, [activeTabId]);

  // NEXT-13: pintasan didaftarkan di registry (`lib/keybindings.ts`), bukan
  // listener `keydown` sendiri — `Cmd/Ctrl+Shift+V` = toggle preview.
  useEffect(() =>
    registerCommandHandler("file.togglePreview", () => {
      const tab = tabs.find((item) => item.id === activeTabId);
      if (!tab || tab.kind !== "file") return;
      const path = tab.ref ?? tab.title;
      if (!/\.(md|markdown|mdx)$/i.test(path) && !isPreviewableHtml(path)) return;
      patchTab(tab.id, { preview: !tab.preview });
    }), [tabs, activeTabId, patchTab]);

  const openDocument = useCallback(
    async (
      pageId: string,
      title: string,
      source: DocumentSource = "docmost",
    ) => {
      if (!currentId) return;
      if (pageId.startsWith("space:")) return;
      setMenu("document");
      const id = `doc:${source}:${currentId}:${pageId}`;
      const existing = tabs.find((tab) => tab.id === id);
      if (existing && !existing.error) {
        setActiveTabId(id);
        return;
      }
      focusTab({
        id,
        kind: "document",
        title,
        ref: pageId,
        source,
        loading: true,
      });
      try {
        const res = await api.getDocument(currentId, pageId, source);
        patchTab(id, {
          content: res.document.content,
          title: res.document.title ?? title,
          loading: false,
        });
      } catch (error) {
        patchTab(id, { loading: false, error: (error as Error).message });
      }
    },
    [currentId, tabs, focusTab, patchTab, setActiveTabId, setMenu],
  );

  const openLocalDocument = useCallback(
    async (path: string, title: string) => {
      if (!currentId) return;
      setMenu("document");
      const id = `doclocal:${currentId}:${path}`;
      const existing = tabs.find(
        (tab) => tab.id === id || (tab.source === "local" && tab.ref === path),
      );
      if (existing && !existing.error) {
        setActiveTabId(existing.id);
        return;
      }
      focusTab({
        id,
        kind: "document",
        title,
        ref: path,
        source: "local",
        loading: true,
      });
      try {
        const res = await api.getLocalDocument(currentId, path);
        patchTab(id, {
          content: res.document.content,
          title: res.document.title,
          ref: res.document.path,
          syncStatus: res.document.syncStatus,
          pageId: res.document.pageId,
          syncTarget: res.document.syncTarget,
          loading: false,
        });
      } catch (error) {
        patchTab(id, { loading: false, error: (error as Error).message });
      }
    },
    [currentId, tabs, focusTab, patchTab],
  );

  const openFile = useCallback(
    async (
      path: string,
      reload = false,
      line?: number,
      keepMenu = false,
      preview?: boolean,
    ) => {
      if (!currentId) return;
      if (!keepMenu) setMenu("files");
      const id = `file:${currentId}:${path}`;
      const existing = tabs.find((tab) => tab.id === id);
      if (existing && !existing.error && !reload) {
        if (line) patchTab(id, { line });
        if (preview !== undefined) patchTab(id, { preview });
        setActiveTabId(id);
        return;
      }
      if (existing) {
        patchTab(id, {
          loading: true,
          error: undefined,
          line,
          ...(preview === undefined ? {} : { preview }),
        });
        setActiveTabId(id);
      } else {
        focusTab({
          id,
          kind: "file",
          title: path,
          ref: path,
          loading: true,
          line,
          preview: preview ?? false,
        }, keepMenu);
      }
      try {
        const res = await api.readFile(currentId, path);
        patchTab(id, {
          content: res.content,
          binary: res.binary,
          size: res.size,
          loading: false,
          line,
        });
      } catch (error) {
        patchTab(id, { loading: false, error: (error as Error).message });
      }
    },
    [currentId, tabs, focusTab, patchTab],
  );

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ReviewDetail | null>).detail;
      if (!detail) {
        setReview(null);
        setTabs((current) => current.filter((tab) => tab.kind !== "review"));
        setActiveTabId((current) =>
          current &&
            tabsRef.current.some((tab) =>
              tab.id === current && tab.kind === "review"
            )
            ? null
            : current
        );
        return;
      }
      setReview({ runId: detail.runId, changes: detail.changes });
      const id = `review:${detail.runId}`;
      setTabs((current) => {
        if (current.some((tab) => tab.kind === "review")) {
          return current.map((tab) =>
            tab.kind === "review"
              ? {
                ...tab,
                id,
                ref: detail.runId,
                title: `Review changes (${detail.changes.length})`,
              }
              : tab
          );
        }
        return [
          ...current,
          {
            id,
            kind: "review" as const,
            ref: detail.runId,
            title: `Review changes (${detail.changes.length})`,
          },
        ];
      });
      if (detail.focus !== false) setActiveTabId(id);
    };
    window.addEventListener(REVIEW_EVENT, handler);
    return () => window.removeEventListener(REVIEW_EVENT, handler);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const paths = (event as CustomEvent<{ paths: string[] }>).detail?.paths ??
        [];
      for (const path of paths.slice(0, 8)) void openFile(path, true);
    };
    window.addEventListener(CHANGES_APPLIED_EVENT, handler);
    return () => window.removeEventListener(CHANGES_APPLIED_EVENT, handler);
  }, [openFile]);

  const saveFile = useCallback(
    async (path: string, content: string) => {
      if (!currentId) return;
      // VSX-4: format on save (opsional). Gagal format = simpan apa adanya.
      const next = await formatContentForSave(path, content);
      await api.writeFile(currentId, path, next);
      patchTab(`file:${currentId}:${path}`, { content: next, dirty: false });
    },
    [currentId, patchTab],
  );

  // NEXT-13: `Cmd/Ctrl+P` (Quick Open) dan `Cmd/Ctrl+Shift+F` (Find workspace).
  // `Cmd/Ctrl+F` sendiri ditangani `lib/command-actions.ts` (`find.open`).
  useEffect(() => {
    const offQuickOpen = registerCommandHandler("quickOpen.open", () => {
      setQuickOpenOpen(true);
    });
    const offFindWorkspace = registerCommandHandler("find.workspace", () => {
      setMenu("find");
    });
    return () => {
      offQuickOpen();
      offFindWorkspace();
    };
  }, []);

  // NEXT-13: `Cmd/Ctrl+L` — tambah seleksi ke chat (lewat registry keybinding).
  useEffect(() =>
    registerCommandHandler("chat.addSelection", () => {
      if (shouldIgnoreAddToChatShortcut(document.activeElement)) return;
      const snap = readEditorSelection();
      if (!snap?.text) return;
      const tab = tabs.find((item) => item.id === activeTabId);
      const source = snap.sourceLabel ??
        (tab?.kind === "file" || tab?.kind === "document"
          ? tab.ref ?? tab.title
          : tab?.title);
      setAddToChatSelection(snap.text);
      setAddToChatSource(source);
      setAddToChatOpen(true);
    }), [tabs, activeTabId]);

  // NEXT-13: `Cmd/Ctrl+S` — simpan file aktif (lewat registry keybinding).
  useEffect(() =>
    registerCommandHandler("file.save", () => {
      const tab = tabs.find((item) => item.id === activeTabId);
      if (!tab || tab.kind !== "file" || tab.preview) return;
      if (!tab.dirty) return;
      void saveFile(tab.ref ?? tab.title, tab.content ?? "").catch(() => {});
    }), [tabs, activeTabId, saveFile]);

  const createDocument = useCallback(
    async (title: string, parentPageId?: string) => {
      if (!currentId) return;
      const source: DocumentSource =
        docSource === "notion" || docSource === "confluence" ||
          docSource === "docmost"
          ? docSource
          : "docmost";
      const { document } = await api.createDocument(currentId, {
        title,
        parentPageId,
        source,
      });
      await loadDocuments(currentId, source);
      await openDocument(document.id, document.title, source);
    },
    [currentId, docSource, loadDocuments, openDocument],
  );

  const changeDocSource = useCallback((source: PanelDocSource) => {
    setDocSource(source);
  }, []);

  useEffect(() => {
    if (docSource !== "local" && !enabledDocRemotes.includes(docSource)) {
      setDocSource("local");
    }
  }, [docSource, enabledDocRemotes]);

  const saveDocument = useCallback(
    async (
      pageId: string,
      payload: { title?: string; content: string },
      source: DocumentSource = "docmost",
    ) => {
      if (!currentId) return;
      const { document } = await api.updateDocument(
        currentId,
        pageId,
        payload,
        source,
      );
      patchTab(`doc:${source}:${currentId}:${pageId}`, {
        content: document.content,
        title: document.title ?? payload.title,
      });
      await loadDocuments(currentId, source);
    },
    [currentId, patchTab, loadDocuments],
  );

  const createLocalDocument = useCallback(
    async (title: string) => {
      if (!currentId) return;
      const { document } = await api.createLocalDocument(currentId, { title });
      await loadLocalDocuments(currentId);
      await openLocalDocument(document.path, document.title);
    },
    [currentId, loadLocalDocuments, openLocalDocument],
  );

  const generateTicketsFromDocument = useCallback(
    async (title: string, content: string) => {
      if (!currentId) throw new Error("Pilih project dulu.");
      const result = await api.generateTickets(currentId, { title, content });
      await loadTickets(currentId);
      return result;
    },
    [currentId, loadTickets],
  );

  const patchLocalDocTab = useCallback(
    (path: string, patch: Partial<EditorTab>) => {
      setTabs((current) =>
        current.map((tab) =>
          tab.kind === "document" && tab.source === "local" && tab.ref === path
            ? { ...tab, ...patch }
            : tab
        )
      );
    },
    [],
  );

  const saveLocalDocument = useCallback(
    async (path: string, payload: { title?: string; content: string }) => {
      if (!currentId) return;
      const { document } = await api.updateLocalDocument(currentId, {
        path,
        title: payload.title,
        content: payload.content,
      });
      patchLocalDocTab(path, {
        ref: document.path,
        title: document.title,
        content: document.content,
        syncStatus: document.syncStatus,
      });
      await loadLocalDocuments(currentId);
    },
    [currentId, patchLocalDocTab, loadLocalDocuments],
  );

  const syncLocalDocument = useCallback(
    async (path: string, target: DocumentSource = "docmost") => {
      if (!currentId) return;
      const { document } = await api.syncLocalDocument(currentId, path, target);
      patchLocalDocTab(path, {
        ref: document.path,
        title: document.title,
        syncStatus: document.syncStatus,
        pageId: document.pageId,
        syncTarget: document.syncTarget,
      });
      await loadLocalDocuments(currentId);
    },
    [currentId, patchLocalDocTab, loadLocalDocuments],
  );

  useEffect(() => {
    loadProjects().catch(console.error);
    loadLlmProviders().catch(console.error);
    loadRoles().catch(console.error);
    loadAutomationSettings().catch(console.error);
  }, [loadProjects, loadLlmProviders, loadRoles, loadAutomationSettings]);

  useEffect(() => {
    if (!currentId) return;
    try {
      localStorage.setItem(ACTIVE_PROJECT_KEY, currentId);
    } catch {
      // ignore storage errors
    }
  }, [currentId]);

  useEffect(() => {
    if (!currentId) return;
    setAddingProvider(false);
    setAssigneeFilter("all");
    setDetailOpen(false);
    setDetailTicket(null);
    setCreateTicketOpen(false);
    setSettingsSection("workspace");
    setLocalDocs([]);
    setLocalDocsConfigured(false);
    setLocalDocsError(undefined);
    setGitStatusData(null);
    setGitBranchList([]);
    setGitRemoteList([]);
    setGitStashList([]);
    setGitCommits([]);
    setGitError(undefined);
    const workspaceTab: EditorTab = {
      id: `workspace:${currentId}`,
      kind: "workspace",
      title: "Workspace",
    };
    setTabs([workspaceTab]);
    setActiveTabId(workspaceTab.id);
    setMenu("workspace");
    loadDetail(currentId).catch(console.error);
  }, [currentId, loadDetail]);

  useEffect(() => {
    if (!currentId) return;
    if (menu === "document") {
      if (docSource !== "local") {
        loadDocuments(currentId, docSource).catch(console.error);
      }
      loadLocalDocuments(currentId).catch(console.error);
    }
    if (menu === "ticket") loadTickets(currentId).catch(console.error);
    if (menu === "git" || menu === "files") {
      loadGit(currentId).catch(console.error);
    }
    if (menu === "workflow" || menu === "cron") {
      loadWorkflows(currentId).catch(console.error);
    }
  }, [
    menu,
    currentId,
    docSource,
    loadDocuments,
    loadLocalDocuments,
    loadTickets,
    loadGit,
    loadWorkflows,
  ]);

  useEffect(() => {
    if (menu === "settings" && !currentId) setMenu("workspace");
    if (menu === "files" && (!currentId || !hasWorkspace)) setMenu("workspace");
  }, [menu, currentId, hasWorkspace]);

  useEventSubscription("*", (event) => {
    if (event.type === "hello") return;
    if (event.type.startsWith("workflow.step.") || event.type === "chat.step") {
      return;
    }
    setActivity((current) =>
      [event as unknown as ActivityEvent, ...current].slice(0, 50)
    );
  });

  const onMenuChange = (next: Menu) => {
    if (next !== "terminal") setAsideCollapsed(false);
    if (next === "global") openSingleton("global", "Global Settings");
    else if (next === "workspace") openSingleton("workspace", "Workspace");
    else if (next === "ticket") openSingleton("ticket", "Ticket Board");
    else if (next === "terminal") {
      setTerminalOpen((value) => !value);
      return;
    } else if (next === "git") openSingleton("git", "Git");
    else if (next === "api") openSingleton("api", "API");
    else if (next === "find") setMenu("find");
    else if (next === "sessions") openSingleton("sessions", "Sessions");
    else if (next === "workflow") openSingleton("workflow", "Workflows");
    else if (next === "cron") openSingleton("cron", "Cron");
    else if (next === "tests") openSingleton("tests", "Tests");
    else if (next === "settings") openSingleton("settings", "Project Settings");
    else setMenu(next);
  };

  const selectTab = (id: string) => {
    const tab = tabs.find((item) => item.id === id);
    setActiveTabId(id);
    if (tab) setMenu(PANEL_FOR_KIND[tab.kind]);
  };

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_WIDTH_KEY, String(panelWidth));
    } catch {
      // ignore
    }
  }, [panelWidth]);

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelWidth;
    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.min(
        PANEL_MAX_WIDTH,
        Math.max(PANEL_MIN_WIDTH, startWidth + (moveEvent.clientX - startX)),
      );
      setPanelWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const createProject = async (
    input: { name: string; workspacePath?: string },
  ) => {
    const { project } = await api.createProject(input);
    setProjects((current) => [project, ...current]);
    setCurrentId(project.id);
  };

  const renameProject = async (id: string, name: string) => {
    const { project } = await api.updateProject(id, { name });
    setProjects((current) =>
      current.map((item) => (item.id === id ? project : item))
    );
  };

  const removeProject = async (id: string) => {
    await api.deleteProject(id);
    setProjects((current) => {
      const next = current.filter((project) => project.id !== id);
      if (currentId === id) {
        setCurrentId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const saveIntegration = async (payload: IntegrationPayload) => {
    if (!currentId) return;
    await api.saveIntegration(currentId, payload);
    await loadDetail(currentId);
  };

  const testIntegration = async (
    payload: IntegrationPayload,
  ): Promise<TestResult> =>
    (await api.testIntegration(payload, currentId ?? undefined)).result;

  const testLlm = async (
    payload: LlmProviderPayload,
    providerId?: string,
  ): Promise<TestResult> =>
    (
      await api.testRaw({
        kind: "llm",
        mode: payload.mode,
        config: {
          ...(payload.baseUrl?.trim()
            ? { baseUrl: payload.baseUrl.trim() }
            : {}),
          provider: payload.provider,
          model: payload.model ?? "",
          ...(payload.apiKey?.trim() ? { apiKey: payload.apiKey } : {}),
          ...(providerId ? { providerId } : {}),
          ...(payload.config?.command?.trim()
            ? { command: payload.config.command.trim() }
            : {}),
        },
      })
    ).result;

  const saveRole = async (
    id: string | null,
    payload: {
      name: string;
      description?: string;
      persona: string;
      providerId?: string;
    },
  ) => {
    if (id) await api.updateRole(id, payload);
    else await api.createRole(payload);
    setAddingRole(false);
    await loadRoles();
  };

  const deleteRole = async (id: string) => {
    await api.deleteRole(id);
    await loadRoles();
  };

  const saveLlm = async (id: string | null, payload: LlmProviderPayload) => {
    if (id) await api.updateLlm(id, payload);
    else await api.createLlm(payload);
    setAddingProvider(false);
    await loadLlmProviders();
  };

  const deleteLlm = async (id: string) => {
    await api.deleteLlm(id);
    await loadLlmProviders();
  };

  const ticketSyncProviders = useMemo(() => {
    const kinds = new Set(
      (detail?.integrations ?? []).map((item) => item.kind),
    );
    const providers: Array<"jira" | "clickup" | "linear"> = [];
    if (kinds.has("jira")) providers.push("jira");
    if (kinds.has("clickup")) providers.push("clickup");
    if (kinds.has("linear")) providers.push("linear");
    return providers;
  }, [detail]);

  const moveTicket = async (key: string, from: string, to: string) => {
    if (!currentId) return;
    const ticket = tickets.find((item) => item.key === key);
    if (ticket?.source === "local" && ticket.localId) {
      await api.updateLocalTicket(currentId, ticket.localId, { status: to });
    } else {
      const source = ticket?.source === "clickup" || ticket?.source === "jira" ||
          ticket?.source === "linear"
        ? ticket.source
        : undefined;
      await api.transitionTicket(currentId, key, to, source);
    }
    await loadTickets(currentId);

    if (!isTodoToInProgress(from, to) || llmProviders.length === 0) return;
    try {
      const settings = await api.getAutomationSettings();
      setAutoBuildOnInProgress(settings.autoBuildOnInProgress);
      if (!settings.autoBuildOnInProgress) return;
    } catch {
      if (!autoBuildOnInProgress) return;
    }

    let description = ticket?.description?.trim() || undefined;
    if (!description) {
      try {
        const source = ticket?.source === "clickup" || ticket?.source === "jira" ||
            ticket?.source === "linear"
          ? ticket.source
          : undefined;
        const detail = await api.getTicket(currentId, key, source);
        description = detail.ticket.description?.trim() || undefined;
      } catch {
        // continue with summary only
      }
    }

    setChatOpen(true);
    dispatchAutoBuild({
      projectId: currentId,
      key,
      summary: ticket?.summary ?? key,
      description,
    });
  };

  const updateWorkspace = async (path: string, documentPath?: string) => {
    if (!currentId) return;
    const { project } = await api.updateProject(currentId, {
      workspacePath: path,
      documentPath,
    });
    setProjects((current) =>
      current.map((p) => (p.id === project.id ? project : p))
    );
    await loadDetail(currentId);
    await loadLocalDocuments(currentId);
  };

  const cloneRepository = async (input: {
    url: string;
    protocol: "https" | "ssh";
  }) => {
    if (!currentId) throw new Error("Belum ada project.");
    const { project } = await api.gitClone(currentId, input);
    setProjects((current) =>
      current.map((p) => (p.id === project.id ? project : p))
    );
    await loadDetail(currentId);
    await loadLocalDocuments(currentId);
    return project;
  };

  // NEXT-13 (LOCAL-F7E518): handler aksi shell untuk Command Palette +
  // registry keybinding. Aksi yang tidak butuh state shell ada di
  // `lib/command-actions.ts`; yang di sini butuh tab/project/tiket milik shell.
  useEffect(() => {
    const disposers = [
      registerCommandHandler("project.switch", (args) => {
        const id = typeof args?.projectId === "string" ? args.projectId : "";
        if (id) setCurrentId(id);
      }),
      registerCommandHandler("workflow.run", async (args) => {
        const slug = typeof args?.slug === "string" ? args.slug : "";
        if (!currentId || !slug) return;
        await api.runWorkflow(currentId, slug);
        await loadWorkflows(currentId);
      }),
      registerCommandHandler("document.format", async () => {
        const tab = tabs.find((item) => item.id === activeTabId);
        if (!tab || tab.kind !== "file") return;
        await formatActiveEditor(tab.ref ?? tab.title);
      }),
      registerCommandHandler("document.sync", async () => {
        const tab = tabs.find((item) => item.id === activeTabId);
        if (!currentId || !tab) return;
        if (tab.kind !== "document" || tab.source !== "local" || !tab.ref) return;
        await syncLocalDocument(tab.ref, enabledDocRemotes[0] ?? "docmost");
      }),
      registerCommandHandler("ticket.sync", async () => {
        if (!currentId) return;
        const provider = ticketSyncProviders[0];
        if (!provider) return;
        const pending = tickets.filter((item) =>
          item.source === "local" && item.localId && item.syncStatus !== "synced"
        );
        for (const ticket of pending) {
          if (!ticket.localId) continue;
          await api.syncLocalTicket(currentId, ticket.localId, provider);
        }
        await loadTickets(currentId);
      }),
    ];
    return () => disposers.forEach((dispose) => dispose());
  }, [
    currentId,
    tabs,
    activeTabId,
    enabledDocRemotes,
    ticketSyncProviders,
    tickets,
    loadTickets,
    loadWorkflows,
    syncLocalDocument,
  ]);

  const renderTab = (tab: EditorTab) => {
    switch (tab.kind) {
      case "workspace":
        return detail
          ? (
            <WorkspaceOverview
              detail={detail}
              onOpenSettings={() => {
                setSettingsSection("workspace");
                openSingleton("settings", "Project Settings");
              }}
            />
          )
          : <Empty text="Pilih atau buat project di panel kiri." />;
      case "ticket":
        return (
          <TicketTab
            hasProject={!!currentId}
            loading={ticketsLoading}
            error={ticketsError}
            tickets={tickets}
            visibleTickets={visibleTickets}
            assigneeFilter={assigneeFilter}
            boardKey={`${currentId}:${assigneeFilter}`}
            onMove={moveTicket}
            onOpenDetail={(ticket) => {
              setDetailTicket(ticket);
              setDetailOpen(true);
            }}
            onError={setTicketsError}
          />
        );
      case "settings":
        return (
          <SettingsTab
            section={settingsSection}
            detail={detail}
            activity={activity}
            onSaveIntegration={saveIntegration}
            onTestIntegration={testIntegration}
            onUpdateWorkspace={updateWorkspace}
            onCloneRepository={cloneRepository}
          />
        );
      case "global":
        return (
          <div className="h-full overflow-y-auto p-6">
            <GlobalSettingsView
              section={globalSection}
              projectId={currentId}
              llmProviders={llmProviders}
              addingProvider={addingProvider}
              onAddProvider={setAddingProvider}
              onTestLlm={testLlm}
              onSaveLlm={saveLlm}
              onDeleteLlm={deleteLlm}
              roles={roles}
              addingRole={addingRole}
              onAddRole={setAddingRole}
              onSaveRole={saveRole}
              onDeleteRole={deleteRole}
            />
          </div>
        );
      case "document":
        return (
          <DocumentTab
            key={tab.id}
            tab={tab}
            syncTargets={enabledDocRemotes}
            onSave={saveDocument}
            onSaveLocal={saveLocalDocument}
            onSyncLocal={syncLocalDocument}
            onGenerateTickets={generateTicketsFromDocument}
            onOpenTickets={() => openSingleton("ticket", "Ticket Board")}
          />
        );
      case "workflow-docs":
        return <WorkflowDocsTab />;
      case "cron-docs":
        return <CronDocsTab />;
      case "tests":
        return <TestsPanel projectId={currentId} />;
      case "cron":
        return (
          <CronTab
            projectId={currentId}
            workflows={workflows}
            loading={workflowLoading}
            error={workflowError}
            onRefresh={() => currentId && void loadWorkflows(currentId)}
            onOpenWorkflow={openWorkflow}
            onScheduleChanged={() => currentId && void loadWorkflows(currentId)}
          />
        );
      case "workflow":
        return (
          <Suspense
            fallback={<Skeleton className="h-full w-full rounded-none" />}
          >
            <WorkflowTabComponent
              projectId={currentId}
              slug={tab.ref ?? null}
              providers={llmProviders}
              onSaved={() => currentId && loadWorkflows(currentId)}
              onDeleted={() => {
                closeTab(tab.id);
                if (currentId) loadWorkflows(currentId).catch(console.error);
              }}
            />
          </Suspense>
        );
      case "api":
        return (
          <Suspense
            fallback={<Skeleton className="h-full w-full rounded-none" />}
          >
            <ApiRequestTab
              projectId={currentId}
              collectionId={tab.apiCollectionId ?? null}
              slug={tab.apiSlug ?? tab.ref ?? null}
            />
          </Suspense>
        );
      case "sessions":
        return (
          <SessionsTab
            projectId={currentId}
            onProjectChange={setCurrentId}
          />
        );
      case "git":
        return (
          <GitTab
            projectId={currentId}
            status={gitStatusData}
            branches={gitBranchList}
            commits={gitCommits}
            loading={gitLoading}
            error={gitError}
            onRefresh={() => (currentId
              ? loadGit(currentId)
              : Promise.resolve())}
            onStage={stageGit}
            onUnstage={unstageGit}
            onCommit={commitGit}
          />
        );
      case "review":
        return review
          ? <ReviewTab runId={review.runId} changes={review.changes} />
          : <Empty text="Tidak ada perubahan yang menunggu review." />;
      case "file":
        // PREVIEW: .html/.htm bisa tampil sebagai browser, bukan hanya Monaco.
        if (tab.preview && isPreviewableHtml(tab.ref ?? tab.title)) {
          return (
            <Suspense
              fallback={<Skeleton className="h-full w-full rounded-none" />}
            >
              <HtmlPreviewTab
                key={tab.id}
                projectId={currentId}
                path={tab.ref ?? tab.title}
                onToggleSource={() => patchTab(tab.id, { preview: false })}
              />
            </Suspense>
          );
        }
        return (
          <FileTab
            key={tab.id}
            tab={tab}
            projectId={currentId}
            workspacePath={detail?.project.workspace_path ?? null}
            onChange={(content) => patchTab(tab.id, { content, dirty: true })}
            onSave={() => saveFile(tab.ref ?? tab.title, tab.content ?? "")}
            onTogglePreview={() => patchTab(tab.id, { preview: !tab.preview })}
            onReloadFromDisk={() => openFile(tab.ref ?? tab.title, true)}
            onDismissConflict={() => patchTab(tab.id, { conflict: false })}
            onLspStatus={setActiveLspStatus}
          />
        );
    }
  };

  return (
    <div className="flex h-full flex-col">
      <RightRail
        chatOpen={chatOpen}
        onToggleChat={() => setChatOpen((open) => !open)}
        projectName={detail?.project.name}
        workspace={detail?.project.workspace_path}
        asideCollapsed={asideCollapsed}
        onToggleSidebar={() => setAsideCollapsed((value) => !value)}
        onOpenSettings={() => onMenuChange("global")}
      />
      <div className="flex min-h-0 flex-1">
        <ActivityBar
          active={menu}
          hasProject={!!currentId}
          hasWorkspace={hasWorkspace}
          terminalOpen={terminalOpen}
          onChange={onMenuChange}
        />

        {!asideCollapsed &&
          (menu === "workspace" ||
            menu === "files" ||
            menu === "find" ||
            menu === "sessions" ||
            menu === "document" ||
            menu === "settings" ||
            menu === "ticket" ||
            menu === "git" ||
            menu === "workflow" ||
            menu === "api" ||
            menu === "cron" ||
            menu === "global") &&
          (
            <aside
              data-app-aside
              style={{ width: panelWidth }}
              className="relative flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-border/50 bg-[var(--sidebar)]/70 backdrop-blur-xl"
            >
              {menu === "workspace" && (
                <WorkspacePanel
                  projects={projects}
                  currentId={currentId}
                  onSelect={setCurrentId}
                  onCreate={createProject}
                  onRename={renameProject}
                  onDelete={removeProject}
                />
              )}
              {menu === "files" && (
                <FileTreePanel
                  projectId={currentId}
                  selectedPath={activeTab?.kind === "file"
                    ? activeTab.ref ?? null
                    : null}
                  gitStatus={gitStatusData}
                  onOpenFile={openFile}
                  onPreviewFile={(path) => {
                    void openFile(path, true, undefined, false, true);
                  }}
                  onWorkspaceChange={() => {
                    if (currentId) loadGit(currentId).catch(console.error);
                  }}
                />
              )}
              {menu === "find" && (
                <FindTab
                  projectId={currentId}
                  onOpenFile={(path, line) => {
                    void openFile(path, false, line, true);
                  }}
                />
              )}
              {menu === "sessions" && (
                <SessionsPanel projectId={currentId} />
              )}
              {menu === "settings" && (
                <SettingsPanel
                  section={settingsSection}
                  onSelect={setSettingsSection}
                />
              )}
              {menu === "global" && (
                <GlobalSettingsPanel
                  section={globalSection}
                  onSelect={setGlobalSection}
                />
              )}
              {menu === "api" && (
                <ApiPanel
                  projectId={currentId}
                  onOpenRequest={openApiRequest}
                />
              )}
              {menu === "workflow" && (
                <WorkflowPanel
                  workflows={workflows}
                  runs={workflowRuns}
                  root={workflowRootPath}
                  source={workflowSource}
                  loading={workflowLoading}
                  error={workflowError}
                  onRefresh={() => currentId && void loadWorkflows(currentId)}
                  onCreate={() => setWorkflowGalleryOpen(true)}
                  onOpenDocs={openWorkflowDocs}
                  onSelect={openWorkflow}
                  onOpenRun={openWorkflow}
                />
              )}
              {menu === "cron" && (
                <CronPanel
                  workflows={workflows}
                  loading={workflowLoading}
                  error={workflowError}
                  onRefresh={() => currentId && void loadWorkflows(currentId)}
                  onOpenDocs={openCronDocs}
                  onSelect={openWorkflow}
                />
              )}
              {menu === "git" && (
                <GitPanel
                  status={gitStatusData}
                  branches={gitBranchList}
                  remotes={gitRemoteList}
                  stashes={gitStashList}
                  loading={gitLoading}
                  error={gitError}
                  onRefresh={() => currentId && loadGit(currentId)}
                  onCheckout={(branch) => void checkoutGit(branch)}
                  onApplyStash={(index, pop) => void applyGitStash(index, pop)}
                />
              )}
              {menu === "ticket" && (
                <TicketPanel
                  count={tickets.length}
                  loading={ticketsLoading}
                  providers={ticketSyncProviders}
                  assignees={assignees}
                  hasUnassigned={hasUnassigned}
                  assigneeFilter={assigneeFilter}
                  onFilter={setAssigneeFilter}
                  onRefresh={() => currentId && loadTickets(currentId)}
                  onCreate={() => setCreateTicketOpen(true)}
                  canCreate={!!currentId}
                />
              )}
              {menu === "document" && (
                <DocumentPanel
                  projectId={currentId}
                  source={docSource}
                  onSourceChange={changeDocSource}
                  enabledRemotes={enabledDocRemotes}
                  remote={{
                    loading: docsLoading,
                    configured: docsConfigured,
                    error: docsError,
                    debug: docsDebug,
                    documents: docs,
                  }}
                  selectedId={activeTab?.kind === "document"
                    ? activeTab.ref ?? null
                    : null}
                  onSelect={openDocument}
                  onRefresh={() =>
                    currentId && docSource !== "local" &&
                    loadDocuments(currentId, docSource)}
                  onCreate={createDocument}
                  localDocuments={localDocs}
                  localConfigured={localDocsConfigured}
                  localLoading={localDocsLoading}
                  localError={localDocsError}
                  onSelectLocal={openLocalDocument}
                  onRefreshLocal={() =>
                    currentId && loadLocalDocuments(currentId)}
                  onCreateLocal={createLocalDocument}
                />
              )}
              <div
                onMouseDown={startResize}
                role="separator"
                aria-orientation="vertical"
                className="hover:bg-primary/40 absolute inset-y-0 right-0 w-1 cursor-col-resize transition-colors"
              />
            </aside>
          )}

        <main className="flex min-w-0 flex-1 flex-col">
          <TabWorkspace
            workspace={tabWorkspace}
            renderTab={renderTab}
            fallback={<Empty text="Buka menu dari activity bar di kiri." />}
          />
          <TerminalPanel
            projectId={currentId}
            open={terminalOpen}
            onClose={() => setTerminalOpen(false)}
          />
        </main>

        <ChatSidebar
          projectId={currentId}
          providers={llmProviders}
          roles={roles}
          onClose={() => setChatOpen(false)}
          onTicketsChanged={() => currentId && loadTickets(currentId)}
          hidden={!chatOpen}
        />
      </div>

      <StatusBar
        projectName={detail?.project.name}
        workspacePath={detail?.project.workspace_path}
        activeTitle={activeTab?.title}
        branch={gitStatusData?.branch}
        lspStatus={activeTab?.kind === "file" ? activeLspStatus : undefined}
        lspLanguage={activeTab?.kind === "file"
          ? activeFileLanguage
          : undefined}
      />

      <TicketDetailDialog
        projectId={currentId}
        ticketKey={detailTicket?.key ?? null}
        localId={detailTicket?.localId}
        ticketSource={detailTicket?.source}
        syncProviders={ticketSyncProviders}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onChanged={() => currentId && loadTickets(currentId)}
      />

      <TicketCreateDialog
        projectId={currentId}
        open={createTicketOpen}
        onOpenChange={setCreateTicketOpen}
        onCreated={() => currentId && loadTickets(currentId)}
      />

      <WorkflowTemplateGallery
        projectId={currentId}
        open={workflowGalleryOpen}
        existingSlugs={workflows.map((workflow) => workflow.slug)}
        onOpenChange={setWorkflowGalleryOpen}
        onCreated={(slug, name) => {
          if (!currentId) return;
          loadWorkflows(currentId).catch(console.error);
          openWorkflow(slug, name);
        }}
        onCreateBlank={() => void createWorkflow()}
      />

      <QuickOpen
        open={quickOpenOpen}
        projectId={currentId}
        onOpenChange={setQuickOpenOpen}
        onOpenFile={(path) => {
          void openFile(path);
        }}
      />

      <AddToChatDialog
        open={addToChatOpen}
        selection={addToChatSelection}
        sourceLabel={addToChatSource}
        onOpenChange={setAddToChatOpen}
      />
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <EmptyState>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Inbox />
        </EmptyMedia>
        <EmptyTitle>Kosong</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </EmptyState>
  );
}

function WorkspaceOverview({
  detail,
  onOpenSettings,
}: {
  detail: ProjectDetail;
  onOpenSettings: () => void;
}) {
  const { project, integrations } = detail;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-sm font-semibold">{project.name}</h1>
        <p className="text-xs text-muted-foreground">
          Workspace: {project.workspace_path ?? "—"}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Integrations" value={integrations.length} />
        <StatCard label="Workspace" value={project.workspace_path ? 1 : 0} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xs">Mulai dari sini</CardTitle>
          <CardDescription>
            Set workspace folder di{" "}
            <span className="font-medium">Settings → Workspace</span> agar menu
            {" "}
            <span className="font-medium">Explorer</span> aktif.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button size="sm" onClick={onOpenSettings}>
            Buka Settings
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl">{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}

function lspBadgeLabel(status: LspStatusEvent["status"]): string {
  switch (status) {
    case "connecting":
      return "Connecting…";
    case "ready":
      return "Ready";
    case "error":
      return "Error";
    default:
      return "Off";
  }
}

function FileTab({
  tab,
  projectId,
  workspacePath,
  onChange,
  onSave,
  onTogglePreview,
  onReloadFromDisk,
  onDismissConflict,
  onLspStatus,
}: {
  tab: EditorTab;
  projectId: string | null;
  workspacePath: string | null;
  onChange: (content: string) => void;
  onSave: () => Promise<void>;
  onTogglePreview: () => void;
  /** VSX-3: muat ulang isi file dari disk (banner konflik). */
  onReloadFromDisk: () => void;
  /** VSX-3: biarkan isi editor apa adanya, tutup banner konflik. */
  onDismissConflict: () => void;
  onLspStatus?: (event: LspStatusEvent) => void;
}) {
  const { resolvedEditorTheme } = useTheme();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();
  const [lspConfig, setLspConfig] = useState<MonacoLspConfig | undefined>();
  const [lspStatus, setLspStatus] = useState<LspStatusEvent>({ status: "off" });
  const path = tab.ref ?? tab.title;
  const isMarkdown = /\.(md|markdown|mdx)$/i.test(path);
  const isHtmlPreview = isPreviewableHtml(path);
  const onLspStatusRef = useRef(onLspStatus);
  onLspStatusRef.current = onLspStatus;

  const reportLspStatus = useCallback((event: LspStatusEvent) => {
    setLspStatus(event);
    onLspStatusRef.current?.(event);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const language = languageForPath(path);

    const refresh = () => {
      if (!projectId || !workspacePath) {
        setLspConfig(undefined);
        reportLspStatus({ status: "off" });
        return;
      }
      api
        .getLspSettings()
        .then((res) => {
          if (cancelled) return;
          const server = res.settings.enabled
            ? res.settings.servers.find((item) =>
              item.enabled &&
              item.languages.some((lang) =>
                lang.toLowerCase() === language.toLowerCase()
              )
            )
            : undefined;
          if (!server) {
            setLspConfig(undefined);
            reportLspStatus({ status: "off" });
            return;
          }
          const next = {
            projectId,
            workspacePath,
            absolutePath: normalizeWorkspacePath(workspacePath, path),
            initializationOptions: server.initializationOptions,
          };
          setLspConfig((current) => {
            if (
              current &&
              current.projectId === next.projectId &&
              current.workspacePath === next.workspacePath &&
              current.absolutePath === next.absolutePath &&
              JSON.stringify(current.initializationOptions ?? null) ===
                JSON.stringify(next.initializationOptions ?? null)
            ) {
              return current;
            }
            return next;
          });
        })
        .catch(() => {
          if (!cancelled) {
            setLspConfig(undefined);
            reportLspStatus({ status: "off" });
          }
        });
    };

    refresh();
    const onSettingsChanged = () => refresh();
    window.addEventListener(LSP_SETTINGS_CHANGED_EVENT, onSettingsChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(LSP_SETTINGS_CHANGED_EVENT, onSettingsChanged);
    };
  }, [projectId, workspacePath, path, reportLspStatus]);

  if (tab.loading) return <Skeleton className="h-full w-full rounded-none" />;
  if (tab.error) {
    return <p className="p-6 text-xs text-destructive">{tab.error}</p>;
  }
  if (tab.binary) {
    return (
      <p className="p-6 text-xs text-muted-foreground">
        File biner (tidak ditampilkan).
      </p>
    );
  }

  const save = async () => {
    setSaving(true);
    setSaveError(undefined);
    try {
      await onSave();
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-xs text-muted-foreground">
            {path}
          </span>
          {isHtmlPreview
            ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-xs"
                onClick={onTogglePreview}
                title="Preview di browser (Cmd/Ctrl+Shift+V)"
              >
                {tab.preview ? <Code2 /> : <Eye />}
                {tab.preview ? "Source" : "Preview"}
              </Button>
            )
            : null}
          {tab.dirty
            ? (
              <span
                className="size-1.5 shrink-0 rounded-full bg-primary"
                title="Belum disimpan"
              />
            )
            : null}
          {lspConfig
            ? (
              <Badge
                variant={lspStatus.status === "ready"
                  ? "success"
                  : lspStatus.status === "error"
                  ? "destructive"
                  : "outline"}
                className="size-5 justify-center p-0"
                title={[
                  `LSP ${lspBadgeLabel(lspStatus.status)}`,
                  lspStatus.status === "error" ? lspStatus.message : undefined,
                ].filter(Boolean).join(": ")}
                aria-label={`LSP ${lspBadgeLabel(lspStatus.status)}`}
              >
                <Braces className="size-3" aria-hidden />
              </Badge>
            )
            : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {saveError
            ? <span className="text-xs text-destructive">{saveError}</span>
            : null}
          {isMarkdown
            ? (
              <Button
                size="sm"
                variant="outline"
                onClick={onTogglePreview}
                title="Cmd/Ctrl+Shift+V"
                data-icon="inline-start"
              >
                {tab.preview ? <Code2 /> : <Eye />}
                {tab.preview ? "Kode" : "Preview"}
              </Button>
            )
            : null}
          {!tab.preview
            ? (
              <Button
                size="sm"
                onClick={save}
                disabled={saving || !tab.dirty}
                title="Cmd/Ctrl+S"
                data-icon="inline-start"
              >
                {saving ? <Spinner /> : <Save />}
                Simpan
              </Button>
            )
            : null}
        </div>
      </div>
      {tab.conflict
        ? (
          <div
            role="status"
            className="flex items-center justify-between gap-2 border-b bg-amber-500/10 px-4 py-1.5 text-xs"
          >
            <span>File berubah di disk. Perubahan Anda belum ditimpa.</span>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="sm" variant="outline" onClick={onReloadFromDisk}>
                Muat ulang
              </Button>
              <Button size="sm" variant="ghost" onClick={onDismissConflict}>
                Biarkan
              </Button>
            </div>
          </div>
        )
        : null}
      <div className="min-h-0 flex-1">
        {tab.preview
          ? (
            <Suspense
              fallback={
                <div className="flex flex-col gap-2 px-8 py-6">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                </div>
              }
            >
              <SearchableMarkdown content={tab.content || "_(kosong)_"} />
            </Suspense>
          )
          : (
            <Suspense
              fallback={<Skeleton className="h-full w-full rounded-none" />}
            >
              <MonacoViewer
                path={path}
                content={tab.content ?? ""}
                theme={resolvedEditorTheme}
                readOnly={false}
                onChange={onChange}
                lsp={lspConfig}
                onLspStatus={reportLspStatus}
                line={tab.line}
              />
            </Suspense>
          )}
      </div>
    </div>
  );
}

function DocumentTab({
  tab,
  syncTargets,
  onSave,
  onSaveLocal,
  onSyncLocal,
  onGenerateTickets,
  onOpenTickets,
}: {
  tab: EditorTab;
  syncTargets: DocumentSource[];
  onSave: (
    pageId: string,
    payload: { title?: string; content: string },
    source?: DocumentSource,
  ) => Promise<void>;
  onSaveLocal: (
    path: string,
    payload: { title?: string; content: string },
  ) => Promise<void>;
  onSyncLocal: (path: string, target?: DocumentSource) => Promise<void>;
  onGenerateTickets: (
    title: string,
    content: string,
  ) => Promise<{ tickets: CreatedTicket[]; message: string }>;
  onOpenTickets: () => void;
}) {
  const { resolvedEditorTheme } = useTheme();
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(tab.title);
  const [draftContent, setDraftContent] = useState(tab.content ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | undefined>();
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | undefined>();
  const [generated, setGenerated] = useState<CreatedTicket[] | null>(null);

  const docRef = tab.ref ?? "";
  const isLocal = tab.source === "local";
  const remoteSource: DocumentSource =
    tab.source === "notion" || tab.source === "confluence" ||
      tab.source === "docmost"
      ? tab.source
      : "docmost";
  const canEdit = isLocal || tab.source === "docmost" ||
    tab.source === "notion" ||
    tab.source === "confluence" || !tab.source;
  const defaultSyncTarget: DocumentSource =
    tab.syncTarget && syncTargets.includes(tab.syncTarget)
      ? tab.syncTarget
      : syncTargets[0] ?? "docmost";

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const payload = {
        title: draftTitle.trim() || undefined,
        content: draftContent,
      };
      if (isLocal) await onSaveLocal(docRef, payload);
      else await onSave(docRef, payload, remoteSource);
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sync = async (target: DocumentSource = defaultSyncTarget) => {
    setSyncing(true);
    setSyncError(undefined);
    try {
      await onSyncLocal(docRef, target);
    } catch (e) {
      setSyncError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const generate = async () => {
    setGenerating(true);
    setGenerateError(undefined);
    setGenerated(null);
    try {
      const result = await onGenerateTickets(tab.title, tab.content ?? "");
      setGenerated(result.tickets);
    } catch (e) {
      setGenerateError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const cancel = () => {
    setEditing(false);
    setError(undefined);
    setDraftTitle(tab.title);
    setDraftContent(tab.content ?? "");
  };

  if (tab.loading) {
    return (
      <div className="flex flex-col gap-2 p-8">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    );
  }
  if (tab.error) {
    return <p className="p-8 text-xs text-destructive">{tab.error}</p>;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        {editing
          ? (
            <Input
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              placeholder="Judul dokumen"
              className="max-w-md"
            />
          )
          : (
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-xs font-semibold">{tab.title}</h1>
              {isLocal
                ? (
                  <Badge
                    variant={tab.syncStatus === "synced"
                      ? "secondary"
                      : tab.syncStatus === "error"
                      ? "destructive"
                      : "outline"}
                  >
                    {tab.syncStatus === "synced"
                      ? "Synced"
                      : tab.syncStatus === "error"
                      ? "Sync error"
                      : "Local"}
                  </Badge>
                )
                : null}
            </div>
          )}
        <div className="flex shrink-0 items-center gap-2">
          {error
            ? <span className="text-xs text-destructive">{error}</span>
            : null}
          {syncError
            ? <span className="text-xs text-destructive">{syncError}</span>
            : null}
          {!editing
            ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={generate}
                disabled={generating || !(tab.content ?? "").trim()}
                data-icon="inline-start"
                title="Buat tiket lokal dengan AI dari dokumen ini"
              >
                {generating ? <Spinner /> : <Sparkles />}
                Generate ticket
              </Button>
            )
            : null}
          {isLocal && !editing && syncTargets.length > 0
            ? (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => sync(defaultSyncTarget)}
                  disabled={syncing}
                  data-icon="inline-start"
                >
                  {syncing ? <Spinner /> : <Upload />}
                  {tab.syncStatus === "synced"
                    ? `Sync ulang (${defaultSyncTarget})`
                    : `Sync ke ${defaultSyncTarget}`}
                </Button>
                {syncTargets.length > 1
                  ? (
                    <Select
                      value={defaultSyncTarget}
                      onValueChange={(value) => {
                        if (value) void sync(value as DocumentSource);
                      }}
                      disabled={syncing}
                    >
                      <SelectTrigger size="sm" className="h-8 w-[8.5rem]">
                        <SelectValue placeholder="Target" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {syncTargets.map((target) => (
                            <SelectItem key={target} value={target}>
                              {target}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  )
                  : null}
              </div>
            )
            : null}
          {canEdit && editing
            ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={cancel}
                  disabled={busy}
                >
                  Batal
                </Button>
                <Button
                  size="sm"
                  onClick={save}
                  disabled={busy}
                  data-icon="inline-start"
                >
                  {busy ? <Spinner /> : <Save />}
                  Simpan
                </Button>
              </>
            )
            : null}
          {canEdit && !editing
            ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEditing(true)}
                data-icon="inline-start"
              >
                <Pencil />
                Edit
              </Button>
            )
            : null}
        </div>
      </div>

      {generateError
        ? (
          <p className="border-b px-4 py-2 text-xs text-destructive">
            {generateError}
          </p>
        )
        : null}
      {generated
        ? (
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs">
            {generated.length
              ? (
                <>
                  <span className="text-muted-foreground">
                    {generated.length} tiket lokal dibuat:
                  </span>
                  {generated.map((ticket) => (
                    <Badge key={ticket.id} variant="outline">
                      {ticket.key}
                    </Badge>
                  ))}
                </>
              )
              : (
                <span className="text-muted-foreground">
                  AI tidak membuat tiket.
                </span>
              )}
            <Button size="sm" variant="ghost" onClick={onOpenTickets}>
              Lihat board
            </Button>
          </div>
        )
        : null}

      <div className="min-h-0 flex-1">
        {editing
          ? (
            <Suspense
              fallback={<Skeleton className="h-full w-full rounded-none" />}
            >
              <MonacoViewer
                path={isLocal ? docRef : `${docRef}.md`}
                language="markdown"
                content={draftContent}
                theme={resolvedEditorTheme}
                readOnly={false}
                onChange={setDraftContent}
              />
            </Suspense>
          )
          : (
            <Suspense
              fallback={
                <div className="flex flex-col gap-2 px-8 py-6">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                </div>
              }
            >
              <SearchableMarkdown content={tab.content || "_(kosong)_"} />
            </Suspense>
          )}
      </div>
    </div>
  );
}

function SettingsTab({
  section,
  detail,
  activity,
  onSaveIntegration,
  onTestIntegration,
  onUpdateWorkspace,
  onCloneRepository,
}: {
  section: SettingsSection;
  detail: ProjectDetail | null;
  activity: ActivityEvent[];
  onSaveIntegration: (payload: IntegrationPayload) => Promise<void>;
  onTestIntegration: (payload: IntegrationPayload) => Promise<TestResult>;
  onUpdateWorkspace: (path: string) => Promise<void>;
  onCloneRepository: (input: {
    url: string;
    protocol: "https" | "ssh";
  }) => Promise<Project>;
}) {
  if (!detail) return <Empty text="Belum ada project." />;
  return (
    <div className="h-full overflow-y-auto p-6">
      <SettingsView
        detail={detail}
        section={section}
        activity={activity}
        onSaveIntegration={onSaveIntegration}
        onTestIntegration={onTestIntegration}
        onUpdateWorkspace={onUpdateWorkspace}
        onCloneRepository={onCloneRepository}
      />
    </div>
  );
}

function TicketTab({
  hasProject,
  loading,
  error,
  tickets,
  visibleTickets,
  assigneeFilter,
  boardKey,
  onMove,
  onOpenDetail,
  onError,
}: {
  hasProject: boolean;
  loading: boolean;
  error?: string;
  tickets: TicketSummary[];
  visibleTickets: TicketSummary[];
  assigneeFilter: string;
  boardKey: string;
  onMove: (key: string, from: string, to: string) => Promise<void>;
  onOpenDetail: (ticket: TicketSummary) => void;
  onError: (message: string) => void;
}) {
  if (!hasProject) {
    return (
      <div className="p-6">
        <Empty text="Pilih project dulu di menu Workspace." />
      </div>
    );
  }

  const showBoard = visibleTickets.length > 0;
  const showInitialLoading = loading && tickets.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {error && tickets.length > 0
        ? (
          <p className="shrink-0 border-b px-4 py-2 text-xs text-destructive">
            Jira: {error}
          </p>
        )
        : null}
      {loading && tickets.length > 0
        ? (
          <p className="text-muted-foreground flex shrink-0 items-center gap-2 border-b px-4 py-1.5 text-xs">
            <Spinner className="size-3" />
            Memuat ulang tiket…
          </p>
        )
        : null}

      <div className="min-h-0 flex-1 p-4">
        {showInitialLoading
          ? <Empty text="Memuat tiket…" />
          : error && tickets.length === 0
          ? <Empty text={error} />
          : tickets.length === 0
          ? (
            <Empty text="Belum ada tiket. Buat tiket lokal (bisa disync ke Jira nanti) atau periksa integrasi Jira." />
          )
          : visibleTickets.length === 0
          ? (
            <Empty
              text={`Tidak ada tiket untuk "${
                assigneeFilter === "none" ? "tanpa assignee" : assigneeFilter
              }".`}
            />
          )
          : showBoard
          ? (
            <TicketKanban
              key={boardKey}
              tickets={visibleTickets}
              onMove={onMove}
              onOpenDetail={onOpenDetail}
              onError={onError}
            />
          )
          : null}
      </div>
    </div>
  );
}
