/**
 * BG-9: panel sesi ringan untuk popover di bawah ikon tray (`tray.attachPanel`,
 * route `/panel/sessions`).
 *
 * Sengaja **tidak** memakai shell aplikasi (`App.tsx`, tab, events provider):
 * popover 360×480 harus murah dirender dan tidak butuh state project. Yang
 * ditampilkan hanya daftar run aktif (`GET /api/chat/runs/active`) plus tombol
 * **Cancel** per run, **Cancel all**, **Quit**, dan **Close**.
 *
 * BG-10: di bawah daftar sesi ada `TrayWorkflowList` — daftar workflow yang
 * bisa dijalankan langsung dari tray (workflow ber-params membuka dialog
 * params dulu).
 *
 * Aksi dikirim lewat binding `panelAction` bila ada (popover desktop: tidak
 * butuh cookie sesi), dan jatuh ke HTTP (`cancelChatRun` / `POST /quit?force=1`)
 * bila dibuka di browser biasa.
 */
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { TrayWorkflowList } from "@/components/TrayWorkflowList";
import { ApiError } from "@/lib/api";
import { cancelChatRun, listActiveChatRuns, quitAppNow } from "@/lib/chat-run-api";
import type { ChatRunSummary } from "@/lib/chat-run-stream";
import { callPanelAction, hasPanelBindings } from "@/lib/bindings";
import { useI18n } from "@/lib/i18n";

/** Interval polling ringan: panel hanya butuh jumlah/daftar run yang segar. */
const POLL_MS = 3_000;

export function SessionsPanel() {
  const { t } = useI18n();
  const [runs, setRuns] = useState<ChatRunSummary[] | null>(null);
  const [error, setError] = useState<"unauthorized" | "failed" | null>(null);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);
  const panel = hasPanelBindings();

  const refresh = useCallback(async () => {
    try {
      const next = await listActiveChatRuns();
      setRuns(next);
      setError(null);
    } catch (err) {
      // 401 = cookie `app_token` tidak terbawa ke webview popover; tampilkan
      // petunjuk, bukan layar kosong tanpa penjelasan.
      setError(err instanceof ApiError && err.status === 401 ? "unauthorized" : "failed");
    }
  }, []);

  useEffect(() => {
    document.title = t("panel.sessions.title");
  }, [t]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const cancelOne = useCallback(async (run: ChatRunSummary) => {
    setBusyRunId(run.runId);
    try {
      await cancelChatRun(run.projectId, run.runId).catch(() => null);
      await refresh();
    } finally {
      setBusyRunId(null);
    }
  }, [refresh]);

  const cancelAll = useCallback(async () => {
    if (await callPanelAction("cancel")) return;
    for (const run of runs ?? []) {
      await cancelChatRun(run.projectId, run.runId).catch(() => null);
    }
    await refresh();
  }, [refresh, runs]);

  const quit = useCallback(async () => {
    if (await callPanelAction("quit")) return;
    await quitAppNow();
  }, []);

  const count = runs?.length ?? 0;

  return (
    <div className="flex h-screen w-screen flex-col gap-2 bg-background p-3 text-foreground">
      <header className="flex items-center justify-between gap-2">
        <div className="flex flex-col">
          <h1 className="text-xs font-semibold">{t("panel.sessions.title")}</h1>
          <p className="text-[11px] text-muted-foreground">
            {t("panel.sessions.count", { count })}
          </p>
        </div>
        {panel && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            onClick={() => void callPanelAction("close")}
          >
            {t("panel.sessions.close")}
          </Button>
        )}
      </header>

      <div className="flex flex-1 flex-col gap-3 overflow-y-auto">
        <div>
          {error === "unauthorized"
            ? (
              <p className="text-xs text-muted-foreground">
                {t("panel.sessions.unauthorized")}
              </p>
            )
            : error === "failed"
            ? (
              <p className="text-xs text-muted-foreground">{t("panel.sessions.failed")}</p>
            )
            : runs === null
            ? <p className="text-xs text-muted-foreground">{t("panel.sessions.loading")}</p>
            : count === 0
            ? <p className="text-xs text-muted-foreground">{t("panel.sessions.empty")}</p>
            : (
              <ul className="flex flex-col gap-1.5">
                {runs.map((run) => (
                  <li
                    key={run.runId}
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-2 py-1.5"
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate text-[11px] font-medium">{run.runId}</span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {run.status}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 text-xs"
                      disabled={busyRunId === run.runId}
                      onClick={() => void cancelOne(run)}
                    >
                      {t("panel.sessions.cancel")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
        </div>

        {/* BG-10: daftar workflow + dialog params, langsung dari klik tray. */}
        <div className="border-t border-border/60 pt-2">
          <TrayWorkflowList />
        </div>
      </div>

      <footer className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={count === 0}
          onClick={() => void cancelAll()}
        >
          {t("panel.sessions.cancelAll")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => void quit()}
        >
          {t("panel.sessions.quit")}
        </Button>
      </footer>
    </div>
  );
}
