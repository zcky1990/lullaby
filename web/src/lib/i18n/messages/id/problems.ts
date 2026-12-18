import type { MessageDict } from "../../types";

/** Panel Problems (VSX-2) + hitungan diagnostics di status bar. */
export const problems: MessageDict = {
  "nav.problems": "Problems",
  "problems.title": "Problems",
  "problems.errors": "{count} error",
  "problems.warnings": "{count} peringatan",
  "problems.empty": "Tidak ada masalah di file yang terbuka.",
  "problems.openAt": "Buka {path} baris {line}: {message}",
  "problems.status.title": "Problems: {errors} error, {warnings} peringatan (Ctrl+Shift+M)",
  "problems.status.errors": "Error: {count}",
  "problems.status.warnings": "Peringatan: {count}",
  "problems.fixAi": "Perbaiki dengan AI",
  "problems.fixAiAt": "Perbaiki dengan AI: {path} baris {line} — {message}",
  "problems.fixAiFile": "Perbaiki semua masalah file ini dengan AI",
  "problems.fixAiFileAt": "Perbaiki semua masalah di {path} dengan AI",
};
