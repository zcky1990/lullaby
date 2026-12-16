/**
 * Hapus banyak sesi chat sekaligus (bulk delete).
 *
 * Pola modul mandiri (sama seperti `routes/chat-runs.ts`): mengembalikan `null`
 * bila path bukan milik modul ini, lalu dirangkai di `main.ts` sebelum router
 * inti — jadi `router.ts` (yang memetakan `/chat/sessions/:sid`) tidak berubah.
 *
 * - `POST /api/projects/:id/chat/sessions/bulk-delete`  body `{ sessionIds }`
 *   → `{ ok, deleted, sessionIds }`. Penghapusan satu sesi (`DELETE
 *   /api/projects/:id/chat/sessions/:sid`) tetap seperti sebelumnya.
 *
 * Id yang bukan milik project diabaikan (tidak error) dan tidak dihitung di
 * `deleted`. Penghapusan berjalan dalam satu transaksi (`db/chat-sessions-bulk.ts`).
 */
import { deleteChatSessions } from "../../db/chat-sessions-bulk.ts";
import { getProject } from "../../db/db.ts";
import { isAuthorized, json, readJson, record } from "../http.ts";

const BULK_DELETE_PATTERN = /^\/api\/projects\/([^/]+)\/chat\/sessions\/bulk-delete$/;

/** Batas jumlah sesi per permintaan supaya satu POST tidak mengunci DB lama. */
const MAX_SESSIONS = 200;

export interface ChatSessionRoute {
  projectId: string;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Pencocokan path; method diperiksa di handler supaya 405 eksplisit. */
export function matchChatSessionRoute(pathname: string): ChatSessionRoute | null {
  const match = BULK_DELETE_PATTERN.exec(pathname);
  if (!match) return null;
  return { projectId: safeDecode(match[1]) };
}

async function handleBulkDelete(projectId: string, req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
  const project = await getProject(projectId);
  if (!project) return json({ error: "project_not_found" }, 404);

  const body = (await readJson(req).catch(() => null)) as { sessionIds?: unknown } | null;
  const raw = body?.sessionIds;
  if (!Array.isArray(raw)) {
    return json({
      error: "invalid_input",
      message: "sessionIds (array string) wajib diisi.",
    }, 400);
  }
  if (raw.length > MAX_SESSIONS) {
    return json({
      error: "invalid_input",
      message: `Maksimal ${MAX_SESSIONS} sesi per permintaan.`,
    }, 400);
  }

  const sessionIds = raw.filter((id): id is string => typeof id === "string");
  if (sessionIds.length === 0) return json({ ok: true, deleted: 0, sessionIds: [] });

  try {
    const { deleted } = await deleteChatSessions(project.id, sessionIds);
    if (deleted.length > 0) {
      await record("chat.sessions_deleted", {
        projectId: project.id,
        count: deleted.length,
        sessionIds: deleted,
      });
    }
    return json({ ok: true, deleted: deleted.length, sessionIds: deleted });
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}

/**
 * Handler modul sesi chat. Mengembalikan `null` bila path bukan milik modul ini
 * sehingga rantai handler di `main.ts` bisa lanjut ke router inti.
 */
export async function handleChatSessionRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const route = matchChatSessionRoute(url.pathname);
  if (!route) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
  try {
    return await handleBulkDelete(route.projectId, req);
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
