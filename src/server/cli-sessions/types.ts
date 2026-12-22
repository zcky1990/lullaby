export type CliSessionAgent = "cursor" | "antigravity";
export type CliSessionStore = "cursor-cli" | "cursor-ide" | "antigravity-cli" | "antigravity";
export type CliSessionScope = "workspace" | "project" | "all";

export interface CliSessionSummary {
  id: string;
  agent: CliSessionAgent;
  store: CliSessionStore;
  title: string;
  preview: string;
  workspacePath: string | null;
  updatedAt: string;
  createdAt: string | null;
  resumeId: string;
  canResume: boolean;
}

export interface CliSessionMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CliSessionDetail extends CliSessionSummary {
  messages: CliSessionMessage[];
}

export interface CliSessionRoots {
  cursorChats: string;
  cursorProjects: string;
  antigravityCli: string;
  antigravity: string;
}
