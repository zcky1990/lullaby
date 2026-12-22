import {
  type PointerEvent as ReactPointerEvent,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  FileCode2,
  FileText,
  GitBranch,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Square,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { ChatBackgroundRunBanner } from "@/components/ChatBackgroundRunBanner";
import { CliAgentBadge, CliProviderIcon } from "@/components/cli/CliAgentIcon";
import { ChatIsolateActivity } from "@/components/chat/ChatIsolateActivity";
import { ChatSessionsMenu } from "@/components/chat/ChatSessionsMenu";
import {
  type ChatEntry,
  ChatMessageList,
  type DisplayAttachment,
} from "@/components/chat/ChatMessageList";
import { ContextUsageBar } from "@/components/chat/ContextUsageBar";
import {
  SkillMentionMenu,
  type SkillOption,
} from "@/components/SkillMentionMenu";
import {
  ContextMentionMenu,
  MentionKindIcon,
} from "@/components/ContextMentionMenu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  api,
  type ChatAttachment,
  type ChatMentionRef,
  type ChatMode,
  type ChatPending,
  type ChatResponse,
  type ChatSession,
  type ChatStep,
  isCliLlmProvider,
  type LlmProvider,
  type PendingFileChange,
  type Role,
  type SkillInfo,
} from "@/lib/api";
import { ApiError, formatApiError } from "@/lib/api-error";
import {
  ADD_TO_CHAT_EVENT,
  type AddToChatDetail,
} from "@/lib/add-to-chat-events";
import {
  CHAT_SESSION_OPEN_EVENT,
  CHAT_SIDEBAR_TAB_EVENT,
  type ChatSessionOpenDetail,
  type ChatSidebarTab,
  type ChatSidebarTabDetail,
} from "@/lib/cli-session-events";
import {
  AUTO_BUILD_EVENT,
  type AutoBuildDetail,
} from "@/lib/auto-build-events";
import {
  buildDocumentContext,
  buildTicketContext,
  type ChatContextAttachment,
} from "@/lib/chat-context";
import {
  type ChatDragPayload,
  isChatDragType,
  readChatDragData,
  WORKSPACE_PATH_MIME,
} from "@/lib/chat-drag";
import {
  buildPlanImplementPrompt,
  buildPlanMarkdown,
  isPlanLike,
  planAttachmentName,
} from "@/lib/chat-plan";
import { subscribeChatPreset } from "@/lib/chat-preset-events";
import { describeDeferredReview, readDeferredReview } from "@/lib/chat-review";
import { fetchProjectChatReview } from "@/lib/chat-review-api";
import { shouldApplyChatSessionLoad } from "@/lib/chat-sessions-load";
import {
  type EditorSnippet,
  insertSnippetToken,
  matchEditorSnippet,
  snippetLabel,
} from "@/lib/editor-snippet";
import { useEventSubscription } from "@/lib/events-provider";
import { useI18n } from "@/lib/i18n";
import { PLAN_BUILD_EVENT, type PlanBuildDetail } from "@/lib/plan-events";
import {
  CHAT_RESPONSE_EVENT,
  dispatchChangesApplied,
  dispatchReview,
} from "@/lib/review-events";
import {
  AUTOSKILL_COMMAND,
  AUTOSKILL_OPTION,
  detectSlashQuery,
  isAutoskillCommand,
  matchesAutoskillQuery,
  parseSlashSkill,
} from "@/lib/slash-skill";
import { buildAutoBuildPrompt } from "@/lib/ticket-columns";
import {
  addMention,
  type ContextMention,
  detectMentionQuery,
  mentionChipLabel,
  type MentionKind,
  type MentionOption,
  mentionPrefixFor,
  replaceMentionToken,
  restoreMentions,
} from "@/lib/context-mention";
import {
  buildMentionOptions,
  collectProblemsSnapshot,
  EMPTY_MENTION_SOURCES,
  loadMentionSources,
  type MentionSources,
} from "@/lib/context-mention-sources";
import { APP_FONT_STACKS, useTheme } from "@/components/ThemeProvider";
import { cn } from "@/lib/utils";

interface AttachmentDraft {
  id: string;
  name: string;
  type: "image" | "text" | "workspace";
  mime?: string;
  data?: string;
  path?: string;
}

interface PendingState {
  runId: string;
  items: ChatPending[];
  changes: PendingFileChange[];
}

interface ReviewOffer {
  runId: string;
  changes: PendingFileChange[];
}

const VARIANTS = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_TEXT_BYTES = 200_000;
const MAX_ATTACHMENTS = 6;
const CHAT_WIDTH_KEY = "rnd.chatWidth:v1";
const CHAT_MIN_WIDTH = 280;
const CHAT_MAX_WIDTH = 720;
const CHAT_DEFAULT_WIDTH = 384;

function readChatWidth(): number {
  try {
    const value = Number(localStorage.getItem(CHAT_WIDTH_KEY));
    if (
      Number.isFinite(value) && value >= CHAT_MIN_WIDTH &&
      value <= CHAT_MAX_WIDTH
    ) {
      return value;
    }
  } catch {
    // ignore
  }
  return CHAT_DEFAULT_WIDTH;
}

const TEXT_FILE =
  /\.(txt|md|markdown|json|jsonc|ts|tsx|js|jsx|mjs|cjs|css|scss|html|xml|yml|yaml|toml|ini|env|rb|py|go|rs|java|kt|swift|php|sh|bash|zsh|sql|csv|log|diff|patch)$/i;

const SAFE_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
]);

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () =>
      reject(reader.error ?? new Error("Gagal membaca file."));
    reader.readAsDataURL(file);
  });
}

async function readAttachment(file: File): Promise<AttachmentDraft> {
  const mime = (file.type || "").toLowerCase();
  const isImage = SAFE_IMAGE_MIME.has(mime);
  const isText = mime.startsWith("text/") || TEXT_FILE.test(file.name);
  if (!isImage && !isText) {
    if (mime.startsWith("image/")) {
      throw new Error(
        `Tipe gambar tidak didukung (pakai PNG/JPEG/GIF/WebP): ${file.name}`,
      );
    }
    throw new Error(`Tipe file tidak didukung: ${file.name}`);
  }
  if (isImage) {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new Error(`Gambar terlalu besar (maks 3 MB): ${file.name}`);
    }
    return {
      id: crypto.randomUUID(),
      name: file.name,
      type: "image",
      mime,
      data: await readAsDataUrl(file),
    };
  }
  if (file.size > MAX_TEXT_BYTES) {
    throw new Error(`File teks terlalu besar (maks 200 KB): ${file.name}`);
  }
  return {
    id: crypto.randomUUID(),
    name: file.name,
    type: "text",
    mime: file.type || "text/plain",
    data: await file.text(),
  };
}

interface Props {
  projectId: string | null;
  providers: LlmProvider[];
  roles?: Role[];
  onClose: () => void;
  onTicketsChanged?: () => void;
  hidden?: boolean;
}

export function ChatSidebar({
  projectId,
  providers,
  roles = [],
  onClose,
  onTicketsChanged,
  hidden,
}: Props) {
  const [providerId, setProviderId] = useState(providers[0]?.id ?? "");
  const [variant, setVariant] = useState("medium");
  const [roleId, setRoleId] = useState<string | null>(() => {
    try {
      return localStorage.getItem("rnd.chatRole:v1");
    } catch {
      return null;
    }
  });
  const [mode, setMode] = useState<ChatMode>(() => {
    try {
      return localStorage.getItem("rnd.chatMode:v1") === "plan"
        ? "plan"
        : "build";
    } catch {
      return "build";
    }
  });
  /**
   * NEXT-6: opsi "Run in isolated worktree" untuk sesi Build — agent bekerja di
   * branch + worktree sementara (`{appDataDir}/agent-worktrees/...`) sehingga
   * working tree utama tidak tersentuh dan beberapa tiket bisa paralel.
   */
  const [isolatedWorktree, setIsolatedWorktree] = useState<boolean>(() => {
    try {
      return localStorage.getItem("rnd.chatWorktree:v1") === "1";
    } catch {
      return false;
    }
  });
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sidebarTab, setSidebarTab] = useState<ChatSidebarTab>("chat");
  const chatTabRef = useRef<HTMLButtonElement>(null);
  const sessionTabRef = useRef<HTMLButtonElement>(null);
  const chatPanelRef = useRef<HTMLDivElement>(null);
  const sessionPanelRef = useRef<HTMLDivElement>(null);
  const hiddenRef = useRef(hidden);
  /** LOCAL-67BE3F: panel aktivitas isolate terminal AI untuk sesi aktif. */
  const [isolateOpen, setIsolateOpen] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const pendingOpenRef = useRef<ChatSessionOpenDetail | null>(null);
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  const [dragging, setDragging] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [width, setWidth] = useState(readChatWidth);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [steps, setSteps] = useState<ChatStep[]>([]);
  const [permissionBusy, setPermissionBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState<PendingState | null>(null);
  const [reviewOffer, setReviewOffer] = useState<ReviewOffer | null>(null);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<SkillOption | null>(null);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState("");
  const [skillActiveIndex, setSkillActiveIndex] = useState(0);
  /**
   * NEXT-3: `@ context mention` — chip di composer, di-resolve backend saat
   * pesan dikirim (lihat `src/server/chat/mentions.ts`).
   */
  const [mentions, setMentions] = useState<ContextMention[]>([]);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionKind, setMentionKind] = useState<MentionKind | null>(null);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [mentionSources, setMentionSources] = useState<MentionSources>(
    EMPTY_MENTION_SOURCES,
  );
  const [mentionLoading, setMentionLoading] = useState(false);
  const mentionLoadedRef = useRef<Set<MentionKind>>(new Set());
  const { chatFont, chatFontSize } = useTheme();
  const { t } = useI18n();
  const chatFontFamily = APP_FONT_STACKS[chatFont];
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_WIDTH_KEY, String(width));
    } catch {
      // ignore
    }
  }, [width]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    setResizing(true);
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        CHAT_MAX_WIDTH,
        Math.max(CHAT_MIN_WIDTH, startWidth + (startX - moveEvent.clientX)),
      );
      setWidth(next);
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const enabledSkills = useMemo(
    () =>
      skills.filter((skill) => skill.enabled).map((skill) => ({
        name: skill.name,
        description: skill.description,
        source: skill.source,
      })),
    [skills],
  );

  const filteredSkills = useMemo(() => {
    const query = skillQuery.trim().toLowerCase();
    const commandMatches = matchesAutoskillQuery(query)
      ? [AUTOSKILL_OPTION]
      : [];
    const skills = !query ? enabledSkills.slice(0, 11) : enabledSkills
      .filter((skill) =>
        skill.name.includes(query) ||
        skill.description.toLowerCase().includes(query)
      )
      .slice(0, 11);
    return [...commandMatches, ...skills].slice(0, 12);
  }, [enabledSkills, skillQuery]);

  useEffect(() => {
    if (!providerId && providers[0]) setProviderId(providers[0].id);
  }, [providers, providerId]);

  const activeRole = roles.find((role) => role.id === roleId) ?? null;
  const roleProviderId = activeRole?.providerId &&
      providers.some((provider) => provider.id === activeRole.providerId)
    ? activeRole.providerId
    : null;

  useEffect(() => {
    if (
      roleId && roles.length > 0 && !roles.some((role) => role.id === roleId)
    ) {
      setRoleId(null);
    }
  }, [roles, roleId]);

  useEffect(() => {
    if (roleProviderId) setProviderId(roleProviderId);
  }, [roleProviderId]);

  useEffect(() => {
    try {
      if (roleId) localStorage.setItem("rnd.chatRole:v1", roleId);
      else localStorage.removeItem("rnd.chatRole:v1");
    } catch {
      // ignore storage errors
    }
  }, [roleId]);

  useEffect(() => {
    try {
      localStorage.setItem("rnd.chatMode:v1", mode);
    } catch {
      // ignore storage errors
    }
  }, [mode]);

  useEffect(() => {
    try {
      localStorage.setItem("rnd.chatWorktree:v1", isolatedWorktree ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [isolatedWorktree]);

  /**
   * Buka file hasil perubahan chat di tab editor.
   * Memakai event `CHANGES_APPLIED_EVENT` yang sudah ditangani `App.tsx`
   * (`openFile(path, true)`), jadi tab langsung dibuat/difokuskan tanpa prop baru.
   */
  const openChangedFile = useCallback((path: string) => {
    if (!path) return;
    dispatchChangesApplied([path]);
  }, []);

  const refreshSessions = useCallback(async () => {
    const id = projectIdRef.current;
    if (!id) {
      setSessions([]);
      setSessionsLoading(false);
      return;
    }
    setSessionsLoading(true);
    try {
      const result = await api.listChatSessions(id);
      // Abaikan respons usang bila project sudah berganti saat request jalan.
      if (!shouldApplyChatSessionLoad(id, projectIdRef.current)) return;
      setSessions(result.sessions);
    } catch {
      if (!shouldApplyChatSessionLoad(id, projectIdRef.current)) return;
      // Jangan kosongkan daftar yang sudah tampil pada refresh gagal (mis. setelah kirim).
    } finally {
      if (shouldApplyChatSessionLoad(id, projectIdRef.current)) {
        setSessionsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!projectId) {
      setSkills([]);
      setSelectedSkill(null);
      return;
    }
    api
      .getSkills(projectId)
      .then((res) => {
        if (!cancelled) setSkills(res.enabled === false ? [] : res.skills);
      })
      .catch(() => {
        if (!cancelled) setSkills([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const applySkillMention = (skill: SkillOption) => {
    const cursor = textareaRef.current?.selectionStart ?? input.length;
    const slash = detectSlashQuery(input, cursor);
    if (slash.active && slash.start >= 0) {
      const before = input.slice(0, slash.start);
      const after = input.slice(cursor);
      const next = `${before}/${skill.name} ${after}`.replace(/\s{2,}/g, " ");
      setInput(next);
    } else {
      setInput((current) => {
        const trimmed = current.trim();
        if (!trimmed || trimmed.startsWith("/")) return `/${skill.name} `;
        return `/${skill.name} ${trimmed}`;
      });
    }
    setSelectedSkill(skill.name === AUTOSKILL_COMMAND ? null : skill);
    if (skill.name === "code-review") setMode("plan");
    setSkillMenuOpen(false);
    setSkillQuery("");
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const syncSkillMenu = (value: string, cursor?: number) => {
    const slash = detectSlashQuery(value, cursor ?? value.length);
    if (!slash.active) {
      setSkillMenuOpen(false);
      setSkillQuery("");
      return;
    }
    setSkillMenuOpen(true);
    setSkillQuery(slash.query);
    setSkillActiveIndex(0);
  };

  const mentionOptions = useMemo(
    () => buildMentionOptions(mentionKind, mentionQuery, mentionSources),
    [mentionKind, mentionQuery, mentionSources],
  );

  /** Muat kandidat satu kategori (sekali per project + kategori). */
  const ensureMentionSources = useCallback(async (kind: MentionKind) => {
    const id = projectIdRef.current;
    if (!id || mentionLoadedRef.current.has(kind)) return;
    mentionLoadedRef.current.add(kind);
    setMentionLoading(true);
    try {
      const patch = await loadMentionSources(id, kind);
      if (projectIdRef.current !== id) return;
      setMentionSources((current) => ({ ...current, ...patch }));
    } catch {
      // gagal memuat kandidat: popover tetap terbuka dengan daftar kosong
    } finally {
      if (projectIdRef.current === id) setMentionLoading(false);
    }
  }, []);

  /**
   * Sinkronkan popover `@` dengan isi composer. `@` di dalam blok kode atau
   * URL tidak memicu popover (aturan ada di `detectMentionQuery`).
   */
  const syncMentionMenu = useCallback((value: string, cursor?: number) => {
    const token = detectMentionQuery(value, cursor ?? value.length);
    if (!token.active) {
      setMentionMenuOpen(false);
      setMentionKind(null);
      setMentionQuery("");
      return;
    }
    setMentionMenuOpen(true);
    setMentionKind(token.kind);
    setMentionQuery(token.query);
    setMentionActiveIndex(0);
    if (token.kind) void ensureMentionSources(token.kind);
  }, [ensureMentionSources]);

  /**
   * Pilih entri popover: entri kategori menyisipkan prefix (`@file:`) supaya
   * user bisa lanjut mengetik, entri item menghapus token dari teks lalu
   * menambah chip di composer.
   */
  const applyMentionOption = useCallback((option: MentionOption) => {
    const cursor = textareaRef.current?.selectionStart ?? input.length;
    const token = detectMentionQuery(input, cursor);
    const start = token.active ? token.start : cursor;
    const end = token.active ? token.end : cursor;

    if (option.kind === "category") {
      const kind = option.value as MentionKind;
      const insertion = replaceMentionToken(
        input,
        start,
        end,
        mentionPrefixFor(kind),
      );
      setInput(insertion.text);
      setMentionKind(kind);
      setMentionQuery("");
      setMentionActiveIndex(0);
      setMentionMenuOpen(true);
      void ensureMentionSources(kind);
      requestAnimationFrame(() => {
        const node = textareaRef.current;
        if (!node) return;
        node.focus();
        node.setSelectionRange(insertion.caret, insertion.caret);
      });
      return;
    }

    // Narrowing `option.kind` disimpan ke const supaya tetap terlihat di dalam
    // callback `setMentions` (TS melepas narrowing properti di dalam closure).
    const itemKind: MentionKind = option.kind;
    const insertion = replaceMentionToken(input, start, end, "");
    setInput(insertion.text);
    setMentions((current) =>
      addMention(current, {
        id: crypto.randomUUID(),
        kind: itemKind,
        value: option.value,
        label: option.label,
        source: option.source,
        title: option.hint,
      })
    );
    setMentionMenuOpen(false);
    setMentionKind(null);
    setMentionQuery("");
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(insertion.caret, insertion.caret);
    });
  }, [ensureMentionSources, input]);

  useEffect(() => {
    let cancelled = false;
    setSessionId(null);
    setEntries([]);
    setAttachments([]);
    setMentions([]);
    setMentionMenuOpen(false);
    setMentionKind(null);
    mentionLoadedRef.current.clear();
    setPending(null);
    setReviewOffer(null);
    setSteps([]);
    setError(undefined);
    setSessions([]);
    setIsolateOpen(false);
    dispatchReview(null, null);

    if (!projectId) {
      setSessionsLoading(false);
      return;
    }

    setSessionsLoading(true);
    const loadId = projectId;
    const load = async (attempt: number): Promise<void> => {
      try {
        const result = await api.listChatSessions(loadId);
        if (
          !shouldApplyChatSessionLoad(loadId, projectIdRef.current, cancelled)
        ) return;
        setSessions(result.sessions);
        setSessionsLoading(false);
        const pending = pendingOpenRef.current;
        if (pending && pending.projectId === loadId) {
          pendingOpenRef.current = null;
          void selectSession(pending.sessionId);
        }
      } catch (error) {
        if (
          !shouldApplyChatSessionLoad(loadId, projectIdRef.current, cancelled)
        ) return;
        // Satu retry singkat: race/timeout di server kadang gagal sekali.
        if (attempt < 1) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          if (
            !shouldApplyChatSessionLoad(loadId, projectIdRef.current, cancelled)
          ) return;
          return load(attempt + 1);
        }
        console.error(error);
        setSessions([]);
        setSessionsLoading(false);
      }
    };
    void load(0);

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<ChatSessionOpenDetail>).detail;
      if (!detail?.projectId || !detail.sessionId) return;
      setSidebarTab("chat");
      pendingOpenRef.current = detail;
      if (projectIdRef.current === detail.projectId && !sessionsLoading) {
        pendingOpenRef.current = null;
        void refreshSessions();
        void selectSession(detail.sessionId);
      }
    };
    window.addEventListener(CHAT_SESSION_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(CHAT_SESSION_OPEN_EVENT, onOpen);
  }, [refreshSessions, sessionsLoading]);

  useEffect(() => {
    const onTab = (event: Event) => {
      const detail = (event as CustomEvent<ChatSidebarTabDetail>).detail;
      if (detail?.tab === "session" || detail?.tab === "chat") {
        setSidebarTab(detail.tab);
      }
    };
    window.addEventListener(CHAT_SIDEBAR_TAB_EVENT, onTab);
    return () => window.removeEventListener(CHAT_SIDEBAR_TAB_EVENT, onTab);
  }, []);

  useEffect(() => {
    if (hidden && !hiddenRef.current) setSidebarTab("chat");
    hiddenRef.current = hidden;
  }, [hidden]);

  useLayoutEffect(() => {
    const apply = (panel: HTMLDivElement | null, inactive: boolean) => {
      if (!panel) return;
      if (inactive) panel.setAttribute("hidden", "until-found");
      else panel.removeAttribute("hidden");
    };
    apply(chatPanelRef.current, sidebarTab !== "chat");
    apply(sessionPanelRef.current, sidebarTab !== "session");
  }, [sidebarTab]);

  useEffect(() => {
    const chatPanel = chatPanelRef.current;
    const sessionPanel = sessionPanelRef.current;
    const onChatMatch = () => setSidebarTab("chat");
    const onSessionMatch = () => setSidebarTab("session");
    chatPanel?.addEventListener("beforematch", onChatMatch);
    sessionPanel?.addEventListener("beforematch", onSessionMatch);
    return () => {
      chatPanel?.removeEventListener("beforematch", onChatMatch);
      sessionPanel?.removeEventListener("beforematch", onSessionMatch);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!projectId) return;
    fetchProjectChatReview(projectId)
      .then((stored) => {
        if (cancelled || !stored || stored.pendingChanges.length === 0) return;
        setReviewOffer({ runId: stored.runId, changes: stored.pendingChanges });
        dispatchReview(stored.runId, stored.pendingChanges, {
          applied: true,
          focus: false,
        });
      })
      .catch(() => {
        // abaikan: tab Review tetap bisa dibuka manual dari state chat
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
    };
  }, []);

  const handleFiles = useCallback(async (files: File[]) => {
    if (!files.length) return;
    setError(undefined);
    const accepted: AttachmentDraft[] = [];
    for (const file of files) {
      try {
        accepted.push(await readAttachment(file));
      } catch (e) {
        setError((e as Error).message);
      }
    }
    if (!accepted.length) return;
    setAttachments((current) => {
      const next = [...current, ...accepted];
      if (next.length > MAX_ATTACHMENTS) {
        setError(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`);
        return next.slice(0, MAX_ATTACHMENTS);
      }
      return next;
    });
  }, []);

  const handleWorkspacePath = useCallback((path: string) => {
    if (!path) return;
    const name = path.split("/").pop() || path;
    setError(undefined);
    setAttachments((current) => {
      if (current.some((item) => item.path === path)) return current;
      if (current.length >= MAX_ATTACHMENTS) {
        setError(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`);
        return current;
      }
      return [
        ...current,
        {
          id: crypto.randomUUID(),
          name,
          type: "workspace",
          path,
        },
      ];
    });
  }, []);

  /** Tambahkan dokumen/tiket (hasil drag) sebagai lampiran teks. */
  const addContextAttachment = (attachment: ChatContextAttachment) => {
    setError(undefined);
    if (
      attachments.some((item) =>
        item.type === "text" && item.name === attachment.name
      )
    ) {
      return;
    }
    if (attachments.length >= MAX_ATTACHMENTS) {
      setError(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`);
      return;
    }
    setAttachments((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        name: attachment.name,
        type: "text",
        mime: "text/markdown",
        data: attachment.text,
      },
    ]);
  };

  /**
   * Lampirkan seleksi editor yang ditempel sebagai lampiran teks bernama
   * `path:baris-awal-baris-akhir`.
   *
   * Nama lampiran itu yang dipakai server sebagai judul blok konteks
   * (`--- nama ---` di `llm.ts`), jadi model tetap tahu asal kode tanpa perlu
   * menampilkan barisnya di transkrip.
   */
  const addSnippetAttachment = (snippet: EditorSnippet) => {
    const name = snippetLabel(snippet);
    setError(undefined);
    setAttachments((current) => {
      if (current.some((item) => item.type === "text" && item.name === name)) {
        return current;
      }
      if (current.length >= MAX_ATTACHMENTS) {
        setError(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`);
        return current;
      }
      return [
        ...current,
        {
          id: crypto.randomUUID(),
          name,
          type: "text",
          mime: "text/plain",
          data: snippet.text,
        },
      ];
    });
  };

  const addChatDragPayload = async (payload: ChatDragPayload) => {
    if (!projectId) {
      setError("Pilih project dulu.");
      return;
    }
    setError(undefined);
    setContextLoading(true);
    try {
      const attachment = payload.kind === "document"
        ? await buildDocumentContext(projectId, payload)
        : await buildTicketContext(projectId, payload);
      addContextAttachment(attachment);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setContextLoading(false);
    }
  };

  /**
   * Buffer `chat.step` per frame (PERF-2).
   *
   * Dulu setiap event `chat.step` langsung memanggil `setSteps` dengan array
   * baru, jadi stream token panjang memicu puluhan commit React per detik dan
   * ikut me-render ulang transkrip. Sekarang event hanya ditulis ke ref, lalu
   * di-flush sekali per `requestAnimationFrame` di dalam `startTransition`.
   */
  const stepBufferRef = useRef<Map<string, ChatStep>>(new Map());
  const stepFrameRef = useRef<number | null>(null);

  const flushSteps = useCallback(() => {
    stepFrameRef.current = null;
    const buffer = stepBufferRef.current;
    if (buffer.size === 0) return;
    const queued = Array.from(buffer.values());
    buffer.clear();
    startTransition(() => {
      setSteps((current) => {
        let next = current;
        for (const step of queued) {
          const index = next.findIndex((item) => item.id === step.id);
          if (index < 0) {
            next = [...next, step];
          } else {
            const copy = next.slice();
            copy[index] = { ...copy[index], ...step };
            next = copy;
          }
        }
        return next;
      });
    });
  }, []);

  const mergeStep = useCallback((step: ChatStep) => {
    stepBufferRef.current.set(step.id, step);
    if (stepFrameRef.current !== null) return;
    stepFrameRef.current = requestAnimationFrame(flushSteps);
  }, [flushSteps]);

  /** Bersihkan langkah + buffer yang belum sempat di-flush. */
  const resetSteps = useCallback(() => {
    stepBufferRef.current.clear();
    if (stepFrameRef.current !== null) {
      cancelAnimationFrame(stepFrameRef.current);
      stepFrameRef.current = null;
    }
    setSteps([]);
  }, []);

  useEffect(() => {
    return () => {
      if (stepFrameRef.current !== null) {
        cancelAnimationFrame(stepFrameRef.current);
      }
      stepFrameRef.current = null;
      stepBufferRef.current.clear();
    };
  }, []);

  const handleResponse = (response: ChatResponse) => {
    if (
      (response.status === "done" || response.status === "approval_required") &&
      response.createdTickets?.length
    ) {
      onTicketsChanged?.();
    }
    if (response.status === "cancelled") {
      setPending(null);
      resetSteps();
      setError(undefined);
      if (response.sessionId) setSessionId(response.sessionId);
      return;
    }
    if (response.status === "done") {
      setPending(null);
      resetSteps();
      const deferred = readDeferredReview(response);
      setReviewOffer(deferred);
      if (deferred) {
        dispatchReview(deferred.runId, deferred.changes, {
          applied: true,
          focus: false,
        });
      } else {
        dispatchReview(null, null);
      }
      if (response.changes?.length) {
        dispatchChangesApplied(response.changes.map((change) => change.path));
      }
      if (response.sessionId) setSessionId(response.sessionId);
      const message = response.message?.trim() ?? "";
      if (message) {
        setEntries((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            content: message,
            // Plan mode: jawaban ini adalah rencana → transkrip menampilkan
            // aksi lihat/build/simpan plan (`PlanActions`).
            plan: lastModeRef.current === "plan",
            changes: response.changes ?? [],
          },
        ]);
      }
      refreshSessions().catch(console.error);
      return;
    }
    if (response.status === "approval_required") {
      resetSteps();
      setReviewOffer(null);
      if (response.sessionId) setSessionId(response.sessionId);
      setPending({
        runId: response.runId,
        items: response.pending,
        changes: response.pendingChanges ?? [],
      });
      dispatchReview(response.runId, response.pendingChanges ?? []);
      refreshSessions().catch(console.error);
      return;
    }
    resetSteps();
    setReviewOffer(null);
    setPending(null);
    dispatchReview(null, null);
    setError(
      response.status === "error" ? response.error : "Terjadi kesalahan.",
    );
  };

  const responseRef = useRef(handleResponse);
  responseRef.current = handleResponse;

  const sendingRef = useRef(sending);
  sendingRef.current = sending;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const providersRef = useRef(providers);
  providersRef.current = providers;
  const providerIdRef = useRef(providerId);
  providerIdRef.current = providerId;
  const roleIdRef = useRef(roleId);
  roleIdRef.current = roleId;
  const variantRef = useRef(variant);
  variantRef.current = variant;
  /** Mode run terakhir yang dikirim, dipakai `handleResponse` saat menandai plan. */
  const lastModeRef = useRef<ChatMode>("build");
  const sessionIdRef = useRef<string | null>(sessionId);
  sessionIdRef.current = sessionId;

  /**
   * BG-1: muat ulang transkrip sesi dari server.
   *
   * Dipakai saat run yang menempel (reattach) selesai: jawaban akhir + perubahan
   * sudah ditulis server, jadi transkrip server adalah sumber kebenaran (bukan
   * menambal state lokal yang belum tentu tahu pesan user-nya).
   */
  const reloadTranscript = useCallback(
    async (targetProjectId: string, targetSessionId: string) => {
      try {
        const detail = await api.getChatSession(
          targetProjectId,
          targetSessionId,
        );
        if (
          !shouldApplyChatSessionLoad(targetProjectId, projectIdRef.current)
        ) return;
        setEntries(
          detail.messages.map((message) => ({
            id: crypto.randomUUID(),
            role: message.role,
            content: message.content,
            // Riwayat tidak menyimpan mode per pesan: plan lama dikenali dari
            // bentuknya supaya aksi lihat/build/simpan tetap tersedia.
            plan: message.role === "assistant" && isPlanLike(message.content),
            changes: message.changes,
          })),
        );
      } catch {
        // gagal memuat ulang: transkrip yang sudah tampil dibiarkan apa adanya
      }
    },
    [],
  );

  /**
   * BG-1: run yang menempel selesai (`end` dari stream run) → bersihkan langkah
   * + muat ulang transkrip. Bentuk state akhirnya sama dengan `handleResponse`
   * (review deferred / butuh persetujuan / error), tetapi transkrip diambil
   * ulang dari server alih-alih menambah entri assistant secara lokal.
   */
  const handleBackgroundRunEnd = useCallback(
    (response: ChatResponse | null) => {
      const activeProjectId = projectIdRef.current;
      const activeSessionId = sessionIdRef.current;
      resetSteps();
      setSending(false);
      setPermissionBusy(null);
      if (!activeProjectId || !activeSessionId) return;
      if (response?.status === "approval_required") {
        setReviewOffer(null);
        setPending({
          runId: response.runId,
          items: response.pending,
          changes: response.pendingChanges ?? [],
        });
        dispatchReview(response.runId, response.pendingChanges ?? []);
      } else if (response?.status === "error") {
        setPending(null);
        setError(response.error);
      } else if (response?.status === "cancelled") {
        setPending(null);
        setError(undefined);
      } else {
        setPending(null);
        const deferred = response ? readDeferredReview(response) : null;
        setReviewOffer(deferred);
        if (deferred) {
          dispatchReview(deferred.runId, deferred.changes, {
            applied: true,
            focus: false,
          });
        }
      }
      void reloadTranscript(activeProjectId, activeSessionId);
      refreshSessions().catch(console.error);
    },
    [reloadTranscript, refreshSessions, resetSteps],
  );

  /** Run background milik sesi tertentu (setelah reload, sesi aktif masih null). */
  const handleAttachRunSession = useCallback((id: string) => {
    setSessionId((current) => current ?? id);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const response = (event as CustomEvent<ChatResponse>).detail;
      if (response) responseRef.current(response);
    };
    window.addEventListener(CHAT_RESPONSE_EVENT, handler);
    return () => window.removeEventListener(CHAT_RESPONSE_EVENT, handler);
  }, []);

  /**
   * REL-1: `chat.step` datang dari satu koneksi `/api/events` milik
   * `EventsProvider` (bukan `EventSource` sendiri). Langganan di-pause saat
   * panel chat ditutup (`hidden`) supaya event tidak diproses sia-sia.
   */
  useEventSubscription("chat.step", (event) => {
    const payload = event.payload as ChatStep | undefined;
    if (!payload) return;
    const activeProjectId = projectIdRef.current;
    if (
      payload.projectId &&
      activeProjectId &&
      payload.projectId !== activeProjectId
    ) {
      return;
    }
    mergeStep(payload);
  }, !hidden);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<AutoBuildDetail>).detail;
      if (!detail) return;
      void (async () => {
        if (sendingRef.current || pendingRef.current) return;
        const activeProjectId = projectIdRef.current;
        if (!activeProjectId || detail.projectId !== activeProjectId) return;
        if (providersRef.current.length === 0) {
          setError("Belum ada provider LLM (Global Settings → LLM Providers).");
          return;
        }

        const content = detail.prompt?.trim() ||
          buildAutoBuildPrompt({
            key: detail.key,
            summary: detail.summary,
            description: detail.description,
          });
        setMode("build");
        lastModeRef.current = "build";
        try {
          localStorage.setItem("rnd.chatMode:v1", "build");
        } catch {
          // ignore
        }
        setSessionId(null);
        setAttachments([]);
        setSelectedSkill(null);
        setPending(null);
        setReviewOffer(null);
        resetSteps();
        setError(undefined);
        dispatchReview(null, null);

        const next: ChatEntry[] = [
          {
            id: crypto.randomUUID(),
            role: "user",
            content,
          },
        ];
        setEntries(next);
        setSending(true);
        const controller = new AbortController();
        streamAbortRef.current = controller;
        // NEXT-6: Automation To Do → In Progress bisa diarahkan ke worktree terisolasi.
        const automation = await api.getAutomationSettings().catch(() => null);
        try {
          const response = await api.chatStream(activeProjectId, {
            providerId: providerIdRef.current || undefined,
            roleId: roleIdRef.current ?? undefined,
            variant: variantRef.current,
            mode: "build",
            ...(automation?.autoBuildIsolatedWorktree
              ? { isolatedWorktree: true }
              : {}),
            messages: [{ role: "user", content }],
          }, { onStep: mergeStep, signal: controller.signal });
          responseRef.current(response);
        } catch (e) {
          if (!controller.signal.aborted) setError(formatApiError(e));
        } finally {
          if (streamAbortRef.current === controller) {
            streamAbortRef.current = null;
          }
          setSending(false);
        }
      })();
    };
    window.addEventListener(AUTO_BUILD_EVENT, handler);
    return () => window.removeEventListener(AUTO_BUILD_EVENT, handler);
  }, []);

  /**
   * **Build dari plan** (pola Cursor).
   *
   * Tombol *Build* pada jawaban Plan mode ada di transkrip (di dalam
   * `ChatMessageItem` yang di-`memo`), jadi ia hanya mengirim niat lewat
   * `PLAN_BUILD_EVENT` — bukan callback baru per pesan. Di sini plan dijalankan
   * sebagai run **build** baru: mode diganti, plan dilampirkan sebagai teks
   * (`plan/<stamp>-<slug>.md`) supaya transkrip tetap ringkas, lalu stream yang
   * sama seperti `send()` dipakai.
   */
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<PlanBuildDetail>).detail;
      if (!detail?.content?.trim()) return;
      void (async () => {
        if (sendingRef.current || pendingRef.current) return;
        const activeProjectId = projectIdRef.current;
        if (!activeProjectId || detail.projectId !== activeProjectId) return;
        if (providersRef.current.length === 0) {
          setError("Belum ada provider LLM (Global Settings → LLM Providers).");
          return;
        }

        setMode("build");
        lastModeRef.current = "build";
        try {
          localStorage.setItem("rnd.chatMode:v1", "build");
        } catch {
          // ignore
        }
        setError(undefined);
        setAttachments([]);
        setSelectedSkill(null);
        setPending(null);
        setReviewOffer(null);
        setInput("");
        resetSteps();
        dispatchReview(null, null);

        const content = buildPlanImplementPrompt(detail.title);
        const planName = planAttachmentName(detail.title, new Date());
        const outgoing: ChatAttachment = {
          type: "text",
          name: planName,
          mime: "text/markdown",
          data: buildPlanMarkdown(detail.content, { title: detail.title }),
        };
        setEntries((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            role: "user",
            content,
            attachments: [{ name: planName, type: "text" }],
          },
        ]);
        setSending(true);
        const controller = new AbortController();
        streamAbortRef.current = controller;
        try {
          const response = await api.chatStream(activeProjectId, {
            providerId: providerIdRef.current || undefined,
            sessionId: sessionIdRef.current ?? undefined,
            roleId: roleIdRef.current ?? undefined,
            variant: variantRef.current,
            mode: "build",
            messages: [{ role: "user", content, attachments: [outgoing] }],
          }, { onStep: mergeStep, signal: controller.signal });
          responseRef.current(response);
        } catch (e) {
          if (!controller.signal.aborted) setError(formatApiError(e));
        } finally {
          if (streamAbortRef.current === controller) {
            streamAbortRef.current = null;
          }
          setSending(false);
        }
      })();
    };
    window.addEventListener(PLAN_BUILD_EVENT, handler);
    return () => window.removeEventListener(PLAN_BUILD_EVENT, handler);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<AddToChatDetail>).detail;
      if (!detail?.selection?.trim()) return;
      const label = detail.sourceLabel?.trim() || "Seleksi";
      const name = `Seleksi: ${label}`.slice(0, 80);
      const body = [
        `# Seleksi: ${label}`,
        "",
        "---",
        "",
        detail.selection.trim(),
      ].join("\n");
      setError(undefined);
      setAttachments((current) => {
        if (
          current.some((item) => item.type === "text" && item.name === name)
        ) {
          return current;
        }
        if (current.length >= MAX_ATTACHMENTS) {
          setError(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`);
          return current;
        }
        return [
          ...current,
          {
            id: crypto.randomUUID(),
            name,
            type: "text",
            mime: "text/markdown",
            data: body,
          },
        ];
      });
      if (detail.prompt.trim()) {
        setInput((current) => {
          const next = detail.prompt.trim();
          if (!current.trim()) return next;
          return `${current.trim()}\n\n${next}`;
        });
      }
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        const el = textareaRef.current;
        if (el) {
          const end = el.value.length;
          el.setSelectionRange(end, end);
        }
      });
    };
    window.addEventListener(ADD_TO_CHAT_EVENT, handler);
    return () => window.removeEventListener(ADD_TO_CHAT_EVENT, handler);
  }, []);

  /**
   * NEXT-13: preset dari Command Palette — pilih role dan/atau skill lalu
   * fokuskan composer. Skill dipasang lewat `selectedSkill` + prefix `/nama`
   * (kalau skill belum termuat, prefix itu tetap dibaca `parseSlashSkill`).
   */
  useEffect(() => {
    return subscribeChatPreset((detail) => {
      if (detail.roleId) setRoleId(detail.roleId);
      if (detail.skillName) {
        const name = detail.skillName;
        const skill = enabledSkills.find((item) => item.name === name);
        if (skill) setSelectedSkill(skill);
        setInput((current) => {
          const trimmed = current.trim();
          if (!trimmed || trimmed.startsWith("/")) return `/${name} `;
          return `/${name} ${trimmed}`;
        });
      }
      if (detail.focus !== false) {
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
    });
  }, [enabledSkills]);

  const refreshSkills = useCallback(async () => {
    if (!projectId) return;
    try {
      const res = await api.getSkills(projectId);
      setSkills(res.enabled === false ? [] : res.skills);
    } catch {
      // ignore refresh errors
    }
  }, [projectId]);

  const runAutoskillCommand = async () => {
    if (!projectId || sending || pending) return;
    setError(undefined);
    setInput("");
    setAttachments([]);
    setSelectedSkill(null);
    setSkillMenuOpen(false);
    const userEntry: ChatEntry = {
      id: crypto.randomUUID(),
      role: "user",
      content: `/${AUTOSKILL_COMMAND}`,
    };
    const runningId = crypto.randomUUID();
    setEntries((current) => [
      ...current,
      userEntry,
      {
        id: runningId,
        role: "assistant",
        content:
          "Menjalankan `npx autoskills` di workspace… (bisa beberapa menit)",
      },
    ]);
    setSending(true);
    try {
      const result = await api.runAutoskills(projectId);
      const names = result.skills.map((skill) => skill.name);
      const body = result.ok
        ? [
          result.dryRun ? "Dry-run selesai." : "Autoskills selesai.",
          names.length
            ? `Skill workspace (${names.length}): ${
              names.map((name) => `/${name}`).join(", ")
            }`
            : "Tidak ada skill workspace baru terdeteksi (cek output CLI).",
          result.output
            ? `\n\`\`\`\n${result.output.slice(0, 2500)}\n\`\`\``
            : "",
        ].filter(Boolean).join("\n")
        : [
          `Gagal: ${result.error ?? "autoskills error"}`,
          result.output
            ? `\n\`\`\`\n${result.output.slice(0, 2500)}\n\`\`\``
            : "",
        ].filter(Boolean).join("\n");
      setEntries((current) =>
        current.map((
          entry,
        ) => (entry.id === runningId ? { ...entry, content: body } : entry))
      );
      if (result.ok) await refreshSkills();
    } catch (e) {
      setEntries((current) =>
        current.map((entry) =>
          entry.id === runningId
            ? { ...entry, content: `Gagal: ${(e as Error).message}` }
            : entry
        )
      );
    } finally {
      setSending(false);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (
      (!text && attachments.length === 0 && !selectedSkill &&
        mentions.length === 0) ||
      sending || pending
    ) return;
    if (!projectId) {
      setError("Pilih project dulu.");
      return;
    }

    if (
      isAutoskillCommand(text) ||
      selectedSkill?.name === AUTOSKILL_COMMAND ||
      text === `/${AUTOSKILL_COMMAND}`
    ) {
      await runAutoskillCommand();
      return;
    }

    if (providers.length === 0) {
      setError("Belum ada provider LLM (Global Settings → LLM Providers).");
      return;
    }
    setError(undefined);
    const parsed = parseSlashSkill(text);
    const skillName = selectedSkill?.name === AUTOSKILL_COMMAND
      ? undefined
      : selectedSkill?.name ?? parsed.skillName ?? undefined;
    const bodyText = selectedSkill && !parsed.skillName
      ? text
      : parsed.skillName
      ? parsed.text
      : text;
    const content = bodyText.trim() ||
      (skillName ? `Ikuti skill /${skillName}.` : "Lihat lampiran.");
    const effectiveMode: ChatMode = skillName === "code-review" ? "plan" : mode;
    if (skillName === "code-review" && mode !== "plan") setMode("plan");
    lastModeRef.current = effectiveMode;
    const outgoing: ChatAttachment[] = attachments.map((item) =>
      item.type === "workspace"
        ? { type: "workspace", name: item.name, path: item.path ?? "" }
        : {
          type: item.type,
          name: item.name,
          mime: item.mime,
          data: item.data ?? "",
        }
    );
    /**
     * NEXT-3: mention dikirim sebagai referensi mentah; backend yang membaca
     * isi file/dokumen/tiket/diff/request API lalu memformatnya jadi konteks.
     * `@problems` menyertakan snapshot diagnostics (marker Monaco hanya ada di
     * webview) — field sensitif tetap dibuang server.
     */
    const mentionPayload: ChatMentionRef[] = mentions.map((mention) => ({
      kind: mention.kind,
      value: mention.value,
      ...(mention.source ? { source: mention.source } : {}),
      ...(mention.kind === "problems"
        ? { problems: collectProblemsSnapshot() }
        : {}),
    }));
    const shown: DisplayAttachment[] = attachments.map((item) => ({
      name: item.name,
      type: item.type,
      preview: item.type === "image" ? item.data : undefined,
      path: item.path,
    }));
    /**
     * NEXT-3: draft disimpan sebelum composer dibersihkan supaya bisa
     * dipulihkan bila server menolak kirim (mis. `mention_resolve_failed`) —
     * user tinggal memperbaiki mention-nya, tidak perlu mengetik ulang.
     */
    const failedDraftText = input;
    const failedDraftMentions = mentions;
    const failedDraftSkill = selectedSkill;
    setInput("");
    setAttachments([]);
    setMentions([]);
    setSelectedSkill(null);
    setSkillMenuOpen(false);
    setMentionMenuOpen(false);
    setMentionKind(null);
    const next: ChatEntry[] = [
      ...entries,
      {
        id: crypto.randomUUID(),
        role: "user",
        content,
        skillName: skillName || undefined,
        attachments: shown,
      },
    ];
    const optimisticId = next[next.length - 1].id;
    setEntries(next);
    resetSteps();
    setSending(true);
    const controller = new AbortController();
    streamAbortRef.current = controller;
    try {
      const response = await api.chatStream(projectId, {
        providerId: providerId || undefined,
        sessionId: sessionId ?? undefined,
        roleId: roleId ?? undefined,
        skillName,
        variant,
        ...(mentionPayload.length ? { mentions: mentionPayload } : {}),
        // NEXT-6: Build di worktree terisolasi (opsional, default mati).
        ...(effectiveMode === "build" && isolatedWorktree
          ? { isolatedWorktree: true }
          : {}),
        mode: effectiveMode,
        messages: [{
          role: "user",
          content,
          ...(outgoing.length ? { attachments: outgoing } : {}),
        }],
      }, { onStep: mergeStep, signal: controller.signal });
      handleResponse(response);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(formatApiError(e));
        /**
         * NEXT-3: HTTP 400 = kirim ditolak sebelum run dimulai (mis.
         * `mention_resolve_failed`, `invalid_input`, `no_provider`). Pesan
         * user sudah masuk transkrip dan composer sudah kosong, jadi keduanya
         * dikembalikan supaya mention yang invalid bisa langsung diperbaiki.
         */
        if (e instanceof ApiError && e.status === 400) {
          setEntries((current) =>
            current.filter((entry) => entry.id !== optimisticId)
          );
          setInput((current) => (current.trim() ? current : failedDraftText));
          setMentions((current) =>
            restoreMentions(current, failedDraftMentions)
          );
          if (failedDraftSkill) {
            setSelectedSkill((current) => current ?? failedDraftSkill);
          }
        }
      }
    } finally {
      if (streamAbortRef.current === controller) streamAbortRef.current = null;
      setSending(false);
    }
  };

  const decidePermission = useCallback(
    async (step: ChatStep, decision: "once" | "always" | "deny") => {
      if (!step.runId || permissionBusy) return;
      setPermissionBusy(step.id);
      setError(undefined);
      try {
        await api.decideToolPermission({
          runId: step.runId,
          permissionId: step.id,
          decision,
        });
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setPermissionBusy(null);
      }
    },
    [permissionBusy],
  );

  const stop = async () => {
    if (!projectId) return;
    const controller = streamAbortRef.current;
    streamAbortRef.current = null;
    try {
      await api.cancelChat(projectId, { sessionId: sessionId ?? undefined });
    } catch {
      // ignore cancel errors; aborting the stream still stops the UI
    }
    controller?.abort();
    setSending(false);
    resetSteps();
    setPermissionBusy(null);
  };

  const selectSession = async (value: string) => {
    if (value === "new") {
      setSessionId(null);
      setEntries([]);
      setAttachments([]);
      setMentions([]);
      setPending(null);
      setReviewOffer(null);
      resetSteps();
      setError(undefined);
      dispatchReview(null, null);
      return;
    }
    if (!projectId) return;
    const loadId = projectId;
    try {
      const detail = await api.getChatSession(loadId, value);
      if (!shouldApplyChatSessionLoad(loadId, projectIdRef.current)) return;
      setSessionId(value);
      setEntries(
        detail.messages.map((message) => ({
          id: crypto.randomUUID(),
          role: message.role,
          content: message.content,
          // Riwayat tidak menyimpan mode per pesan: plan lama dikenali dari
          // bentuknya supaya aksi lihat/build/simpan tetap tersedia.
          plan: message.role === "assistant" && isPlanLike(message.content),
          changes: message.changes,
        })),
      );
      setPending(null);
      setReviewOffer(null);
      resetSteps();
      setError(undefined);
    } catch (e) {
      if (!shouldApplyChatSessionLoad(loadId, projectIdRef.current)) return;
      setError((e as Error).message);
    }
  };

  const removeSession = async () => {
    if (!projectId || !sessionId) return;
    if (!confirm("Hapus sesi chat ini?")) return;
    try {
      await api.deleteChatSession(projectId, sessionId);
      setSessionId(null);
      setEntries([]);
      setPending(null);
      setReviewOffer(null);
      resetSteps();
      await refreshSessions();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <aside
      data-chat-sidebar
      style={{ width }}
      className={cn(
        "relative flex min-h-0 shrink-0 flex-col border-l border-border/50 bg-[var(--sidebar)]/70 backdrop-blur-xl",
        hidden && "hidden",
        resizing && "select-none",
      )}
      onDragOver={(event) => {
        const types = Array.from(event.dataTransfer.types);
        if (
          !types.includes("Files") &&
          !types.includes(WORKSPACE_PATH_MIME) &&
          !isChatDragType(types)
        ) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget as Node | null)
        ) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const payload = readChatDragData(event.dataTransfer);
        if (payload) {
          void addChatDragPayload(payload);
          return;
        }
        const workspacePath = event.dataTransfer.getData(WORKSPACE_PATH_MIME);
        if (workspacePath) {
          handleWorkspacePath(workspacePath);
          return;
        }
        if (event.dataTransfer.files.length) {
          void handleFiles(
            Array.from(event.dataTransfer.files),
          );
        }
      }}
    >
      <div
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize chat"
        title="Drag to resize"
        className="hover:bg-primary/40 absolute inset-y-0 left-0 z-20 w-1 cursor-col-resize transition-colors"
      />
      {dragging
        ? (
          <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-primary/60 bg-background/85">
            <p className="text-xs font-medium">
              Lepaskan file, dokumen, atau tiket di sini
            </p>
          </div>
        )
        : null}

      <div
        className="chat-sidebar-tabs"
        role="tablist"
        aria-label={t("chat.sidebar.tabsAria")}
        onKeyDown={(event) => {
          if (
            event.key !== "ArrowLeft" && event.key !== "ArrowRight" &&
            event.key !== "Home" && event.key !== "End"
          ) {
            return;
          }
          event.preventDefault();
          const next = event.key === "Home" ||
              (event.key === "ArrowLeft" && sidebarTab === "session") ||
              (event.key === "ArrowRight" && sidebarTab === "session")
            ? "chat"
            : "session";
          setSidebarTab(next);
          (next === "chat" ? chatTabRef : sessionTabRef).current?.focus();
        }}
      >
        <button
          ref={chatTabRef}
          type="button"
          role="tab"
          id="chat-sidebar-tab-chat"
          className="chat-sidebar-tab"
          aria-selected={sidebarTab === "chat"}
          tabIndex={sidebarTab === "chat" ? 0 : -1}
          onClick={() => setSidebarTab("chat")}
          onFocus={() => setSidebarTab("chat")}
        >
          {t("chat.sidebar.tab.chat")}
        </button>
        <button
          ref={sessionTabRef}
          type="button"
          role="tab"
          id="chat-sidebar-tab-session"
          className="chat-sidebar-tab"
          aria-selected={sidebarTab === "session"}
          tabIndex={sidebarTab === "session" ? 0 : -1}
          onClick={() => setSidebarTab("session")}
          onFocus={() => setSidebarTab("session")}
        >
          {t("chat.sidebar.tab.session")}
        </button>
      </div>

      <div className="chat-sidebar-panels">
        <div
          ref={chatPanelRef}
          className="chat-sidebar-panel"
          role="tabpanel"
          aria-labelledby="chat-sidebar-tab-chat"
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-3 border-b py-2 max-h-[35px] h-[35px] px-2">
              <div className="flex items-center justify-between gap-1 w-full">
                <Select
                  value={sessionId ?? "new"}
                  onValueChange={selectSession}
                  disabled={!!pending || sessionsLoading}
                >
                  <SelectTrigger
                    size="sm"
                    className="h-7 min-w-0 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0 data-[size=sm]:h-7"
                    aria-label="Sesi chat"
                    aria-busy={sessionsLoading || undefined}
                  >
                    <SelectValue
                      placeholder={sessionsLoading
                        ? "Memuat sesi…"
                        : "Chat baru"}
                      className="text-xs"
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="new">
                        <div className="flex items-center gap-2 text-xs">
                          <Plus size={12} />
                          Chat baru
                        </div>
                      </SelectItem>
                      {sessions.map((session) => (
                        <SelectItem key={session.id} value={session.id}>
                          <div className="flex min-w-0 items-center gap-2 text-xs">
                            <span className="truncate">{session.title}</span>
                            {session.source === "cursor"
                              ? (
                                <CliAgentBadge
                                  kind="cursor"
                                  label="Cursor"
                                  className="shrink-0 text-[10px]"
                                />
                              )
                              : null}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Button
                  size="icon"
                  variant={isolateOpen ? "secondary" : "ghost"}
                  onClick={() => setIsolateOpen((open) => !open)}
                  aria-label={t("terminal.isolate.open")}
                  title={t("terminal.isolate.open")}
                  aria-expanded={isolateOpen}
                  aria-controls="chat-isolate-activity"
                >
                  <SquareTerminal />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={removeSession}
                  disabled={!sessionId || !!pending}
                  aria-label="Hapus sesi chat"
                >
                  <Trash2 />
                </Button>
              </div>
            </div>

            {isolateOpen
              ? (
                <ChatIsolateActivity
                  projectId={projectId}
                  sessionId={sessionId}
                  enabled={!hidden}
                  onClose={() => setIsolateOpen(false)}
                />
              )
              : null}

            <ChatMessageList
              entries={entries}
              steps={steps}
              sending={sending}
              permissionBusy={permissionBusy}
              fontFamily={chatFontFamily}
              fontSize={chatFontSize}
              projectId={projectId}
              onOpenFile={openChangedFile}
              onDecidePermission={decidePermission}
            />

            <div className="flex flex-col gap-2 border-t p-3">
              <ChatBackgroundRunBanner
                projectId={projectId}
                sessionId={sessionId}
                enabled={!hidden && !sending && !pending}
                onStep={mergeStep}
                onAttachSession={handleAttachRunSession}
                onEnd={handleBackgroundRunEnd}
              />

              {pending && pending.changes.length > 0
                ? (
                  <div className="flex flex-col gap-2 rounded-md border bg-card p-3">
                    <p className="text-xs font-medium">
                      Perubahan menunggu review
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Diff dan tombol accept/reject tersedia di tab editor.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="self-start"
                      onClick={() =>
                        dispatchReview(pending.runId, pending.changes)}
                    >
                      Buka review
                    </Button>
                  </div>
                )
                : null}

              {reviewOffer && reviewOffer.changes.length > 0
                ? (
                  <div className="flex flex-col gap-1.5 rounded-md border border-primary/30 bg-primary/5 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-medium">
                        Perubahan sudah diterapkan
                      </p>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => setReviewOffer(null)}
                        aria-label="Tutup review perubahan"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {describeDeferredReview(reviewOffer.changes)}{" "}
                      · chat tetap bisa dilanjutkan
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 self-start text-xs"
                      onClick={() =>
                        dispatchReview(reviewOffer.runId, reviewOffer.changes, {
                          applied: true,
                        })}
                    >
                      Review &amp; revert
                    </Button>
                  </div>
                )
                : null}

              {contextLoading
                ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Spinner className="size-3" />
                    Membaca dokumen/tiket…
                  </div>
                )
                : null}

              {error
                ? <p className="text-xs text-destructive">{error}</p>
                : null}

              <div className="border-input focus-within:border-ring focus-within:ring-ring/50 flex flex-col rounded-md border bg-transparent shadow-xs focus-within:ring-[3px]">
                {attachments.length
                  ? (
                    <div className="flex flex-wrap gap-1.5 px-2 pt-2">
                      {attachments.map((item) => (
                        <div
                          key={item.id}
                          className="flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 px-1.5 py-1 text-xs"
                        >
                          {item.type === "image" && item.data
                            ? (
                              <img
                                src={item.data}
                                alt=""
                                className="size-6 rounded object-cover"
                              />
                            )
                            : item.type === "workspace"
                            ? (
                              <FileCode2 className="size-3.5 text-muted-foreground" />
                            )
                            : (
                              <FileText className="size-3.5 text-muted-foreground" />
                            )}
                          <span
                            className="max-w-40 truncate"
                            title={item.path ?? item.name}
                          >
                            {item.type === "workspace" ? item.path : item.name}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setAttachments((current) =>
                                current.filter((a) => a.id !== item.id)
                              )}
                            aria-label={`Hapus ${item.name}`}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <X className="size-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )
                  : null}
                <div className="flex items-center gap-2 px-2 pt-2">
                  <span className="w-9 shrink-0 text-[11px] text-muted-foreground">
                    Role
                  </span>
                  <Select
                    value={roleId ?? "none"}
                    onValueChange={(value) => {
                      const next = value === "none" ? null : value;
                      setRoleId(next);
                      const role = roles.find((item) => item.id === next);
                      if (
                        role?.providerId &&
                        providers.some((provider) =>
                          provider.id === role.providerId
                        )
                      ) {
                        setProviderId(role.providerId);
                      }
                    }}
                    disabled={!!pending}
                  >
                    <SelectTrigger
                      size="sm"
                      className="h-7 min-w-0 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0 data-[size=sm]:h-7"
                      aria-label="Role chat"
                    >
                      <SelectValue placeholder="Tanpa role" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="none" className="text-xs">
                          Tanpa role
                        </SelectItem>
                        {roles.map((role) => (
                          <SelectItem
                            key={role.id}
                            value={role.id}
                            className="text-xs"
                          >
                            {role.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {roleProviderId
                    ? (
                      <Badge
                        variant="outline"
                        className="h-5 shrink-0 px-1.5 text-[10px]"
                      >
                        LLM role
                      </Badge>
                    )
                    : null}
                  {mode === "build"
                    ? (
                      <Button
                        type="button"
                        size="sm"
                        variant={isolatedWorktree ? "secondary" : "ghost"}
                        className="h-7 shrink-0 gap-1 px-2 text-[10px]"
                        aria-pressed={isolatedWorktree}
                        aria-label="Run in isolated worktree"
                        onClick={() =>
                          setIsolatedWorktree((current) => !current)}
                        title="Run in isolated worktree — Build berjalan di branch + worktree sementara, working tree utama tidak tersentuh."
                      >
                        <GitBranch className="size-3" />
                        Worktree
                      </Button>
                    )
                    : null}
                </div>
                <div className="relative">
                  {skillMenuOpen
                    ? (
                      <SkillMentionMenu
                        skills={filteredSkills}
                        activeIndex={Math.min(
                          skillActiveIndex,
                          Math.max(filteredSkills.length - 1, 0),
                        )}
                        onHover={setSkillActiveIndex}
                        onSelect={applySkillMention}
                      />
                    )
                    : null}

                  {mentionMenuOpen && !skillMenuOpen
                    ? (
                      <ContextMentionMenu
                        options={mentionOptions}
                        activeIndex={Math.min(
                          mentionActiveIndex,
                          Math.max(mentionOptions.length - 1, 0),
                        )}
                        loading={mentionLoading}
                        onHover={setMentionActiveIndex}
                        onSelect={applyMentionOption}
                      />
                    )
                    : null}
                  {selectedSkill
                    ? (
                      <div className="flex items-center gap-1 px-3 pt-2">
                        <Badge
                          variant="secondary"
                          className="gap-1 font-mono text-[10px]"
                        >
                          <Sparkles className="size-3" />
                          /{selectedSkill.name}
                          <button
                            type="button"
                            className="ml-0.5 rounded-sm opacity-70 hover:opacity-100"
                            aria-label="Hapus skill"
                            onClick={() => setSelectedSkill(null)}
                          >
                            <X className="size-3" />
                          </button>
                        </Badge>
                      </div>
                    )
                    : null}

                  {mentions.length
                    ? (
                      <div className="flex flex-wrap gap-1.5 px-3 pt-2">
                        {mentions.map((mention) => (
                          <Badge
                            key={mention.id}
                            variant="secondary"
                            className="gap-1 text-[10px]"
                            title={mention.title ?? mentionChipLabel(mention)}
                          >
                            <MentionKindIcon
                              kind={mention.kind}
                              className="size-3"
                            />
                            <span className="max-w-40 truncate font-mono">
                              {mentionChipLabel(mention)}
                            </span>
                            <button
                              type="button"
                              className="ml-0.5 rounded-sm opacity-70 hover:opacity-100"
                              aria-label={`Hapus konteks ${mention.label}`}
                              onClick={() =>
                                setMentions((current) =>
                                  current.filter((item) =>
                                    item.id !== mention.id
                                  )
                                )}
                            >
                              <X className="size-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    )
                    : null}
                  <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={(event) => {
                      const value = event.target.value;
                      setInput(value);
                      const parsed = parseSlashSkill(value);
                      if (parsed.skillName) {
                        const match = enabledSkills.find((skill) =>
                          skill.name === parsed.skillName
                        );
                        if (match) setSelectedSkill(match);
                      }
                      syncSkillMenu(value, event.target.selectionStart);
                      syncMentionMenu(value, event.target.selectionStart);
                    }}
                    onKeyDown={(event) => {
                      // NEXT-3: navigasi popover `@` — sama dengan SkillMentionMenu.
                      if (
                        mentionMenuOpen && !skillMenuOpen &&
                        mentionOptions.length > 0
                      ) {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setMentionActiveIndex((index) =>
                            (index + 1) % mentionOptions.length
                          );
                          return;
                        }
                        if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setMentionActiveIndex(
                            (index) => (index - 1 + mentionOptions.length) %
                              mentionOptions.length,
                          );
                          return;
                        }
                        if (event.key === "Enter" || event.key === "Tab") {
                          event.preventDefault();
                          applyMentionOption(
                            mentionOptions[
                              Math.min(
                                mentionActiveIndex,
                                mentionOptions.length - 1,
                              )
                            ],
                          );
                          return;
                        }
                        if (event.key === "Escape") {
                          event.preventDefault();
                          setMentionMenuOpen(false);
                          return;
                        }
                      }
                      if (skillMenuOpen && filteredSkills.length > 0) {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setSkillActiveIndex((index) =>
                            (index + 1) % filteredSkills.length
                          );
                          return;
                        }
                        if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setSkillActiveIndex((index) =>
                            (index - 1 + filteredSkills.length) %
                            filteredSkills.length
                          );
                          return;
                        }
                        if (event.key === "Enter" || event.key === "Tab") {
                          event.preventDefault();
                          const option = filteredSkills[
                            Math.min(
                              skillActiveIndex,
                              filteredSkills.length - 1,
                            )
                          ];
                          if (
                            event.key === "Enter" &&
                            input.trim().toLowerCase() ===
                              `/${option.name}`.toLowerCase()
                          ) {
                            void send();
                            return;
                          }
                          applySkillMention(option);
                          return;
                        }
                        if (event.key === "Escape") {
                          event.preventDefault();
                          setSkillMenuOpen(false);
                          return;
                        }
                      }
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void send();
                      }
                    }}
                    onPaste={(event) => {
                      const files = Array.from(event.clipboardData.files);
                      if (files.length) {
                        event.preventDefault();
                        void handleFiles(files);
                        return;
                      }
                      // Opt-out: Shift+Paste selalu menempel teks mentah.
                      if (event.shiftKey) return;

                      /**
                       * Paste ringkas: seleksi baris yang baru disalin dari tab editor
                       * ditempel sebagai `path/file.ts:1-10` saja, bukan puluhan baris
                       * kode. Isi kode tetap ikut sebagai lampiran teks (chip di atas
                       * composer) supaya model menerima bagian yang diblok.
                       */
                      const snippet = matchEditorSnippet(
                        event.clipboardData.getData("text/plain"),
                      );
                      if (!snippet) return;
                      const label = snippetLabel(snippet);
                      const attached = attachments.some((item) =>
                        item.type === "text" && item.name === label
                      );
                      // Kuota lampiran habis: biarkan paste mentah supaya kode tidak hilang.
                      if (
                        !attached && attachments.length >= MAX_ATTACHMENTS
                      ) return;

                      event.preventDefault();
                      const element = textareaRef.current;
                      const start = element?.selectionStart ?? input.length;
                      const end = element?.selectionEnd ?? start;
                      const insertion = insertSnippetToken(
                        input,
                        start,
                        end,
                        label,
                      );
                      setInput(insertion.text);
                      addSnippetAttachment(snippet);
                      requestAnimationFrame(() => {
                        const node = textareaRef.current;
                        if (!node) return;
                        node.focus();
                        node.setSelectionRange(
                          insertion.caret,
                          insertion.caret,
                        );
                      });
                    }}
                    placeholder={pending
                      ? "Selesaikan persetujuan dulu…"
                      : "Tulis pesan… /skill-name · Enter kirim"}
                    disabled={!!pending}
                    rows={3}
                    className="chat-composer-input w-full resize-none border-0 bg-transparent px-3 py-2 outline-none disabled:opacity-60"
                    style={{
                      fontFamily: chatFontFamily,
                      fontSize: `${chatFontSize}px`,
                    }}
                  />
                </div>
                {/* NEXT-4: indikator context window + tombol Compact session. */}
                <ContextUsageBar
                  projectId={projectId}
                  sessionId={sessionId}
                  refreshKey={`${entries.length}-${
                    sending ? "sending" : "idle"
                  }`}
                  disabled={sending || !!pending}
                />
                <div className="flex items-center gap-1 px-2 pb-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/gif,image/webp,text/*,.md,.markdown,.json,.jsonc,.ts,.tsx,.js,.jsx,.mjs,.cjs,.css,.scss,.html,.xml,.yml,.yaml,.toml,.ini,.env,.rb,.py,.go,.rs,.java,.kt,.swift,.php,.sh,.bash,.zsh,.sql,.csv,.log,.diff,.patch"
                    className="hidden"
                    onChange={(event) => {
                      const files = event.target.files;
                      if (files) void handleFiles(Array.from(files));
                      event.target.value = "";
                    }}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7 shrink-0"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!!pending}
                    aria-label="Lampirkan file"
                    title="Lampirkan gambar/file — atau seret file dari Explorer"
                  >
                    <Paperclip />
                  </Button>
                  <Select
                    value={mode}
                    onValueChange={(value) => setMode(value as ChatMode)}
                    disabled={!!pending}
                  >
                    <SelectTrigger
                      size="sm"
                      className="h-7 w-[4.75rem] shrink-0 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0 data-[size=sm]:h-7"
                      aria-label="Mode chat"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="plan" className="text-xs">
                          Plan
                        </SelectItem>
                        <SelectItem value="build" className="text-xs">
                          Build
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Select
                    value={providerId || undefined}
                    onValueChange={setProviderId}
                    disabled={providers.length === 0 || !!pending ||
                      !!roleProviderId}
                  >
                    <SelectTrigger
                      size="sm"
                      className="h-7 min-w-0 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0 data-[size=sm]:h-7"
                      aria-label="Pilih provider / model"
                      title={roleProviderId
                        ? "Provider ditentukan oleh role"
                        : undefined}
                    >
                      <SelectValue placeholder="Provider" />
                    </SelectTrigger>
                    <SelectContent className="min-w-[14rem]">
                      {providers.map((provider) => (
                        <SelectGroup key={provider.id}>
                          <SelectLabel className="text-xs">
                            {provider.name}
                          </SelectLabel>
                          <SelectItem value={provider.id} className="text-xs">
                            <span className="flex items-center gap-2">
                              <CliProviderIcon
                                provider={provider.provider}
                                className="size-3.5"
                              />
                              <span>
                                {provider.model
                                  ? provider.model
                                  : provider.name}
                                {isCliLlmProvider(provider)
                                  ? ` ${t("settings.llm.cli.badgeParen")}`
                                  : ""}
                              </span>
                            </span>
                          </SelectItem>
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={variant}
                    onValueChange={setVariant}
                    disabled={!!pending}
                  >
                    <SelectTrigger
                      size="sm"
                      className="h-7 w-20 shrink-0 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0 data-[size=sm]:h-7"
                      aria-label="Variant model"
                    >
                      <SelectValue placeholder="Variant" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {VARIANTS.map((item) => (
                          <SelectItem
                            key={item.id}
                            value={item.id}
                            className="text-xs"
                          >
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="icon"
                    className="ml-auto size-7 shrink-0"
                    onClick={sending ? stop : send}
                    disabled={!sending && (!!pending ||
                      (!input.trim() && attachments.length === 0 &&
                        !selectedSkill) ||
                      providers.length === 0)}
                    aria-label={sending ? "Hentikan" : "Kirim"}
                    title={sending ? "Hentikan" : "Kirim"}
                  >
                    {sending ? <Square /> : <Send />}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div
          ref={sessionPanelRef}
          className="chat-sidebar-panel"
          role="tabpanel"
          aria-labelledby="chat-sidebar-tab-session"
        >
          <ChatSessionsMenu
            projectId={projectId}
            currentSessionId={sessionId}
            disabled={!!pending || sending}
            active={!hidden && sidebarTab === "session"}
            onDeleted={(ids) => {
              void refreshSessions();
              if (sessionId && ids.includes(sessionId)) {
                void selectSession("new");
              }
            }}
            onOpenSession={(id) => {
              void selectSession(id);
              setSidebarTab("chat");
            }}
            onNewSession={() => {
              void selectSession("new");
              setSidebarTab("chat");
            }}
            onResumed={() => setSidebarTab("chat")}
          />
        </div>
      </div>
    </aside>
  );
}
