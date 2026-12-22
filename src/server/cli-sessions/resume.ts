import {
  appendChatMessage,
  createChatSession,
  listChatMessages,
  listChatSessions,
  listLlmProviders,
  updateChatSessionCliRef,
} from "../../db/db.ts";
import { clipMessage } from "./text.ts";
import { getCliSessionDetail } from "./scan.ts";
import { resolveCliSessionProject } from "./query.ts";
import type { CliSessionAgent } from "./types.ts";

function providerKindFor(agent: CliSessionAgent): "cursor-cli" | "antigravity-cli" {
  return agent === "cursor" ? "cursor-cli" : "antigravity-cli";
}

export async function resumeCliSession(input: {
  agent: CliSessionAgent;
  id: string;
  projectId?: string | null;
}): Promise<{
  projectId: string;
  sessionId: string;
  providerId: string | null;
  nativeResume: boolean;
  created: boolean;
}> {
  const detail = await getCliSessionDetail(input.agent, input.id);
  if (!detail) throw new Error("session_not_found");
  const project = await resolveCliSessionProject(detail, input.projectId);
  if (!project) throw new Error("project_required");

  const existing = (await listChatSessions(project.id)).find((row) =>
    row.cli_session_id === detail.resumeId
  );
  const providers = await listLlmProviders();
  const cliProvider = providers.find((row) => row.provider === providerKindFor(input.agent)) ??
    null;

  const session = existing ?? await createChatSession(project.id, detail.title, {
    source: input.agent === "cursor" ? "cursor" : "app",
    cursorAgentId: input.agent === "cursor" ? detail.id : null,
  });

  if (cliProvider) {
    await updateChatSessionCliRef(session.id, cliProvider.id, detail.resumeId);
  }

  const messages = await listChatMessages(session.id);
  if (messages.length === 0) {
    for (const message of detail.messages) {
      await appendChatMessage(session.id, message.role, clipMessage(message.content));
    }
  }

  return {
    projectId: project.id,
    sessionId: session.id,
    providerId: cliProvider?.id ?? null,
    nativeResume: !!cliProvider,
    created: !existing,
  };
}
