import type { MessageDict } from "../../types";

/** Global Settings bagian MCP/Skills/Tools/LSP/Notifications/Backup + Project Settings. */
export const settingsAdvanced: MessageDict = {
  // McpSettings
  "settings.mcp.descriptionPrefix":
    "Global MCP servers (Model Context Protocol). By default the agent only sees server names and may call list_mcp_tools / call_mcp_tool when needed. Eager inject exposes every tool as",
  "settings.mcp.descriptionSuffix":
    "Disable tools individually below after refreshing tools.",
  "settings.mcp.serverCount": "{count} server",
  "settings.mcp.globalOn": "MCP enabled",
  "settings.mcp.globalOff": "MCP disabled",
  "settings.mcp.toggleGlobalAria": "Enable MCP",
  "settings.mcp.injectChat": "Inject all tools into chat",
  "settings.mcp.injectChatHint":
    "Off (default): progressive — list_mcp_tools / call_mcp_tool only when needed (no Playwright spawn on every chat). On: inject every enabled tool as mcp_* at chat start.",
  "settings.mcp.injectChatAria": "Inject all MCP tools into chat",
  "settings.mcp.editJson": "Edit JSON",
  "settings.mcp.addServer": "Add server",
  "settings.mcp.loading": "Loading MCP configuration…",
  "settings.mcp.empty": "No MCP servers yet. Add a stdio (command) or http (url) server.",
  "settings.mcp.tools": "Tools",
  "settings.mcp.enableServer": "Enable {name}",
  "settings.mcp.disableServer": "Disable {name}",
  "settings.mcp.editServer": "Edit {name}",
  "settings.mcp.deleteServer": "Delete {name}",
  "settings.mcp.noTools": "This server exposes no tools.",
  "settings.mcp.enableTool": "Enable {name}",
  "settings.mcp.disableTool": "Disable {name}",
  "settings.mcp.jsonAddTitle": "Add MCP server (JSON)",
  "settings.mcp.jsonEditTitle": "Edit MCP configuration (JSON)",
  "settings.mcp.jsonFormatPrefix": "Same format as",
  "settings.mcp.jsonFormatCursor": "in Cursor:",
  "settings.mcp.jsonFormatSuffix": "contains command/args/env or url/headers.",
  "settings.mcp.dialogAddTitle": "Add MCP server",
  "settings.mcp.dialogEditTitle": "Edit MCP server",
  "settings.mcp.dialogDescription":
    "Configuration is stored locally. Headers/env may contain tokens.",
  "settings.mcp.name": "Name",
  "settings.mcp.namePlaceholder": "e.g. filesystem",
  "settings.mcp.transport": "Transport",
  "settings.mcp.transportAria": "MCP transport",
  "settings.mcp.transportStdio": "stdio (command)",
  "settings.mcp.transportHttp": "http (url)",
  "settings.mcp.command": "Command",
  "settings.mcp.args": "Args (one per line)",
  "settings.mcp.env": "Env (KEY=VALUE per line)",
  "settings.mcp.headers": "Headers (KEY=VALUE per line)",
  "settings.mcp.url": "URL",
  "settings.mcp.errorNameRequired": "Server name is required.",
  "settings.mcp.errorCommandRequired": "Command is required for the stdio transport.",
  "settings.mcp.errorUrlRequired": "URL is required for the http transport.",
  "settings.mcp.jsonErrorObject": '"{name}": must be an object.',
  "settings.mcp.jsonErrorCommandOrUrl": '"{name}": needs "command" or "url".',
  "settings.mcp.jsonErrorUrlScheme": '"{name}": url must be http(s).',
  "settings.mcp.jsonErrorInvalid": "Invalid JSON: {message}",
  "settings.mcp.jsonErrorMissingServers": 'JSON must contain an "mcpServers" object.',
  "settings.mcp.jsonErrorEmptyServers": "At least one server in mcpServers.",

  // SkillsSettings
  "settings.skills.intro": "A skill is a folder",
  "settings.skills.frontmatter": "containing frontmatter",
  "settings.skills.toolIntro": "The AI picks skills through the tool",
  "settings.skills.toolOutro": "when its description matches the task.",
  "settings.skills.active": "Skills enabled",
  "settings.skills.inactive": "Skills disabled",
  "settings.skills.toggleAria": "Enable skills",
  "settings.skills.integrationCount":
    "{count} API integration skills (Docmost, Jira, Confluence, ClickUp) installed in Global.",
  "settings.skills.integrationAuto":
    "API integration skills (Docmost, Jira, Confluence, ClickUp) are installed automatically into Global the first time the app opens.",
  "settings.skills.integrationConfigIntro": "Integration tokens are configured per project in",
  "settings.skills.integrationConfigLink": "Project Settings → Integrations",
  "settings.skills.integrationConfigOutro": "and stored in",
  "settings.skills.statTotal": "Total skills",
  "settings.skills.statActive": "Active",
  "settings.skills.statDisabled": "Disabled",
  "settings.skills.statSources": "Sources",
  "settings.skills.searchPlaceholder": "Search skill name, description, or path…",
  "settings.skills.searchAria": "Search skills",
  "settings.skills.filterAria": "Filter skill source",
  "settings.skills.allSources": "All sources",
  "settings.skills.loading": "Loading skills…",
  "settings.skills.source.workspace": "Workspace",
  "settings.skills.source.workspaceDescription": "Read from .agents/skills, highest priority",
  "settings.skills.source.project": "Project",
  "settings.skills.source.projectDescription": "Created automatically from Build chat",
  "settings.skills.source.global": "Global",
  "settings.skills.source.globalDescription": "Available to every project",
  "settings.skills.source.builtin": "Builtin",
  "settings.skills.source.builtinDescription": "Bundled with the app",
  "settings.skills.workspacePlaceholder": "(pick a project for workspace skills)",
  "settings.skills.projectPlaceholder": "(pick a project for project skills)",
  "settings.skills.showing": "Showing {filtered} of {total} skill",
  "settings.skills.resetFilter": "Reset filter",
  "settings.skills.emptyBefore": "No skills yet. Run a Build chat, or create a folder (e.g.",
  "settings.skills.emptyAfter": ") in one of the folders above.",
  "settings.skills.noMatch": "No skills match the filter.",
  "settings.skills.integrationBadge": "API integration",
  "settings.skills.disabledBadge": "disabled",
  "settings.skills.enableSkill": "Enable {name}",
  "settings.skills.disableSkill": "Disable {name}",
  "settings.skills.noDescription": "(no description)",

  // ChatToolsSettings
  "settings.tools.title": "Tools",
  "settings.tools.description":
    "Configure auto-approve and how file writes are reviewed in Build chat, the agent step limit, and enable/disable tools. Changes only apply to interactive chat (not agent workflows).",
  "settings.tools.autoApproveTitle": "Auto-approve file writes",
  "settings.tools.autoApproveBefore": "When enabled,",
  "settings.tools.autoApproveAfter":
    "is written straight to disk without the Review tab. Disabled by default.",
  "settings.tools.reviewTitle": "Review AI changes",
  "settings.tools.reviewModeAfter": "When finished",
  "settings.tools.reviewModeAfterHint":
    "(default): changes are applied while the agent works, then all files are collected in the Review tab when the chat finishes — the chat is not blocked.",
  "settings.tools.reviewModeBefore": "Before applying",
  "settings.tools.reviewModeBeforeHint":
    ": the agent stops and waits for per-hunk approval before writing to disk.",
  "settings.tools.reviewModeAria": "Change review mode",
  "settings.tools.reviewKeepTitle": "Review queue retention",
  "settings.tools.reviewKeepDescription":
    "How long a run with Keep/Revert hunks stays in memory after the chat ends (1–168 hours). Default 24. Restarting the app still clears the Review queue.",
  "settings.tools.hours": "hours",
  "settings.tools.resetReviewKeep": "Reset to 24 hours",
  "settings.tools.maxStepsTitle": "Max agent steps",
  "settings.tools.maxStepsDescription":
    "Empty = unlimited (like OpenCode). When set, the last step forces a text-only answer (no tools) plus a progress summary.",
  "settings.tools.unlimited": "Unlimited",
  "settings.tools.alwaysAllowTitle": "Always allow (tools)",
  "settings.tools.alwaysAllowDescription":
    "Tools in this list run without asking for permission in the chat sidebar.",
  "settings.tools.alwaysAllowEmpty":
    'None yet. Choose "Always allow" when chat asks for tool permission.',
  "settings.tools.revokeAria": "Revoke permission for {name}",
  "settings.tools.chatToolsTitle": "Chat tools",
  "settings.tools.chatToolsDescription":
    "Disabled tools are not sent to the model and are rejected if called.",
  "settings.tools.enableAll": "Enable all",
  "settings.tools.badgeAutoApproveOn": "Auto-approve on",
  "settings.tools.badgeReviewEnd": "Review at the end",
  "settings.tools.badgeNeedsApproval": "Needs approval",
  "settings.tools.enableToolAria": "Enable {name}",
  "settings.tools.maxStepsError": "Max steps must be empty (unlimited) or a number 1–200.",
  "settings.tools.reviewKeepError": "Review retention must be a number of hours 1–168.",

  // LspSettings
  "settings.lsp.title": "Language Servers",
  "settings.lsp.description":
    "Connect Monaco to a language server (LSP) for diagnostics, completion, hover, go to definition, references, rename, and formatting. Servers run locally with your user rights. Language servers",
  "settings.lsp.notBundled": "are not bundled",
  "settings.lsp.beforeNpx": "— install one yourself or use an",
  "settings.lsp.loading": "Loading LSP configuration…",
  "settings.lsp.enable": "Enable LSP",
  "settings.lsp.enableDescription":
    "{count} servers enabled. After saving, open file tabs reconnect automatically.",
  "settings.lsp.unsaved": "Unsaved",
  "settings.lsp.configuredCount": "{count} configured servers",
  "settings.lsp.addPreset": "Add preset",
  "settings.lsp.empty": "No language servers yet. Add a preset, then adjust command/args if needed.",
  "settings.lsp.serverName": "Server name",
  "settings.lsp.probe": "Check",
  "settings.lsp.enableServer": "Enable {name}",
  "settings.lsp.deleteServer": "Delete {name}",
  "settings.lsp.command": "Command",
  "settings.lsp.languages": "Languages (comma separated)",
  "settings.lsp.args": "Args (one argument per line)",
  "settings.lsp.environment": "Environment (optional)",
  "settings.lsp.initOptions": "Initialization options (JSON, optional)",
  "settings.lsp.initOptionsHint": "Sent to the language server as",
  "settings.lsp.fixInitOptions": "Fix the initialization options before saving.",
  "settings.lsp.initOptionsError": "Initialization options must be a JSON object.",
  "settings.lsp.jsonInvalid": "Invalid JSON: {message}",
  "settings.lsp.probing": "Checking command…",
  "settings.lsp.probeFound": "Found: {path}",
  "settings.lsp.probeNotFound": "Not found: {command}",
  "settings.lsp.probePathNote": "({path})",
  "settings.lsp.probeNpxNote": "(the probe only checks the npx binary, not the package args)",
  "settings.lsp.npxModeHint": "npx mode: the Check button only verifies the binary",
  "settings.lsp.securityPrefix":
    "Security: a language server is a local process you configure yourself. Only run trusted commands. An npx preset",
  "settings.lsp.securitySuffix":
    "may download a package the first time it is used and requires Node + an internet connection.",

  // NotificationSettings
  "settings.notifications.title": "Notifications",
  "settings.notifications.description":
    "Register channels (Slack / Google Chat / Discord / webhook). In workflow YAML, send messages through the step",
  "settings.notifications.descriptionWith": "with",
  "settings.notifications.descriptionOutro": "matching the channel name configured here.",
  "settings.notifications.loading": "Loading…",
  "settings.notifications.channelCount": "{count} channel",
  "settings.notifications.testAll": "Test all",
  "settings.notifications.addChannel": "Add channel",
  "settings.notifications.emptyBefore":
    "No channels yet. Add Slack / Google Chat / Discord / webhook,",
  "settings.notifications.emptyAfter": "then reference its name in the step",
  "settings.notifications.webhookSaved": "Webhook saved",
  "settings.notifications.enableChannel": "Enable {name}",
  "settings.notifications.test": "Test",
  "settings.notifications.editChannel": "Edit {name}",
  "settings.notifications.deleteChannel": "Delete {name}",
  "settings.notifications.errorNameRequired": "Channel name is required.",
  "settings.notifications.errorWebhookUrl": "Webhook URL must be http(s).",
  "settings.notifications.updated": "Channel updated.",
  "settings.notifications.added": "Channel added.",
  "settings.notifications.removed": "Channel deleted.",
  "settings.notifications.testSent": "Test notification sent.",
  "settings.notifications.testSentCount": "Test sent to {count} channel.",
  "settings.notifications.failed": "failed",
  "settings.notifications.testFailed": "Test failed.",
  "settings.notifications.editTitle": "Edit channel",
  "settings.notifications.addTitle": "Add channel",
  "settings.notifications.dialogDescription": "The channel name is used in YAML as",
  "settings.notifications.dialogDescriptionOutro": "The Webhook URL is stored locally only.",
  "settings.notifications.name": "Name",
  "settings.notifications.typeLabel": "Type",
  "settings.notifications.webhookUrl": "Webhook URL",
  "settings.notifications.active": "Active",
  "settings.notifications.channelActiveAria": "Channel enabled",
  "settings.notifications.type.slack": "Slack",
  "settings.notifications.type.slackHint": "Incoming Webhook URL from a Slack app / workspace",
  "settings.notifications.type.googleChat": "Google Chat",
  "settings.notifications.type.googleChatHint": "Incoming webhook URL from a Google Chat space",
  "settings.notifications.type.discord": "Discord",
  "settings.notifications.type.discordHint": "Discord channel webhook URL",
  "settings.notifications.type.webhook": "Generic webhook",
  "settings.notifications.type.webhookHint": "POST JSON events to a custom URL",

  // BackupSettings
  "settings.backup.exportTitleGlobal": "Export global",
  "settings.backup.exportTitleProject": "Export project",
  "settings.backup.exportDescriptionGlobal":
    "Saves the whole config (settings, LLM providers, roles, integrations) and database (projects, local tickets, local documents, chat history, workflows) into a single JSON file.",
  "settings.backup.exportDescriptionProject":
    "Saves this project's integration config and its database: local tickets, local documents, chat history, and workflow runs.",
  "settings.backup.includeSecrets": "Include secret values",
  "settings.backup.plainText": "plain text",
  "settings.backup.includeSecretsDescription":
    "API keys, integration tokens, and webhook URLs are included as-is. Without this option the values are replaced with",
  "settings.backup.safePlaceWarning": "Keep the file in a safe place.",
  "settings.backup.download": "Download backup",
  "settings.backup.saveToFolder": "Save to backup folder",
  "settings.backup.preparing": "Preparing…",
  "settings.backup.fileBackup": "Backup file",
  "settings.backup.downloadMessage":
    "Backup file created ({size}). If the download is blocked, use “Save to backup folder”.",
  "settings.backup.savedMessage": "Backup saved to disk ({size}).",
  "settings.backup.importTitleGlobal": "Import global",
  "settings.backup.importTitleProject": "Import project",
  "settings.backup.importDescriptionGlobal":
    "Restores config & database from a backup file. Use Merge mode to patch existing data, or Replace to overwrite everything.",
  "settings.backup.importDescriptionProject":
    "Restores data from a backup file into this project. Tickets, chat sessions, and workflow runs are imported as new copies.",
  "settings.backup.importMode": "Import mode",
  "settings.backup.merge": "Merge",
  "settings.backup.mergeAria": "Merge mode",
  "settings.backup.replace": "Replace (delete old data)",
  "settings.backup.replaceAria": "Replace mode",
  "settings.backup.mergeDescription":
    "Existing data is kept; rows with the same id are overwritten.",
  "settings.backup.replaceDescription":
    "Existing data is deleted before importing. This cannot be undone.",
  "settings.backup.confirmReplaceGlobal":
    "Import in REPLACE mode will DELETE the entire app config & database (projects, tickets, chats, workflows), then replace it with the backup file contents.\n\nContinue?",
  "settings.backup.confirmReplaceProject":
    "Import in REPLACE mode will delete this project's local tickets, local documents, chat sessions, integrations, and workflows, then replace them with the backup contents.\n\nContinue?",
  "settings.backup.pickFile": "Choose backup file",
  "settings.backup.import": "Import",
  "settings.backup.selectProjectFirst": "Select a project first.",
  "settings.backup.previewTitle": "File preview",
  "settings.backup.previewMeta": "{name} · exported {date}",
  "settings.backup.previewSecrets": " · contains secrets",
  "settings.backup.noData": "No data.",
  "settings.backup.reloadApp": "Reload app",

  // AutomationSettings
  "settings.workflow.title": "Workflow",
  "settings.workflow.description":
    "Retention for continue-from-failed caches under `.workflows/cache` in each project workspace.",
  "settings.workflow.loading": "Loading…",
  "settings.workflow.cacheKeepHours": "Cache retention (hours)",
  "settings.workflow.cacheKeepHoursDescription":
    "How long step outputs are kept so a failed run can be continued (1–168 hours). Older files are pruned automatically.",

  "settings.automation.title": "Automation",
  "settings.automation.descriptionPrefix": "When enabled, moving a ticket from",
  "settings.automation.descriptionMid": "to",
  "settings.automation.descriptionOutro":
    "opens a new Build chat and asks the agent to work on that ticket. File changes still go through the Review tab.",
  "settings.automation.loading": "Loading…",
  "settings.automation.autoBuild": "Auto-build on In Progress",
  "settings.automation.autoBuildDescription":
    "Only To Do → In Progress triggers. Disabled by default.",
  "settings.automation.autoBuildIsolated": "Auto-build in an isolated worktree",
  "settings.automation.autoBuildIsolatedDescription":
    "Auto-build creates a temporary branch + worktree inside the app data dir, so several tickets can be worked on in parallel without touching the main working tree. Merge the result from the Worktree panel / Review tab.",
  "settings.automation.autoTransition": "Move the ticket after Build + Review",
  "settings.automation.autoTransitionDescription":
    "After a successful Build and an accepted Review, the ticket moves from In Progress to Test — or straight to Done when the ticket has no test step (label no-test / description mentions \"tanpa test\"). Cancelled runs, pending reviews, and rejected reviews are skipped. Every move is logged to the timeline as ticket.transitioned.",
  "settings.automation.autoOpenPr": "Open a PR after Review",
  "settings.automation.autoOpenPrDescription":
    "After Review is accepted, create a pull request/merge request for the active branch (needs a code hosting integration: GitHub/GitLab/Bitbucket) and write the PR URL into the ticket description.",

  // TerminalSettings
  "settings.terminal.title": "Terminal",
  "settings.terminal.description":
    "Default shell for new terminal sessions. Can be changed per session in the Terminal panel before pressing +.",
  "settings.terminal.loading": "Loading…",
  "settings.terminal.defaultShell": "Default shell",
  "settings.terminal.defaultShellDescription":
    "Stored in global settings. Sessions that are already open do not change.",
  "settings.terminal.zshHint": "/bin/zsh (default on macOS)",
  "settings.terminal.bashHint": "/bin/bash",

  // LayoutSettings
  "settings.layout.title": "Layout",
  "settings.layout.deepWork": "Deep work",
  "settings.layout.descriptionPrefix":
    "hides the activity bar, left panel, tab strip, and status bar so only Kanban + chat remain. Quick toggle",
  "settings.layout.modeLabel": "Layout mode",
  "settings.layout.modeStandard": "Standard",
  "settings.layout.modeFocus": "Deep work",
  "settings.layout.savedLocally":
    "Stored locally on this machine (not included in config export/import).",

  // SettingsPanel
  "settings.panel.title": "Settings",
  "settings.panel.workspace": "Workspace",
  "settings.panel.integrations": "Integrations",
  "settings.panel.activity": "Activity",
  "settings.panel.backup": "Backup & Restore",

  // SettingsView
  "settings.project.loading": "Loading…",
  "settings.project.workspaceInfo": "Workspace: {path}",
  "settings.project.workspace": "Workspace",
  "settings.project.cloneRepository": "Clone repository",
  "settings.project.sectionDocument": "Document",
  "settings.project.sectionTicket": "Ticket",
  "settings.project.sectionCode": "Code",
  "settings.project.addSection": "Add {section}",
  "settings.project.chooseType": "Choose type",
  "settings.project.comingSoon": "soon",
  "settings.project.emptySection": "No {section} yet. Click the",
  "settings.project.emptySectionOutro": "button to add one.",
  "settings.project.workspaceFormDescription":
    "Repo/project folder on this computer. The",
  "settings.project.explorer": "Explorer",
  "settings.project.workspaceFormDescriptionMid": "menu appears once the workspace is set.",
  "settings.project.documentWorkspace": "Document workspace",
  "settings.project.workspaceFormDescriptionOutro":
    "is the markdown folder for local documents (can be synced to Docmost later).",
  "settings.project.workspacePath": "Workspace path",
  "settings.project.workspacePlaceholder": "Workspace folder…",
  "settings.project.documentPlaceholder": "Local documents folder…",
  "settings.project.pickFolder": "Choose folder",
  "settings.project.pickFolderDesktopOnly": "Folder picker is available in the desktop app only",
  "settings.project.pickWorkspaceFolderAria": "Choose workspace folder",
  "settings.project.pickDocumentFolderAria": "Choose document workspace folder",
  "settings.project.cloneDescription":
    "Clone straight into the workspace path above. The folder must be empty. Auth uses the machine credentials (HTTPS credential helper / SSH key).",
  "settings.project.cloneNeedPathBefore": "Set and save the",
  "settings.project.cloneNeedPathAfter": "before cloning.",
  "settings.project.cloneTarget": "Target:",
  "settings.project.protocol": "Protocol",
  "settings.project.cloneViaHttps": "Clone via HTTPS",
  "settings.project.cloneViaSsh": "Clone via SSH",
  "settings.project.repository": "Repository",
  "settings.project.cloning": "Cloning…",
  "settings.project.clone": "Clone",
  "settings.project.cloneDone": "Clone finished into {path}",

  // NEXT-8: active code hosting provider picker (Project Settings → Code)
  "settings.codeHost.providerLabel": "Active code hosting provider",
  "settings.codeHost.description":
    "Used by the Create PR/MR button in the Git tab, the PR Inbox, and the open-PR-after-Review automation. Fallback: GitHub → GitLab → Bitbucket.",

  // IntegrationForm
  "settings.integration.savedPlaceholder": "Saved — fill in to replace",
  "settings.integration.mode": "Mode",
  "settings.integration.mcpNotExecuted": "mcp (not executed yet)",
  "settings.integration.testConnection": "Test Connection",
  "settings.tools.autoCompactTitle": "Auto-compact context",
  "settings.tools.autoCompactDescription":
    "When context window usage crosses the threshold, older turns are summarized into a structured summary. Fires once per threshold and the original history is kept.",
  "settings.tools.autoCompactPercent": "% of context window",
};
