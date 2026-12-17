/**
 * BG-11 (in-app dialog): kanal "buka dialog workflow" dari menu tray ke window
 * aplikasi yang **sudah terbuka**.
 *
 * Sebelum ini klik item submenu **Workflows** selalu membuka window baru
 * (window frameless kecil di proses ber-window, atau thin client baru saat tray
 * milik daemon). Untuk satu dialog konfirmasi itu mahal: proses Chromium kedua
 * hanya untuk satu modal. Server jadi perantara:
 *
 * 1. `requestWorkflowDialog()` menyimpan permintaan in-memory (TTL
 *    `WORKFLOW_DIALOG_TTL_MS`, consume-once) lalu `publish()` event SSE
 *    `workflow.dialog` `{ reqId, projectId, slug }`,
 * 2. web (`web/src/components/WorkflowDialogHost.tsx`) menerima event itu dan
 *    menampilkan `WorkflowParamsDialog` di dalam shell — tidak ada window baru,
 * 3. `delivered` = jumlah klien SSE saat event dikirim (`subscriberCount()`).
 *    `0` berarti tidak ada window hidup: pemanggil (`tray-workflow-actions.ts`)
 *    memakai fallback window frameless / thin client seperti sebelumnya.
 *
 * Permintaan yang belum dikonsumsi tetap tersimpan selama TTL supaya window
 * yang baru connect / reconnect bisa membacanya lewat
 * `GET /api/tray/workflow-dialog/pending`.
 */
import { publish, subscriberCount } from "./bus.ts";

/** Nama event SSE untuk permintaan dialog workflow. */
export const WORKFLOW_DIALOG_EVENT = "workflow.dialog";

/** Umur permintaan yang belum dikonsumsi (ms). */
export const WORKFLOW_DIALOG_TTL_MS = 30_000;

export interface WorkflowDialogRequest {
  reqId: string;
  projectId: string;
  slug: string;
  createdAt: number;
}

/** Payload event SSE `workflow.dialog`. */
export interface WorkflowDialogEventPayload {
  reqId: string;
  projectId: string;
  slug: string;
}

const pending = new Map<string, WorkflowDialogRequest>();

/** Buang permintaan kedaluwarsa (`at` bisa ditukar di test). */
export function pruneWorkflowDialogs(at: number = Date.now()): void {
  for (const [reqId, request] of pending) {
    if (at - request.createdAt >= WORKFLOW_DIALOG_TTL_MS) pending.delete(reqId);
  }
}

/** Permintaan yang belum dikonsumsi (urut waktu masuk). */
export function pendingWorkflowDialogs(at: number = Date.now()): WorkflowDialogRequest[] {
  pruneWorkflowDialogs(at);
  return [...pending.values()];
}

/** Tandai permintaan sudah ditangani (dialog dijalankan / ditutup). */
export function consumeWorkflowDialog(reqId: unknown): boolean {
  if (typeof reqId !== "string") return false;
  const key = reqId.trim();
  if (!key) return false;
  return pending.delete(key);
}

export interface WorkflowDialogResult {
  reqId: string;
  /** Jumlah klien SSE saat event dikirim; `0` = tidak ada window hidup. */
  delivered: number;
}

/**
 * Minta window yang hidup membuka dialog workflow.
 *
 * Selalu mengembalikan `reqId`; `delivered` menentukan apakah pemanggil perlu
 * fallback membuka window baru.
 */
export function requestWorkflowDialog(
  projectId: string,
  slug: string,
  now: number = Date.now(),
): WorkflowDialogResult {
  pruneWorkflowDialogs(now);
  const reqId = crypto.randomUUID();
  pending.set(reqId, { reqId, projectId, slug, createdAt: now });
  const payload: WorkflowDialogEventPayload = { reqId, projectId, slug };
  const delivered = subscriberCount();
  publish({ type: WORKFLOW_DIALOG_EVENT, payload });
  return { reqId, delivered };
}

/** Bersihkan state antar test (modul ini menyimpan pending di memori proses). */
export function resetTrayWorkflowDialogsForTest(): void {
  pending.clear();
}
