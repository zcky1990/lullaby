import type { MessageDict } from "../../types";

/** NEXT-6: agent worktree panel (parallel Build in an isolated git worktree). */
export const worktree: MessageDict = {
  "worktree.title": "Isolated worktrees",
  "worktree.description":
    "Build runs started with \"Run in isolated worktree\" work on a temporary branch + worktree inside the app data dir. Merge the result into your local branch, open a PR, or discard the worktree.",
  "worktree.loading": "Loading worktrees…",
  "worktree.empty": "No active worktrees yet.",
  "worktree.reload": "Reload",
  "worktree.reloadTitle": "Re-read the worktree list",
  "worktree.diff": "Diff",
  "worktree.hideDiff": "Hide diff",
  "worktree.merge": "Merge",
  "worktree.cherryPick": "Cherry-pick",
  "worktree.discard": "Discard",
  "worktree.discardConfirm":
    "Discard worktree {branch}? Commits that are not merged stay on the branch.",
  "worktree.meta": "{commits} commit",
  "worktree.files": "{count} changed files",
  "worktree.dirty": "uncommitted changes",
  "worktree.active": "run active",
  "worktree.activeHint": "Stop the run that uses this worktree before discarding it.",
  "worktree.merged": "Done: {output}",
  "worktree.discarded": "Worktree discarded ({branch}).",
  "worktree.error": "Failed to process worktree",
};
