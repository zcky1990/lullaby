import type { MessageDict } from "../../types";

/** Project Settings → Project rules & memory (NEXT-2 / LOCAL-78B1CF). */
export const projectContext: MessageDict = {
  "projectContext.nav": "Rules & memory",
  "projectContext.loading": "Loading project context…",
  "projectContext.reload": "Reload",

  "projectContext.rulesTitle": "Project rules (auto-load)",
  "projectContext.rulesDescription":
    "Repository convention files are read from the workspace automatically and injected into the system prompt at the start of every new chat session, so you never have to repeat repo rules again.",
  "projectContext.rulesToggle": "Project rules",
  "projectContext.rulesToggleHint":
    "Turn off to stop injecting repository rules. The injected prompt is capped at {limit} characters so huge files never break a request.",
  "projectContext.rulesNeedWorkspace":
    "No workspace configured yet, so repository rules cannot be read.",
  "projectContext.rulesDetected": "{count} rule files detected",
  "projectContext.rulesChars": "{chars} ch.",
  "projectContext.rulesTruncated": "truncated",
  "projectContext.rulesSkipped": "{count} file(s) not injected because of the size cap.",
  "projectContext.rulesNone": "No rule files found in the workspace. Supported:",

  "projectContext.memoryTitle": "Project memory",
  "projectContext.memoryDescription":
    "Recurring facts and preferences for this project (architecture, test commands, style rules). Stored in SQLite so they survive sessions and restarts; at most the {items} most relevant memories are injected into the prompt.",
  "projectContext.memoryToggle": "Project memory",
  "projectContext.memoryToggleHint":
    "Turn off to stop injecting memories into the system prompt (max {chars} characters total).",
  "projectContext.memoryAddLabel": "Add memory",
  "projectContext.memoryPlaceholder": "e.g. Run tests with deno task verify",
  "projectContext.memoryAdd": "Add",
  "projectContext.memoryCount": "{count} memories saved",
  "projectContext.memoryHint": "max {chars} characters per memory",
  "projectContext.memoryEmpty": "No memories for this project yet.",
  "projectContext.memoryDelete": "Delete memory",
};
