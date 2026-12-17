/**
 * BG-11: dialog params workflow untuk jalur **menu tray native**
 * (`/panel/workflow-params?projectId=…&slug=…`).
 *
 * Popover panel (BG-10) menampilkan daftar workflow + dialog params di dalam
 * panel. Bila runtime tidak punya `tray.attachPanel` (menu native), klik item
 * submenu **Workflows** untuk workflow ber-`params` membuka halaman ini di
 * window frameless kecil (`src/desktop/workflow-params-window.ts`) atau di thin
 * client daemon (`LULLABY_THIN_CLIENT_OPEN_PATH`).
 *
 * Komponennya sengaja setipis mungkin: ambil `projectId`/`slug` dari query,
 * cari entrinya di `GET /api/tray/workflows`, lalu render `WorkflowParamsDialog`
 * yang sama dengan tab Workflows. Setelah dijalankan (atau dibatalkan) window
 * ditutup lewat binding `panelAction`.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { WorkflowParamsDialog } from "@/components/WorkflowParamsDialog";
import { api, ApiError, type LlmProvider } from "@/lib/api";
import { callPanelAction, hasPanelBindings } from "@/lib/bindings";
import { useI18n } from "@/lib/i18n";
import { loadTrayWorkflows, type TrayWorkflowEntry } from "@/lib/tray-workflows";

type PanelStatus = "loading" | "ready" | "missing" | "unauthorized" | "failed";

/** `{ projectId, slug }` dari query string; `null` bila tidak lengkap. */
function readTarget(): { projectId: string; slug: string } | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const projectId = (params.get("projectId") ?? "").trim();
    const slug = (params.get("slug") ?? "").trim();
    return projectId && slug ? { projectId, slug } : null;
  } catch {
    return null;
  }
}

export function WorkflowParamsPanel() {
  const { t } = useI18n();
  const target = useMemo(readTarget, []);
  const [entry, setEntry] = useState<TrayWorkflowEntry | null>(null);
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [status, setStatus] = useState<PanelStatus>("loading");
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  /** Tutup window params: binding desktop dulu, lalu `window.close()` (browser). */
  const closeWindow = useCallback(async () => {
    if (await callPanelAction("close")) return;
    try {
      window.close();
    } catch {
      // browser biasa boleh menolak menutup window
    }
  }, []);

  useEffect(() => {
    document.title = t("panel.workflowParams.title");
  }, [t]);

  useEffect(() => {
    if (!target) {
      setStatus("missing");
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const entries = await loadTrayWorkflows();
        if (cancelled) return;
        const found = entries.find((item) =>
          item.projectId === target.projectId && item.slug === target.slug
        ) ?? null;
        setEntry(found);
        setStatus(found ? "ready" : "missing");
      } catch (error) {
        if (cancelled) return;
        setStatus(error instanceof ApiError && error.status === 401 ? "unauthorized" : "failed");
      }
    })();
    // Provider dibutuhkan dialog params untuk param bertipe `agent`.
    void api.listLlm()
      .then((data) => {
        if (!cancelled) setProviders(data.providers);
      })
      .catch(() => {
        if (!cancelled) setProviders([]);
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const confirm = useCallback((values: Record<string, string>) => {
    const current = entry;
    if (!current) return;
    setRunning(true);
    setNotice(null);
    void api.runWorkflow(current.projectId, current.slug, { params: values })
      .then(() => {
        setNotice({ ok: true, text: t("panel.workflows.started", { name: current.name }) });
        // Workflow sudah jalan: dialog params tidak punya sisa tugas.
        void closeWindow();
      })
      .catch(() => {
        setNotice({ ok: false, text: t("panel.workflows.startFailed", { name: current.name }) });
      })
      .finally(() => {
        setRunning(false);
      });
  }, [closeWindow, entry, t]);

  return (
    <div className="flex h-screen w-screen flex-col gap-2 bg-background p-3 text-foreground">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <h1 className="truncate text-xs font-semibold">{t("panel.workflowParams.title")}</h1>
          {entry
            ? (
              <p className="truncate text-[11px] text-muted-foreground">
                {entry.name} · {entry.slug}
              </p>
            )
            : null}
        </div>
        {hasPanelBindings() && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 text-xs"
            onClick={() => void closeWindow()}
          >
            {t("common.close")}
          </Button>
        )}
      </header>

      {status === "loading"
        ? <p className="text-xs text-muted-foreground">{t("panel.workflows.loading")}</p>
        : status === "missing"
        ? <p className="text-xs text-muted-foreground">{t("panel.workflowParams.missing")}</p>
        : status === "unauthorized"
        ? <p className="text-xs text-muted-foreground">{t("panel.workflows.unauthorized")}</p>
        : status === "failed"
        ? <p className="text-xs text-muted-foreground">{t("panel.workflows.failed")}</p>
        : null}

      {notice
        ? (
          <p
            className={notice.ok ? "text-[11px] text-muted-foreground" : "text-[11px] text-destructive"}
          >
            {notice.text}
          </p>
        )
        : null}

      <WorkflowParamsDialog
        open={status === "ready" && entry !== null}
        params={entry?.params ?? []}
        workflowName={entry?.name ?? ""}
        providers={providers}
        running={running}
        onOpenChange={(open) => {
          if (!open && !running) void closeWindow();
        }}
        onConfirm={confirm}
      />
    </div>
  );
}
