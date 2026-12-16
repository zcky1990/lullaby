import type { MessageDict } from "../../types";

/** Dialog "Project dari template" (PROD-7 · LOCAL-CA872D). */
export const templates: MessageDict = {
  "explorer.workspace.fromTemplate": "Project from template",
  "explorer.template.title": "Project from template",
  "explorer.template.description":
    "Pick a template — the workspace content, starter workflows, skills, roles, and LLM providers are seeded for you.",
  "explorer.template.loading": "Loading templates…",
  "explorer.template.empty": "No templates found in the templates/ folder.",
  "explorer.template.meta": "{workflows} workflows · {skills} skills · {files} files",
  "explorer.template.integrations": "Needs integrations: {list}",
  "explorer.template.roles": "Roles: {list}",
  "explorer.template.nameLabel": "Project name",
  "explorer.template.pathLabel": "Workspace folder (optional)",
  "explorer.template.submit": "Create project",
  "explorer.template.submitting": "Creating…",
};
