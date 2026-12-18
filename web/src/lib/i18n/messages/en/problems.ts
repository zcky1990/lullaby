import type { MessageDict } from "../../types";

/** Problems panel (VSX-2) + hitungan diagnostics di status bar. */
export const problems: MessageDict = {
  "nav.problems": "Problems",
  "problems.title": "Problems",
  "problems.errors": "{count} errors",
  "problems.warnings": "{count} warnings",
  "problems.empty": "No problems detected in the open files.",
  "problems.openAt": "Open {path} at line {line}: {message}",
  "problems.status.title": "Problems: {errors} errors, {warnings} warnings (Ctrl+Shift+M)",
  "problems.status.errors": "Errors: {count}",
  "problems.status.warnings": "Warnings: {count}",
  "problems.fixAi": "Fix with AI",
  "problems.fixAiAt": "Fix with AI: {path} line {line} — {message}",
  "problems.fixAiFile": "Fix all problems in this file with AI",
  "problems.fixAiFileAt": "Fix all problems in {path} with AI",
};
