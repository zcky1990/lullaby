/**
 * `GET /api/tray/chats` — daftar project + chat untuk menu tray proses thin
 * client (proses itu tidak punya DB sendiri; daemon yang menghitungnya).
 */
import { isAuthorized, json } from "../http.ts";
import { loadTrayChatGroups } from "../tray-chats.ts";

const TRAY_CHATS_PATH = "/api/tray/chats";

export async function handleTrayChatsRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname !== TRAY_CHATS_PATH) return null;
  if (req.method.toUpperCase() !== "GET") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  try {
    return json({ projects: await loadTrayChatGroups() });
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
