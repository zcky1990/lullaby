/**
 * Kelola sesi chat — hapus **beberapa** sesi sekaligus.
 *
 * Trigger-nya satu tombol kecil ("Kelola sesi") + dialog berisi daftar sesi
 * dengan checkbox; penghapusan memanggil
 * `POST /api/projects/:id/chat/sessions/bulk-delete` (satu transaksi, lihat
 * `src/db/chat-sessions-bulk.ts`).
 *
 * Catatan pemasangan: komponen ini dirender dari `ChatBackgroundRunBanner`
 * (footer composer `ChatSidebar`) karena `ChatSidebar.tsx` terlalu besar untuk
 * disunting tanpa memecah file. Konsekuensinya daftar sesi milik `ChatSidebar`
 * (dropdown pemilih sesi) tidak ikut termuat ulang sampai refresh berikutnya
 * (setiap kirim chat / ganti project) — id yang sudah dihapus akan menjawab 404
 * dan memunculkan pesan error di sidebar bila dipilih.
 */
import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api, type ChatSession } from "@/lib/api";
import { formatApiError } from "@/lib/api-error";
import { useI18n } from "@/lib/i18n";

interface Props {
  projectId: string | null;
  /** Sesi yang sedang terbuka di sidebar — ditandai di daftar. */
  currentSessionId?: string | null;
  /** true = panel chat tersembunyi atau stream `POST /chat` lokal aktif. */
  disabled?: boolean;
}

/**
 * `updated_at` SQLite (`YYYY-MM-DD HH:MM:SS`, UTC) → waktu lokal.
 * Nilai yang tidak bisa di-parse dikembalikan kosong supaya baris tetap rapi.
 */
function formatWhen(value: string | undefined): string {
  if (!value) return "";
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleString();
  } catch {
    return "";
  }
}

export function ChatSessionsManager({ projectId, currentSessionId, disabled }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async (targetProjectId: string) => {
    setLoading(true);
    try {
      const result = await api.listChatSessions(targetProjectId);
      setSessions(result.sessions);
      // Buang pilihan yang sesinya sudah tidak ada (mis. dihapus di tempat lain).
      setSelected((current) => {
        if (current.size === 0) return current;
        const alive = new Set(result.sessions.map((session) => session.id));
        const next = new Set<string>();
        for (const id of current) if (alive.has(id)) next.add(id);
        return next;
      });
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !projectId) return;
    setError(undefined);
    void load(projectId);
  }, [open, projectId, load]);

  const allSelected = sessions.length > 0 && selected.size === sessions.length;

  const toggleOne = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set<string>() : new Set(sessions.map((session) => session.id)));
  };

  const removeSelected = async () => {
    if (!projectId || busy || selected.size === 0) return;
    const ids = [...selected];
    if (!confirm(t("chat.sessions.deleteManyConfirm", { count: ids.length }))) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.deleteChatSessions(projectId, ids);
      const removed = new Set(result.sessionIds);
      setSessions((current) => current.filter((session) => !removed.has(session.id)));
      setSelected(new Set<string>());
      await load(projectId);
    } catch (e) {
      setError(t("chat.sessions.manageFailed", { error: formatApiError(e) }));
    } finally {
      setBusy(false);
    }
  };

  if (!projectId) return null;

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 self-start px-1.5 text-[11px] text-muted-foreground"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <Trash2 className="size-3" />
        {t("chat.sessions.manage")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy && !next) return;
          setOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">{t("chat.sessions.manageTitle")}</DialogTitle>
            <DialogDescription>{t("chat.sessions.manageHint")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-[11px]"
                disabled={sessions.length === 0 || busy}
                onClick={toggleAll}
              >
                {allSelected ? t("chat.sessions.clearSelection") : t("chat.sessions.selectAll")}
              </Button>
              <span className="text-[11px] text-muted-foreground">
                {t("chat.sessions.selectedCount", { count: selected.size })}
              </span>
            </div>
            <div className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md border p-1">
              {loading
                ? (
                  <div className="flex items-center gap-2 p-2 text-xs text-muted-foreground">
                    <Spinner className="size-3" />
                    {t("common.loading")}
                  </div>
                )
                : sessions.length === 0
                ? (
                  <p className="p-2 text-xs text-muted-foreground">
                    {t("chat.sessions.manageEmpty")}
                  </p>
                )
                : sessions.map((session) => (
                  <label
                    key={session.id}
                    className="flex cursor-pointer items-start gap-2 rounded-sm p-1.5 text-xs hover:bg-muted/50"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-3.5 shrink-0 accent-primary"
                      checked={selected.has(session.id)}
                      onChange={() => toggleOne(session.id)}
                      disabled={busy}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate">{session.title}</span>
                        {session.source === "cursor"
                          ? (
                            <Badge variant="outline" className="shrink-0 text-[10px]">
                              Cursor
                            </Badge>
                          )
                          : null}
                        {session.id === currentSessionId
                          ? (
                            <Badge variant="secondary" className="shrink-0 text-[10px]">
                              {t("chat.sessions.currentBadge")}
                            </Badge>
                          )
                          : null}
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {formatWhen(session.updatedAt)}
                      </span>
                    </span>
                  </label>
                ))}
            </div>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy || selected.size === 0}
              onClick={() => void removeSelected()}
            >
              {busy
                ? t("chat.sessions.deleting")
                : t("chat.sessions.deleteSelected", { count: selected.size })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
