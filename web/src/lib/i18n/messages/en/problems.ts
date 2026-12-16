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
};
