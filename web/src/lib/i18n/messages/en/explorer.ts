import type { MessageDict } from "../../types";

/** Explorer, workspace, quick open, find, dan markdown viewer. */
export const explorer: MessageDict = {
  // FileTreePanel
  "explorer.tree.title": "Explorer",
  "explorer.tree.truncated": "Some entries were truncated (max 1000).",
  "explorer.tree.nameRequired": "Name is required.",
  "explorer.tree.folderLabel": "folder {name}",
  "explorer.tree.deleteConfirm": "Delete {label}?",
  "explorer.tree.newFileName": "New file name",
  "explorer.tree.newFolderName": "New folder name",
  "explorer.tree.titleUnsaved": "unsaved",
  "explorer.tree.titleNewChildren": "contains new files",
  "explorer.tree.titleNewFile": "new file",
  "explorer.tree.titleModifiedChildren": "contains changes",
  "explorer.tree.titleModified": "modified",
  "explorer.tree.unsavedMark": "(unsaved)",
  "explorer.tree.newFile": "New file",
  "explorer.tree.newFolder": "New folder",
  "explorer.tree.rename": "Rename",
  "explorer.tree.renameName": "Rename",
  "explorer.tree.cut": "Cut",
  "explorer.tree.copy": "Copy",
  "explorer.tree.paste": "Paste",
  "explorer.tree.pasteWithName": "Paste ({name})",
  "explorer.tree.pasteIntoRoot": "Paste in root",
  "explorer.tree.delete": "Delete",
  "explorer.tree.createFile": "Create new file",
  "explorer.tree.createFolder": "Create new folder",
  "explorer.tree.refresh": "Refresh files",
  "explorer.tree.workspaceNotSet": "Workspace is not set.",
  "explorer.tree.loading": "Loading files…",
  "explorer.tree.empty": "Folder is empty. Right-click to add a file/folder.",
  "explorer.tree.clipboardInfo": "Clipboard: {mode} {name}",
  "explorer.tree.clipboardInfoMany": "Clipboard: {mode} {count} items",
  "explorer.tree.deleteConfirmMany": "Delete {count} items?",
  "explorer.tree.pasteCount": "Paste {count} items",
  "explorer.tree.copyPath": "Copy relative path",
  "explorer.tree.collapseAll": "Collapse all folders",
  "explorer.tree.revealActive": "Reveal active file",

  // WorkspacePanel
  "explorer.workspace.title": "Workspace",
  "explorer.workspace.hintPrefix":
    "Double-click a project name (or the pencil icon) to ",
  "explorer.workspace.hintAction": "rename",
  "explorer.workspace.hintSuffix":
    ". The name is only a label — the workspace folder & local data stay unchanged.",
  "explorer.workspace.namePlaceholder": "Project name…",
  "explorer.workspace.pathPlaceholder": "Workspace folder…",
  "explorer.workspace.pathPlaceholderManual": "/path/to/workspace",
  "explorer.workspace.pickFolder": "Choose folder",
  "explorer.workspace.pickFolderUnsupported":
    "Folder picker is only available in the desktop app",
  "explorer.workspace.pickWorkspaceAria": "Choose workspace folder",
  "explorer.workspace.createProject": "Create project",
  "explorer.workspace.empty": "No projects yet.",
  "explorer.workspace.renameInputAria": "Project name {name}",
  "explorer.workspace.saveNameAria": "Save project name",
  "explorer.workspace.cancelRenameAria": "Cancel rename",
  "explorer.workspace.itemTitle": "Click to select, double-click to rename",
  "explorer.workspace.activeBadge": "Active",
  "explorer.workspace.noWorkspace": "No workspace yet",
  "explorer.workspace.renameAria": "Rename project {name}",
  "explorer.workspace.renameTitle": "Rename project",
  "explorer.workspace.deleteAria": "Delete project {name}",
  "explorer.workspace.deleteTitle": "Delete project",
  "explorer.workspace.deleteConfirm":
    'Delete project "{name}"?\n\nLocal data (chat, tickets, sync meta) is deleted too. The workspace folder on disk is not deleted.',

  // QuickOpen
  "explorer.quickOpen.title": "Quick Open",
  "explorer.quickOpen.placeholder": "Search files by name…",
  "explorer.quickOpen.searchAria": "Search files",
  "explorer.quickOpen.loading": "Loading files…",
  "explorer.quickOpen.empty": "No files in the workspace.",
  "explorer.quickOpen.noMatch": "No matching files.",
  "explorer.quickOpen.results": "{count} files",
  "explorer.quickOpen.resultsQuery": "{count} files match “{query}”",
  "explorer.quickOpen.truncatedSuffix": " · index truncated",
  "explorer.quickOpen.hint": "↑↓ select · enter open",

  // FindTab
  "explorer.find.title": "Find",
  "explorer.find.placeholder": "Search in workspace files…",
  "explorer.find.searchAria": "Search in files",
  "explorer.find.matchCase": "Match case",
  "explorer.find.regex": "Regex",
  "explorer.find.searching": "Searching…",
  "explorer.find.results":
    "{count} results in {files} files · {scanned} files scanned",
  "explorer.find.idleHint": "Type to search file contents",
  "explorer.find.truncatedSuffix": " · results truncated",
  "explorer.find.noProject": "Select a project with a workspace first.",
  "explorer.find.emptyPrompt":
    "Search text across all workspace files. Click a result to open the file at that line.",
  "explorer.find.noResults": "No results.",

  // FindTab — replace (VSX-6)
  "explorer.find.replacePlaceholder": "Replace with…",
  "explorer.find.replaceAria": "Replace text",
  "explorer.find.replaceAll": "Replace all",
  "explorer.find.replaceFile": "Replace in this file",
  "explorer.find.replaceFileAria": "Replace in {path}",
  "explorer.find.replaceFileConfirm":
    "Replace in {path} (at least {count} matches)? This cannot be undone.",
  "explorer.find.replaceAllConfirm":
    "Replace all occurrences in {files} files (at least {count} matches)? This cannot be undone.",
  "explorer.find.replacing": "Replacing…",
  "explorer.find.replaceDone": "Replaced {count} occurrences in {files} files.",
  "explorer.find.replaceDoneFile": "Replaced {count} occurrences in {path}.",
  "explorer.find.replaceSkipped":
    "{count} file(s) skipped: unsaved changes in the editor.",
  "explorer.find.replaceDirtyHint": "Save this file first before replacing.",
  "explorer.find.replaceFailed": "Replace failed.",

  // SearchableMarkdown
  "explorer.searchableMarkdown.placeholder": "Search in markdown…",
  "explorer.searchableMarkdown.previousMatch": "Previous match",
  "explorer.searchableMarkdown.previous": "Previous",
  "explorer.searchableMarkdown.nextMatch": "Next match",
  "explorer.searchableMarkdown.next": "Next",
  "explorer.searchableMarkdown.closeAria": "Close find",
  "explorer.searchableMarkdown.close": "Close",
};
