/**
 * BG-10: daftar workflow di popover panel tray (`/panel/sessions`).
 *
 * Klik ikon tray membuka panel sesi (BG-9); bagian ini menambahkan daftar
 * workflow yang bisa dijalankan dari panel. **Semua** workflow lewat
 * `WorkflowParamsDialog` dulu (dialog yang sama dengan tab Workflows) sebagai
 * konfirmasi:
 * - dengan `params` → nilai param diisi di dialog itu,
 * - tanpa `params` → dialog berisi nama workflow + tombol Jalankan.
 *
 * Daftar diambil dari `GET /api/tray/workflows` (satu request; server yang
 * membaca berkas YAML karena panel tidak punya DB).
 */
import { useCallback, useEffect, useState } from "react";
import { Play, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WorkflowParamsDialog } from "@/components/WorkflowParamsDialog";
import { api, ApiError, type LlmProvider } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { loadTrayWorkflows, type TrayWorkflowEntry, workflowEntryKey } from "@/lib/tray-workflows";

/** Berapa lama pesan hasil (berhasil/gagal) tampil di panel. */
const NOTICE_MS = 4_000;

export function TrayWorkflowList() {
  const { t } = useI18n();
  const [entries, setEntries] = useState<TrayWorkflowEntry[] | null>(null);
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [error, setError] = useState<"unauthorized" | "failed" | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [dialog, setDialog] = useState<TrayWorkflowEntry | null>(null);

  const refresh = useCallback(async () => {
    try {
      setEntries(await loadTrayWorkflows());
      setError(null);
    } catch (err) {
      // 401 = cookie `app_token` tidak terbawa ke webview popover panel.
      setError(err instanceof ApiError && err.status === 401 ? "unauthorized" : "failed");
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Provider dibutuhkan dialog params untuk param bertipe `agent`.
    void api.listLlm()
      .then((data) => setProviders(data.providers))
      .catch(() => setProviders([]));
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const run = useCallback((entry: TrayWorkflowEntry, params: Record<string, string>) => {
    setBusyKey(workflowEntryKey(entry));
    setNotice(null);
    void api.runWorkflow(entry.projectId, entry.slug, { params })
      .then(() => {
        setNotice({ ok: true, text: t("panel.workflows.started", { name: entry.name }) });
      })
      .catch(() => {
        setNotice({ ok: false, text: t("panel.workflows.startFailed", { name: entry.name }) });
      })
      .finally(() => {
        setBusyKey(null);
      });
  }, [t]);

  const start = useCallback((entry: TrayWorkflowEntry) => {
    // BG-11 (fix): selalu lewat dialog konfirmasi, termasuk workflow tanpa
    // params — klik "Jalankan" tidak boleh langsung `POST …/run` tanpa umpan
    // balik. Untuk workflow ber-params, nilai default bisa saja bukan yang
    // diinginkan (mis. `dry_run=1` di release-checklist).
    setDialog(entry);
  }, []);

  const count = entries?.length ?? 0;

  return (
    <section className="flex flex-col gap-2">
      <header className="flex items-center justify-between gap-2">
        <div className="flex flex-col">
          <h2 className="text-xs font-semibold">{t("panel.workflows.title")}</h2>
          <p className="text-[11px] text-muted-foreground">
            {t("panel.workflows.count", { count })}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          onClick={() => void refresh()}
          aria-label={t("panel.workflows.reload")}
          title={t("panel.workflows.reload")}
        >
          <RefreshCw className="size-3.5" />
        </Button>
      </header>

      {error === "unauthorized"
        ? (
          <p className="text-xs text-muted-foreground">
            {t("panel.workflows.unauthorized")}
          </p>
        )
        : error === "failed"
        ? <p className="text-xs text-muted-foreground">{t("panel.workflows.failed")}</p>
        : entries === null
        ? <p className="text-xs text-muted-foreground">{t("panel.workflows.loading")}</p>
        : count === 0
        ? <p className="text-xs text-muted-foreground">{t("panel.workflows.empty")}</p>
        : (
          <ul className="flex flex-col gap-1.5">
            {entries.map((entry) => {
              const key = workflowEntryKey(entry);
              return (
                <li
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-2 py-1.5"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-[11px] font-medium">{entry.name}</span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {entry.projectName ? `${entry.projectName} · ` : ""}
                      {entry.slug}
                      {entry.requiresParams ? ` · ${t("panel.workflows.needsParams")}` : ""}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 text-xs"
                    disabled={busyKey !== null}
                    onClick={() => start(entry)}
                    aria-label={t("panel.workflows.runNamed", { name: entry.name })}
                  >
                    {busyKey === key ? <Spinner /> : <Play className="size-3" />}
                    {t("panel.workflows.run")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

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
        open={dialog !== null}
        params={dialog?.params ?? []}
        workflowName={dialog?.name ?? ""}
        providers={providers}
        running={busyKey !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        onConfirm={(values) => {
          const entry = dialog;
          setDialog(null);
          if (entry) run(entry, values);
        }}
      />
    </section>
  );
}
