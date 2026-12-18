import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  GitBranch,
  ScrollText,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { readActiveProjectId } from "@/lib/active-project";
import { useI18n } from "@/lib/i18n";
import {
  canFinalize,
  compactText,
  docStudioErrorKey,
  supportsRepoContext,
} from "@/lib/doc-studio";
import { docStudioApi, type DocStudioDraft, type DocTemplate } from "@/lib/doc-studio-api";
import { cn } from "@/lib/utils";

/**
 * Semua prop opsional:
 * - `ActivityBar` merender tanpa prop → panel membaca project aktif dari
 *   localStorage (`rnd.activeProjectId:v1`) dan mengecek document workspace
 *   lewat `GET /api/projects/:id`.
 * - Shell (`App.tsx`) boleh memberi prop eksplisit bila wiring panel ditambahkan
 *   ke sana nanti.
 */
export interface DocStudioPanelProps {
  projectId?: string | null;
  documentWorkspaceReady?: boolean;
  onSelectLocalDocument?: (path: string, title: string) => void;
}

type Busy = "start" | "turn" | "finalize" | "load" | "breakdown" | null;

function errorCode(error: unknown): string {
  return (error as Error)?.message ?? String(error);
}

/**
 * Menu Doc Studio: pilih tipe dokumen → interview AI → generate → simpan ke
 * document workspace project (muncul di menu Document).
 *
 * NEXT-18: jawaban interview di-stream (token bertahap + tombol Hentikan),
 * opsi "Izinkan baca kode workspace" (read-only), dan setelah dokumen tersimpan
 * ada aksi "Buka di Tab Document" + "Breakdown ke Epic & Tiket".
 */
export function DocStudioPanel({
  projectId,
  documentWorkspaceReady,
  onSelectLocalDocument,
}: DocStudioPanelProps = {}) {
  const { t } = useI18n();
  const [activeId, setActiveId] = useState<string | null>(projectId ?? null);
  const [workspaceReady, setWorkspaceReady] = useState(documentWorkspaceReady ?? true);
  const [hasCodeWorkspace, setHasCodeWorkspace] = useState(false);
  const [useWorkspace, setUseWorkspace] = useState(false);
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  const [roleNames, setRoleNames] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<DocStudioDraft[]>([]);
  const [draft, setDraft] = useState<DocStudioDraft | null>(null);
  const [answer, setAnswer] = useState("");
  const [streamText, setStreamText] = useState("");
  const [pendingUser, setPendingUser] = useState("");
  const [breakdownKeys, setBreakdownKeys] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<Busy>("load");
  const [error, setError] = useState<string | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  /** Kode error API yang dikenal diterjemahkan ke pesan + langkah perbaikan. */
  const describe = useCallback(
    (err: unknown): string => {
      const code = errorCode(err);
      const key = docStudioErrorKey(code);
      return key ? t(key) : code;
    },
    [t],
  );

  useEffect(() => {
    const id = projectId ?? readActiveProjectId();
    setActiveId(id);
    if (!id) return;
    if (documentWorkspaceReady !== undefined) setWorkspaceReady(documentWorkspaceReady);
    let cancelled = false;
    api
      .projectDetail(id)
      .then((detail) => {
        if (cancelled) return;
        if (documentWorkspaceReady === undefined) {
          setWorkspaceReady(Boolean(detail.project.document_path));
        }
        setHasCodeWorkspace(Boolean(detail.project.workspace_path));
      })
      .catch(() => {
        if (cancelled) return;
        if (documentWorkspaceReady === undefined) setWorkspaceReady(false);
        setHasCodeWorkspace(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, documentWorkspaceReady]);

  // Stream yang masih berjalan dibatalkan saat panel ditutup.
  useEffect(() => () => abortRef.current?.abort(), []);

  const load = useCallback(async () => {
    if (!activeId) {
      setTemplates([]);
      setDrafts([]);
      setDraft(null);
      setBusy(null);
      return;
    }
    setBusy("load");
    setError(null);
    try {
      const [templatesRes, draftsRes, settingsRes] = await Promise.all([
        docStudioApi.templates(),
        docStudioApi.listDrafts(activeId),
        docStudioApi.getSettings(),
      ]);
      setTemplates(templatesRes.templates);
      setDrafts(draftsRes.drafts);
      setRoleNames(
        Object.fromEntries(settingsRes.roles.map((role) => [role.id, role.name])),
      );
    } catch (err) {
      setError(t("docStudio.loadError", { message: describe(err) }));
    } finally {
      setBusy(null);
    }
  }, [activeId, describe, t]);

  useEffect(() => {
    setDraft(null);
    setAnswer("");
    void load();
  }, [load]);

  useEffect(() => {
    const node = transcriptRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [draft?.transcript.length, busy, streamText.length]);

  const activeTemplate = useMemo(
    () => (draft ? templates.find((item) => item.id === draft.typeId) ?? null : null),
    [draft, templates],
  );

  const start = async (template: DocTemplate) => {
    if (!activeId) return;
    setBusy("start");
    setError(null);
    setBreakdownKeys(null);
    try {
      const res = await docStudioApi.createDraft(activeId, {
        typeId: template.id,
        ...(useWorkspace ? { useWorkspace: true } : {}),
      });
      setDraft(res.draft);
      setDrafts((current) => [res.draft, ...current.filter((item) => item.id !== res.draft.id)]);
    } catch (err) {
      setError(t("docStudio.startError", { message: describe(err) }));
    } finally {
      setBusy(null);
    }
  };

  const resume = async (target: DocStudioDraft) => {
    if (!activeId) return;
    setBusy("load");
    setError(null);
    setBreakdownKeys(null);
    try {
      const res = await docStudioApi.getDraft(activeId, target.id);
      setDraft(res.draft);
    } catch (err) {
      setError(t("docStudio.loadError", { message: describe(err) }));
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    const message = answer.trim();
    if (!activeId || !draft || !message) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy("turn");
    setError(null);
    setAnswer("");
    setPendingUser(message);
    setStreamText("");
    try {
      const res = await docStudioApi.sendTurnStream(
        activeId,
        draft.id,
        { message, ...(useWorkspace ? { useWorkspace: true } : {}) },
        {
          signal: controller.signal,
          onDelta: (delta) => setStreamText((current) => current + delta),
        },
      );
      setDraft(res.draft);
      setDrafts((current) =>
        current.map((item) => (item.id === res.draft.id ? res.draft : item))
      );
    } catch (err) {
      // Dibatalkan user: draft di server tidak berubah, jawaban dikembalikan ke
      // kotak input supaya bisa dikirim ulang tanpa mengetik lagi.
      setAnswer(message);
      if (!controller.signal.aborted) {
        setError(t("docStudio.turnError", { message: describe(err) }));
      }
    } finally {
      setStreamText("");
      setPendingUser("");
      abortRef.current = null;
      setBusy(null);
    }
  };

  const stop = () => {
    abortRef.current?.abort();
  };

  const finalize = async () => {
    if (!activeId || !draft) return;
    setBusy("finalize");
    setError(null);
    setBreakdownKeys(null);
    try {
      const res = await docStudioApi.finalize(
        activeId,
        draft.id,
        undefined,
        useWorkspace ? { useWorkspace: true } : {},
      );
      setDraft(res.draft);
      setDrafts((current) =>
        current.map((item) => (item.id === res.draft.id ? res.draft : item))
      );
      onSelectLocalDocument?.(res.document.path, res.document.title);
    } catch (err) {
      setError(t("docStudio.finalizeError", { message: describe(err) }));
    } finally {
      setBusy(null);
    }
  };

  /**
   * NEXT-18: dokumen final → epic + tiket (PROD-8 `breakdown.ts` lewat
   * `POST /api/projects/:id/ticket-breakdown`).
   */
  const breakdown = async () => {
    if (!activeId || !draft?.documentPath) return;
    setBusy("breakdown");
    setError(null);
    setBreakdownKeys(null);
    try {
      const { document } = await api.getLocalDocument(activeId, draft.documentPath);
      const res = await api.breakdownTickets(activeId, {
        title: document.title,
        content: document.content,
      });
      setBreakdownKeys(res.tickets.map((ticket) => ticket.key));
    } catch (err) {
      setError(t("docStudio.breakdownError", { message: describe(err) }));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (target: DocStudioDraft) => {
    if (!activeId) return;
    try {
      await docStudioApi.deleteDraft(activeId, target.id);
      setDrafts((current) => current.filter((item) => item.id !== target.id));
      setDraft((current) => (current?.id === target.id ? null : current));
    } catch (err) {
      setError(t("docStudio.loadError", { message: describe(err) }));
    }
  };

  const roleLabel = (roleId: string | null): string => {
    const name = roleId ? roleNames[roleId] : undefined;
    return name ? t("docStudio.roleLabel", { role: name }) : t("docStudio.roleNone");
  };

  const finalizeAllowed = draft
    ? canFinalize({
      status: draft.status,
      transcript: draft.transcript,
      busy: busy !== null,
    })
    : false;
  const blocked = !activeId || !workspaceReady;

  return (
    <>
      <PanelHeader title={t("docStudio.title")} count={drafts.length} />
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {!activeId ? (
          <p className="px-2 text-xs text-muted-foreground">{t("docStudio.noProject")}</p>
        ) : null}
        {activeId && !workspaceReady ? (
          <p className="px-2 text-xs text-destructive">{t("docStudio.noWorkspace")}</p>
        ) : null}
        {error ? <p className="px-2 text-xs text-destructive">{error}</p> : null}

        {!draft ? (
          <>
            <div className="px-2">
              <p className="text-xs font-medium">{t("docStudio.pickTitle")}</p>
              <p className="text-xs text-muted-foreground">{t("docStudio.pickHint")}</p>
            </div>
            <div className="flex flex-col gap-1">
              {templates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  disabled={blocked || busy !== null}
                  onClick={() => void start(template)}
                  className={cn(
                    "flex items-start gap-2 rounded-md px-2 py-2 text-left transition-colors",
                    "hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50",
                  )}
                >
                  <ScrollText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-xs font-medium">{template.label}</span>
                    <span className="line-clamp-2 text-[11px] text-muted-foreground">
                      {template.description}
                    </span>
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-2 px-2">
              <p className="text-xs font-medium">{t("docStudio.draftsTitle")}</p>
            </div>
            {drafts.length === 0 ? (
              <p className="px-2 text-[11px] text-muted-foreground">{t("docStudio.noDrafts")}</p>
            ) : (
              <div className="flex flex-col gap-1">
                {drafts.map((item) => (
                  <div
                    key={item.id}
                    className="group flex items-center gap-1 rounded-md px-2 py-1 hover:bg-accent"
                  >
                    <button
                      type="button"
                      onClick={() => void resume(item)}
                      disabled={busy !== null}
                      className="flex min-w-0 flex-1 flex-col items-start text-left"
                    >
                      <span className="truncate text-xs">{item.title}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {t(`docStudio.status.${item.status}`)}
                        {item.updatedAt ? ` · ${item.updatedAt}` : ""}
                      </span>
                    </button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6 opacity-0 group-hover:opacity-100"
                      title={t("docStudio.deleteDraft")}
                      aria-label={t("docStudio.deleteDraft")}
                      onClick={() => void remove(item)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex items-center gap-1">
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                title={t("docStudio.back")}
                aria-label={t("docStudio.back")}
                onClick={() => {
                  setDraft(null);
                  setAnswer("");
                  setError(null);
                  setBreakdownKeys(null);
                  setStreamText("");
                  setPendingUser("");
                }}
              >
                <ArrowLeft className="size-4" />
              </Button>
              <span className="truncate text-xs font-medium">
                {activeTemplate?.label ?? draft.typeId}
              </span>
              <Badge variant="secondary" className="ml-auto h-5 px-1.5 text-[10px]">
                {t(`docStudio.status.${draft.status}`)}
              </Badge>
            </div>
            <p className="px-1 text-[10px] text-muted-foreground">{roleLabel(draft.roleId)}</p>

            <div
              ref={transcriptRef}
              className="flex min-h-32 flex-1 flex-col gap-2 overflow-y-auto rounded-md border bg-muted/20 p-2"
            >
              {draft.transcript.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  {t("docStudio.emptyTranscript")}
                </p>
              ) : null}
              {draft.transcript.map((turn, index) => (
                <div
                  key={`${index}-${turn.role}`}
                  className={cn(
                    "max-w-[92%] rounded-lg px-2 py-1.5 text-[11px] whitespace-pre-wrap",
                    turn.role === "user"
                      ? "ml-auto bg-primary text-primary-foreground"
                      : "bg-background/80 text-foreground",
                  )}
                >
                  {compactText(turn.content)}
                </div>
              ))}
              {pendingUser ? (
                <div className="ml-auto max-w-[92%] rounded-lg bg-primary px-2 py-1.5 text-[11px] whitespace-pre-wrap text-primary-foreground">
                  {compactText(pendingUser)}
                </div>
              ) : null}
              {streamText ? (
                <div className="max-w-[92%] rounded-lg bg-background/80 px-2 py-1.5 text-[11px] whitespace-pre-wrap text-foreground">
                  {compactText(streamText)}
                </div>
              ) : null}
              {busy === "turn" && !streamText ? (
                <p className="text-[11px] text-muted-foreground">{t("docStudio.sending")}</p>
              ) : null}
            </div>

            {draft.status === "ready" ? (
              <p className="flex items-center gap-1 px-1 text-[10px] text-primary">
                <Sparkles className="size-3" />
                {t("docStudio.readyHint")}
              </p>
            ) : null}

            {draft.status === "saved" && draft.documentPath ? (
              <>
                <p className="px-1 text-[10px] text-muted-foreground">
                  {t("docStudio.savedAt", { path: draft.documentPath })}
                </p>
                <div className="flex flex-col gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    data-icon="inline-start"
                    disabled={!onSelectLocalDocument}
                    title={onSelectLocalDocument ? undefined : t("docStudio.openTabUnavailable")}
                    onClick={() => onSelectLocalDocument?.(draft.documentPath!, draft.title)}
                  >
                    <ScrollText />
                    {t("docStudio.openInDocumentTab")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    data-icon="inline-start"
                    disabled={busy !== null}
                    onClick={() => void breakdown()}
                  >
                    {busy === "breakdown" ? <Spinner /> : <GitBranch />}
                    {busy === "breakdown" ? t("docStudio.breakingDown") : t("docStudio.breakdown")}
                  </Button>
                </div>
                {breakdownKeys ? (
                  <p className="px-1 text-[10px] text-primary">
                    {breakdownKeys.length
                      ? t("docStudio.breakdownDone", {
                        count: breakdownKeys.length,
                        keys: breakdownKeys.join(", "),
                      })
                      : t("docStudio.breakdownEmpty")}
                  </p>
                ) : null}
              </>
            ) : null}

            {draft.status !== "saved" ? (
              <>
                {activeTemplate && supportsRepoContext(activeTemplate.id) ? (
                  <label
                    className={cn(
                      "flex items-start gap-2 rounded-md border px-2 py-1.5 text-[11px]",
                      hasCodeWorkspace ? "cursor-pointer" : "opacity-60",
                    )}
                    title={hasCodeWorkspace
                      ? t("docStudio.repoContextHint")
                      : t("docStudio.repoContextUnavailable")}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={useWorkspace && hasCodeWorkspace}
                      disabled={!hasCodeWorkspace || busy !== null}
                      onChange={(event) => setUseWorkspace(event.target.checked)}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium">{t("docStudio.repoContext")}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {hasCodeWorkspace
                          ? t("docStudio.repoContextHint")
                          : t("docStudio.repoContextUnavailable")}
                      </span>
                    </span>
                  </label>
                ) : null}
                <textarea
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  rows={3}
                  placeholder={t("docStudio.answerPlaceholder")}
                  aria-label={t("docStudio.answerPlaceholder")}
                  className="w-full resize-none rounded-md border bg-background px-2 py-1.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
                <div className="flex items-center gap-1">
                  {busy === "turn" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      data-icon="inline-start"
                      onClick={() => stop()}
                    >
                      <Square />
                      {t("docStudio.stop")}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      data-icon="inline-start"
                      disabled={!answer.trim() || busy !== null}
                      onClick={() => void send()}
                    >
                      <Send />
                      {t("docStudio.send")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    data-icon="inline-start"
                    disabled={!finalizeAllowed}
                    onClick={() => void finalize()}
                  >
                    {busy === "finalize" ? <Spinner /> : <Wand2 />}
                    {busy === "finalize" ? t("docStudio.finalizing") : t("docStudio.finalize")}
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        )}

        {busy === "start" ? (
          <p className="px-2 text-[11px] text-muted-foreground">{t("docStudio.sending")}</p>
        ) : null}
      </div>
    </>
  );
}
