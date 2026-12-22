import { z } from "zod";
import { isAuthorized, json, readJson } from "../http.ts";
import { isSafeSessionId } from "../cli-sessions/paths.ts";
import { listCliSessions, parseCliSessionScope } from "../cli-sessions/query.ts";
import { resumeCliSession } from "../cli-sessions/resume.ts";
import { getCliSessionDetail } from "../cli-sessions/scan.ts";
import type { CliSessionAgent } from "../cli-sessions/types.ts";

const LIST_PATH = "/api/cli-sessions";
const RESUME_PATH = "/api/cli-sessions/resume";
const DETAIL_PATTERN = /^\/api\/cli-sessions\/(cursor|antigravity)\/([^/]+)$/;

const ResumeBody = z.object({
  agent: z.enum(["cursor", "antigravity"]),
  id: z.string().min(1).max(128),
  projectId: z.string().min(1).max(80).optional(),
});

function decodeId(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function handleCliSessionRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const detailMatch = DETAIL_PATTERN.exec(path);
  if (path !== LIST_PATH && path !== RESUME_PATH && !detailMatch) return null;
  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  if (path === LIST_PATH) {
    if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
    try {
      const result = await listCliSessions({
        scope: parseCliSessionScope(url.searchParams.get("scope")),
        projectId: url.searchParams.get("projectId"),
        query: url.searchParams.get("q"),
      });
      return json(result);
    } catch (error) {
      return json({ error: (error as Error).message }, 500);
    }
  }

  if (path === RESUME_PATH) {
    if (req.method.toUpperCase() !== "POST") return json({ error: "method_not_allowed" }, 405);
    const parsed = ResumeBody.safeParse(await readJson(req).catch(() => null));
    if (!parsed.success || !isSafeSessionId(parsed.data.id)) {
      return json({ error: "invalid_input" }, 400);
    }
    try {
      return json(await resumeCliSession(parsed.data));
    } catch (error) {
      const message = (error as Error).message;
      if (message === "session_not_found") return json({ error: message }, 404);
      if (message === "project_required") {
        return json({
          error: message,
          message: "Pilih project Lullaby yang cocok dengan workspace sesi ini.",
        }, 400);
      }
      return json({ error: message }, 500);
    }
  }

  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const agent = detailMatch![1] as CliSessionAgent;
  const id = decodeId(detailMatch![2]);
  if (!isSafeSessionId(id)) return json({ error: "invalid_input" }, 400);
  try {
    const session = await getCliSessionDetail(agent, id);
    if (!session) return json({ error: "session_not_found" }, 404);
    return json({ session });
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
