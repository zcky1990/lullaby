import type { MessageDict } from "../../types";

/** Chat sidebar, composer, sessions, and agent steps. */
export const chat: MessageDict = {
  "chat.activity.title": "Activity",
  "chat.activity.empty": "No activity yet.",
  "chat.skillMenu.label": "Select a skill",
  "chat.skillMenu.empty": "No matching skill.",
  // @ Context Mention (NEXT-3)
  "chat.mentionMenu.label": "Pick context",
  "chat.mentionMenu.empty": "No matching context.",
  "chat.mentionMenu.loading": "Loading context…",
  "chat.mention.kind.file": "File in the workspace",
  "chat.mention.kind.doc": "Local / remote document",
  "chat.mention.kind.ticket": "Local / remote ticket",
  "chat.mention.kind.git": "Diff / active branch",
  "chat.mention.kind.problems": "Editor diagnostics",
  "chat.mention.kind.api": "Request from the API menu",
  "chat.addToChat.title": "Add to chat",
  "chat.addToChat.description":
    "The selection will be attached to the active chat. Write a prompt then press Enter.",
  "chat.addToChat.source": " Source: {source}.",
  "chat.addToChat.emptySelection": "(empty selection)",
  "chat.addToChat.placeholder":
    "Prompt for the chat… (Enter sends it to the composer)",
  "chat.addToChat.cancel": "Cancel",
  "chat.addToChat.submit": "Add to chat",
  "chat.addToChat.selection": "Selection",
  "chat.changes.title": "File changes",
  "chat.changes.show": "Show file list",
  "chat.changes.hide": "Hide file list",
  "chat.changes.created": "{count} new",
  "chat.changes.updated": "{count} modified",
  "chat.changes.action.create": "new",
  "chat.changes.action.update": "modified",
  "chat.changes.openTitle": "Open {path} in a tab ({action})",
  "chat.changes.pathWithAction": "{path} ({action})",
  "chat.changes.openAria": "Open {path} in a tab",

  // Copy answer / code block
  "chat.message.copy": "Copy answer",
  "chat.message.copied": "Copied",
  "chat.message.copyFailed": "Copy failed",
  "chat.message.copyCode": "Copy code",
  "chat.message.codeCopied": "Code copied",

  // Plan mode result: view / build / save
  "chat.plan.view": "View plan",
  "chat.plan.viewHint": "Open the full plan in a dialog",
  "chat.plan.dialogHint":
    "Plan mode output — copy it, build it, or save it to {dir}.",
  "chat.plan.build": "Build",
  "chat.plan.buildHint": "Continue in Build mode with this plan as context",
  "chat.plan.save": "Save to {dir}",
  "chat.plan.saving": "Saving…",
  "chat.plan.saved": "Saved",
  "chat.plan.saveFailed": "Save failed",
  "chat.plan.savedTo": "Saved to {path}",

  // Right sidebar tabs: Chat / Sessions
  "chat.sidebar.tabsAria": "Chat and sessions",
  "chat.sidebar.tab.chat": "Chat",
  "chat.sidebar.tab.session": "Sessions",

  // Chat sessions (Sessions tab in the right sidebar)
  "chat.sessions.new": "New chat",
  "chat.sessions.newPlaceholder": "New chat",
  "chat.sessions.selectAria": "Chat session",
  "chat.sessions.deleteAria": "Delete chat session",
  "chat.sessions.deleteOneAria": "Delete {title}",
  "chat.sessions.deleteConfirm": "Delete this chat session?",
  "chat.sessions.deleteOneConfirm":
    "Delete this chat session? This cannot be undone.",
  "chat.sessions.manage": "Manage chat sessions",
  "chat.sessions.manageTitle": "Manage chat sessions",
  "chat.sessions.view.chat": "Chat",
  "chat.sessions.view.agent": "Agent",
  "chat.sessions.manageHint":
    "Select the sessions you want to delete. This cannot be undone.",
  "chat.sessions.count": "{count} sessions",
  "chat.sessions.searchPlaceholder": "Search sessions…",
  "chat.sessions.searchAria": "Search chat sessions",
  "chat.sessions.searchEmpty": "No matching session.",
  "chat.sessions.selectOne": "Select {title}",
  "chat.sessions.selectAll": "Select all",
  "chat.sessions.clearSelection": "Clear selection",
  "chat.sessions.selectedCount": "{count} selected",
  "chat.sessions.deleteSelected": "Delete {count} chats",
  "chat.sessions.deleteManyConfirm":
    "Delete {count} chat sessions? This cannot be undone.",
  "chat.sessions.deleting": "Deleting…",
  "chat.sessions.manageEmpty": "No chat sessions yet.",
  "chat.sessions.needProject": "Select a project first to see chat sessions.",
  "chat.sessions.groupsAria": "Chat sessions by time",
  "chat.sessions.group.today": "Today",
  "chat.sessions.group.yesterday": "Yesterday",
  "chat.sessions.group.earlier": "Older",
  "chat.sessions.manageFailed": "Failed to delete: {error}",
  "chat.sessions.currentBadge": "Open",

  // Empty panel & resize
  "chat.empty.intro":
    "Start a chat with the LLM. Attach images/text files, or drag files, documents, and tickets from the left panel here as context. The app can read/write files in the workspace — every edit is applied immediately and can be reviewed or reverted once the chat finishes.",
  "chat.resize.aria": "Resize chat",
  "chat.resize.title": "Drag to resize",

  // Drag & drop
  "chat.drag.drop": "Drop files, documents, or tickets here",

  // Model variants
  "chat.variant.low": "Low",
  "chat.variant.medium": "Medium",
  "chat.variant.high": "High",

  // Agent steps
  "chat.steps.allowOnce": "Allow once",
  "chat.steps.alwaysAllow": "Always allow",
  "chat.steps.deny": "No",
  "chat.steps.working": "Working…",

  // Thinking process (collapsible block above the tool steps)
  "chat.thinking.title": "Thinking process",
  "chat.thinking.running": "Thinking…",
  "chat.thinking.error": "Thinking failed",
  "chat.thinking.steps": "{count} steps",
  "chat.thinking.expand": "Show the thinking process",
  "chat.thinking.collapse": "Hide the thinking process",

  // Chat change review
  "chat.review.pendingTitle": "Changes waiting for review",
  "chat.review.pendingHint":
    "The diff and accept/reject buttons are available in the editor tab.",
  "chat.review.open": "Open review",
  "chat.review.appliedTitle": "Changes have been applied",
  "chat.review.closeAria": "Close the change review",
  "chat.review.appliedHint": "{summary} · you can keep chatting",
  "chat.review.revert": "Review & revert",

  // Background run (BG-1): reattach after a webview reload / window close
  "chat.backgroundRun.title":
    "Run still running in the background · {count} steps",
  "chat.backgroundRun.hint":
    "New steps keep streaming in. Closing the window keeps the run going; stop it here if you no longer need it.",
  "chat.backgroundRun.cancel": "Stop run",
  "chat.backgroundRun.quitAnyway": "Quit anyway",

  // Background run resume (BG-6): run stopped mid-way (crash / app closed)
  "chat.backgroundRun.resumableTitle":
    "Run stopped mid-way · {count} steps saved",
  "chat.backgroundRun.resumableHint":
    "The run did not finish (the app was closed or crashed). Continue it from the last saved step.",
  "chat.backgroundRun.resume": "Continue run",
  "chat.backgroundRun.resuming": "Continuing…",

  // Context & attachments
  "chat.context.loading": "Reading documents/tickets…",
  "chat.attachment.remove": "Remove {name}",
  "chat.attachment.readFailed": "Failed to read the file.",
  "chat.attachment.unsupportedType": "Unsupported file type: {name}",
  "chat.attachment.unsupportedImage":
    "Unsupported image type (use PNG/JPEG/GIF/WebP): {name}",
  "chat.attachment.imageTooLarge": "Image too large (max 3 MB): {name}",
  "chat.attachment.textTooLarge": "Text file too large (max 200 KB): {name}",

  // Composer
  "chat.composer.role": "Role",
  "chat.composer.roleAria": "Chat role",
  "chat.composer.roleNone": "No role",
  "chat.composer.removeSkillAria": "Remove skill",
  "chat.composer.placeholder": "Write a message… /skill-name · Enter to send",
  "chat.composer.placeholderPending": "Resolve the approval first…",
  "chat.composer.attachAria": "Attach a file",
  "chat.composer.attachTitle":
    "Attach an image/file — or drag a file from the Explorer",
  "chat.composer.modeAria": "Chat mode",
  "chat.composer.providerAria": "Pick a provider / model",
  "chat.composer.providerPlaceholder": "Provider",
  "chat.composer.providerLocked": "The provider is set by the role",
  "chat.composer.variantAria": "Model variant",
  "chat.composer.variantPlaceholder": "Variant",
  "chat.composer.followSkill": "Follow the /{skill} skill.",
  "chat.composer.seeAttachment": "See the attachment.",

  // Errors
  "chat.error.pickProjectFirst": "Pick a project first.",
  "chat.error.maxAttachments": "At most {count} attachments per message.",
  "chat.error.noProvider":
    "No LLM provider yet (Global Settings → LLM Providers).",
  "chat.error.generic": "Something went wrong.",

  // /autoskill
  "chat.autoskill.running":
    "Running `npx autoskills` in the workspace… (this can take a while)",
  "chat.autoskill.dryRunDone": "Dry run finished.",
  "chat.autoskill.done": "Autoskills finished.",
  "chat.autoskill.skills": "Workspace skills ({count}): {list}",
  "chat.autoskill.none":
    "No new workspace skill detected (check the CLI output).",
  "chat.autoskill.failed": "Failed: {error}",
  "chat.context.label": "Context window",
  "chat.context.compact": "Compact session",
  "chat.context.compacting": "Compacting…",
  "chat.context.compacted": "{count} turn(s) summarized.",
  "chat.context.nothing": "No old turn to summarize yet.",
  "chat.context.failed": "Failed to compact the session.",
  "chat.context.unknownPrice": "price unknown",
  "chat.context.title": "Token usage & context window",
};
