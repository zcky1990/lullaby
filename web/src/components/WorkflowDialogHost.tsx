/**
 * BG-11 (in-app dialog): host dialog konfirmasi workflow dari menu tray native.
 *
 * Klik item submenu **Workflows** di menu tray dulu selalu membuka window baru
 * (window frameless kecil, atau thin client baru saat tray milik daemon) hanya
 * untuk satu dialog. Server sekarang mengirim permintaan lewat event SSE
 * `workflow.dialog` (`POST /api/tray/workflow-dialog`), dan komponen ini
 * menampilkan `WorkflowParamsDialog` di dalam window aplikasi yang **sudah
 * terbuka**:
 *
 * - dialog yang sama dengan tab Workflows (`confirmOnly` untuk workflow tanpa
 *   params → "Jalankan workflow?"),
 * - `POST …/run` baru dikirim setelah user menekan **Jalankan**,
 * - permintaan yang belum ditangani dibaca juga saat mount
 *   (`GET /api/tray/workflow-dialog/pending`), jadi dialog tidak hilang bila
 *   SSE belum tersambung / sempat putus,
 * - `reqId` di-dedupe dan permintaan dikonsumsi setelah dijalankan / ditutup.
 *
 * Window baru tetap dibuat oleh `tray-workflow-actions.ts` sebagai fallback
 * saat tidak ada window hidup (`delivered === 0`).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { WorkflowParamsDialog } from "@/components/WorkflowParamsDialog";
import { api, type LlmProvider } from "@/lib/api";
import { useEventSubscription } from "@/lib/events-provider";
import { useI18n } from "@/lib/i18n";
import {
  consumeWorkflowDialog,
  loadPendingWorkflowDialogs,
  loadTrayWorkflows,
  type TrayWorkflowDialogRequest,
  type TrayWorkflowEntry,
  workflowDialogFromEvent,
} from "@/lib/tray-workflows";

/** Nama event SSE dari server (`src/server/tray-workflow-dialog.ts`). */
const WORKFLOW_DIALOG_EVENT = "workflow.dialog";

/** Berapa lama pesan hasil (berhasil/gagal) tampil. */
const NOTICE_MS = 4_000;

/** Poll permintaan dialog yang belum dikonsumsi (fallback bila SSE di-pause). */
const WORKFLOW_DIALOG_POLL_MS = 1_500;

export function WorkflowDialogHost() {
  const { t } = useI18n();
  const [requests, setRequests] = useState<TrayWorkflowDialogRequest[]>([]);
  const [entry, setEntry] = useState<TrayWorkflowEntry | null>(null);
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const seen = useRef<Set<string>>(new Set());

  const enqueue = useCallback((request: TrayWorkflowDialogRequest | null) => {
    if (!request || seen.current.has(request.reqId)) return;
    seen.current.add(request.reqId);
    setRequests((current) => [...current, request]);
  }, []);

  useEventSubscription(WORKFLOW_DIALOG_EVENT, (event) => {
    enqueue(workflowDialogFromEvent(event));
  });

  const syncPending = useCallback(() => {
    void loadPendingWorkflowDialogs().then((pending) => pending.forEach(enqueue));
  }, [enqueue]);

  useEffect(() => {
    syncPending();
    // Event SSE dibuang saat webview tersembunyi (document.hidden), jadi
    // permintaan yang belum dikonsumsi juga diambil ulang saat window kembali
    // fokus/terlihat dan lewat poll ringan.
    const onVisible = () => {
      if (!document.hidden) syncPending();
    };
    window.addEventListener("focus", syncPending);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(syncPending, WORKFLOW_DIALOG_POLL_MS);
    return () => {
      window.removeEventListener("focus", syncPending);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [syncPending]);

  useEffect(() => {
    // Provider dibutuhkan dialog params untuk param bertipe `agent`.
    void api.listLlm()
      .then((data) => setProviders(data.providers))
      .catch(() => setProviders([]));
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const current = requests[0] ?? null;

  const finish = useCallback((request: TrayWorkflowDialogRequest) => {
    void consumeWorkflowDialog(request.reqId);
    setRequests((queue) => queue.filter((row) => row.reqId !== request.reqId));
    setEntry(null);
    setBusy(false);
  }, []);

  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    setEntry(null);
    void loadTrayWorkflows()
      .then((entries) => {
        if (cancelled) return;
        const found = entries.find((row) =>
          row.projectId === current.projectId && row.slug === current.slug
        ) ?? null;
        if (!found) {
          setNotice(`${current.slug}: ${t("panel.workflowParams.missing")}`);
          finish(current);
          return;
        }
        setEntry(found);
      })
      .catch(() => {
        if (cancelled) return;
        setNotice(t("panel.workflows.failed"));
        finish(current);
      });
    return () => {
      cancelled = true;
    };
  }, [current, finish, t]);

  const submit = useCallback((values: Record<string, string>) => {
    const request = current;
    const workflow = entry;
    if (!request || !workflow) return;
    setBusy(true);
    void api.runWorkflow(request.projectId, request.slug, { params: values })
      .then(() => {
        setNotice(t("panel.workflows.started", { name: workflow.name }));
      })
      .catch(() => {
        setNotice(t("panel.workflows.startFailed", { name: workflow.name }));
      })
      .finally(() => {
        finish(request);
      });
  }, [current, entry, finish, t]);

  return (
    <>
      <WorkflowParamsDialog
        open={current !== null && entry !== null}
        params={entry?.params ?? []}
        workflowName={entry?.name ?? ""}
        providers={providers}
        running={busy}
        onOpenChange={(open) => {
          if (open || busy) return;
          if (current) finish(current);
        }}
        onConfirm={submit}
      />
      {notice
        ? (
          <div
            role="status"
            className="fixed bottom-3 right-3 z-50 rounded-md border border-border bg-background px-3 py-2 text-[11px] text-muted-foreground shadow-md"
          >
            {notice}
          </div>
        )
        : null}
    </>
  );
}
