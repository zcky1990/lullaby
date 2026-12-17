/**
 * `GET /api/tray/workflows` — daftar workflow per project untuk menu tray
 * proses thin client (proses itu tidak punya DB sendiri; daemon yang membaca
 * berkas `.workflows/*.yaml`).
 */
import { isAuthorized, json } from "../http.ts";
import { loadTrayWorkflows } from "../tray-workflows.ts";

const TRAY_WORKFLOWS_PATH = "/api/tray/workflows";

export async function handleTrayWorkflowsRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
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
