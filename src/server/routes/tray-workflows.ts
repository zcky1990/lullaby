/**
 * Route permukaan tray:
 *
 * - `GET /api/tray/workflows` — daftar workflow per project untuk menu tray
 *   proses thin client (proses itu tidak punya DB sendiri; daemon yang membaca
 *   berkas `.workflows/*.yaml`).
 * - `POST /api/tray/workflow-dialog` — BG-11 (in-app dialog): minta window yang
 *   sudah terbuka menampilkan dialog konfirmasi workflow. Jawaban
 *   `{ ok, reqId, delivered }`; `delivered: 0` = tidak ada window hidup (SSE),
 *   pemanggil lalu memakai fallback window frameless / thin client.
 * - `GET /api/tray/workflow-dialog/pending` — permintaan yang belum dikonsumsi
 *   (dibaca window saat mount / reconnect SSE).
 * - `POST /api/tray/workflow-dialog/consume` — `{ reqId }`, tandai selesai.
 */
import { isAuthorized, json } from "../http.ts";
import {
  consumeWorkflowDialog,
  pendingWorkflowDialogs,
  requestWorkflowDialog,
} from "../tray-workflow-dialog.ts";
import { loadTrayWorkflows } from "../tray-workflows.ts";

const TRAY_WORKFLOWS_PATH = "/api/tray/workflows";
const TRAY_WORKFLOW_DIALOG_PATH = "/api/tray/workflow-dialog";
const TRAY_WORKFLOW_DIALOG_PENDING_PATH = "/api/tray/workflow-dialog/pending";
const TRAY_WORKFLOW_DIALOG_CONSUME_PATH = "/api/tray/workflow-dialog/consume";

/** Body JSON longgar: `null` bila kosong / bukan JSON. */
async function bodyJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text();
    if (!text) return {};
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function textField(record: Record<string, unknown> | null, key: string): string {
  const value = record?.[key];
  return typeof value === "string" ? value.trim() : "";
}

async function handleWorkflowDialog(req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  const body = await bodyJson(req);
  const projectId = textField(body, "projectId");
  const slug = textField(body, "slug");
  if (!projectId || !slug) {
    return json({ error: "invalid_input", message: "projectId dan slug wajib diisi" }, 400);
  }
  const result = requestWorkflowDialog(projectId, slug);
  return json({ ok: true, reqId: result.reqId, delivered: result.delivered });
}

export async function handleTrayWorkflowsRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);

  if (url.pathname === TRAY_WORKFLOW_DIALOG_PATH) return await handleWorkflowDialog(req);

  if (url.pathname === TRAY_WORKFLOW_DIALOG_PENDING_PATH) {
    if (req.method.toUpperCase() !== "GET") {
      return json({ error: "method_not_allowed" }, 405);
    }
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
    return json({ requests: pendingWorkflowDialogs() });
  }

  if (url.pathname === TRAY_WORKFLOW_DIALOG_CONSUME_PATH) {
    if (req.method.toUpperCase() !== "POST") {
      return json({ error: "method_not_allowed" }, 405);
    }
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
    const consumed = consumeWorkflowDialog(textField(await bodyJson(req), "reqId"));
    return json({ ok: true, consumed });
  }

  if (url.pathname !== TRAY_WORKFLOWS_PATH) return null;
  if (req.method.toUpperCase() !== "GET") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  try {
    return json({ groups: await loadTrayWorkflows() });
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
