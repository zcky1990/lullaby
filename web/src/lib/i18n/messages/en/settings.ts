import type { MessageDict } from "../../types";

/** Global Settings + Project Settings + form integrasi/LLM. */
export const settings: MessageDict = {
  // GlobalSettingsPanel — side menu
  "settings.global.title": "Global Settings",
  "settings.global.section.appearance": "Appearance & Editor",
  "settings.global.section.llm": "LLM Providers",
  "settings.global.section.roles": "Roles",
  "settings.global.section.prompts": "Prompts",
  "settings.global.section.mcp": "MCP",
  "settings.global.section.skills": "Skills",
  "settings.global.section.tools": "Tools",
  "settings.global.section.lsp": "Language Servers",
  "settings.global.section.automation": "Automation",
  "settings.global.section.workflow": "Workflow",
  "settings.global.section.notifications": "Notifications",
  "settings.global.section.terminal": "Terminal",
  "settings.global.section.keybindings": "Keybindings",
  "settings.global.section.backup": "Backup & Restore",
  "settings.global.section.about": "About",

  // GlobalSettingsView — Appearance
  "settings.global.appearance.title": "Appearance",
  "settings.global.appearance.description": "App color theme and app font.",
  "settings.global.appearance.colorTheme": "Color theme",
  "settings.global.appearance.mode": "Mode",
  "settings.global.appearance.appFont": "App font",

  "settings.global.colorTheme.lullaby": "Lullaby",
  "settings.global.colorTheme.lullabyDescription":
    "Midnight indigo + soft gold — matches the brand icon",
  "settings.global.colorTheme.vscode": "VS Code",
  "settings.global.colorTheme.vscodeDescription": "VS Code look (blue, dark gray)",
  "settings.global.colorTheme.shadcn": "shadcn",
  "settings.global.colorTheme.shadcnDescription": "Neutral black and white",
  "settings.global.colorTheme.claude": "Claude",
  "settings.global.colorTheme.claudeDescription": "Warm cream with terracotta accents",
  "settings.global.colorTheme.supabase": "Supabase",
  "settings.global.colorTheme.supabaseDescription": "Emerald green with a dark feel",
  "settings.global.colorTheme.apple": "Apple",
  "settings.global.colorTheme.appleDescription":
    "Clean macOS/iOS look with blue accent",
  "settings.global.colorTheme.appleGlass": "Apple Glass",
  "settings.global.colorTheme.appleGlassDescription":
    "Apple with translucent frosted-glass surfaces and blur",

  "settings.global.theme.light": "Light",
  "settings.global.theme.dark": "Dark",
  "settings.global.theme.system": "System",

  "settings.global.font.system": "System",
  "settings.global.font.inter": "Inter",
  "settings.global.font.manrope": "Manrope",
  "settings.global.font.jetbrains": "JetBrains Mono",
  "settings.global.font.fira": "Fira Code",
  "settings.global.font.menlo": "Menlo",
  "settings.global.font.consolas": "Consolas",
  "settings.global.font.monospace": "Monospace",

  // GlobalSettingsView — Editor
  "settings.global.editor.title": "Editor",
  "settings.global.editor.description": "Theme, font, and text size of the code editor (Monaco).",
  "settings.global.editor.theme": "Editor theme",
  "settings.global.editor.font": "Editor font",
  "settings.global.editor.fontSize": "Font size",
  "settings.global.editor.fontSizeAria": "Editor font size",
  "settings.global.editor.typeScriptService": "TypeScript service",
  "settings.global.editor.typeScriptLabel": "Monaco built-in TypeScript/JavaScript IntelliSense",
  "settings.global.editor.typeScriptHint":
    "Turn this off when you use a language server (LSP) for TS/JS: the ~7 MB worker is not downloaded and the language service chunk is skipped. Syntax highlighting stays on; changes apply to editors opened after the app is reloaded.",

  // GlobalSettingsView — Editor behavior (VSX-5)
  "settings.global.editor.behaviorDescription":
    "Editor behavior: word wrap, indentation, minimap, and display features. Changes apply to open editors without reloading the app.",
  "settings.global.editor.tabSize": "Tab size",
  "settings.global.editor.tabSizeHint":
    "Automatic indentation detection is off so this value is always used.",
  "settings.global.editor.renderWhitespace": "Render whitespace",
  "settings.global.editor.renderWhitespace.none": "Never",
  "settings.global.editor.renderWhitespace.selection": "On selection",
  "settings.global.editor.renderWhitespace.all": "Always",
  "settings.global.editor.wordWrapLabel": "Wrap long lines",
  "settings.global.editor.insertSpacesLabel": "Tab inserts spaces",
  "settings.global.editor.insertSpacesHint": "Turn off to insert a real tab character.",
  "settings.global.editor.minimapLabel": "Show minimap",
  "settings.global.editor.stickyScrollLabel": "Pin the enclosing scope at the top",
  "settings.global.editor.stickyScrollHint":
    "The feature module is downloaded only when this is enabled; open editors reload once.",
  "settings.global.editor.inlayHintsLabel": "Inline parameter name hints",
  "settings.global.editor.inlayHintsHint":
    "Hints come from the TypeScript service or an LSP. The feature module is downloaded only when this is enabled.",
  "settings.global.editor.fontLigaturesLabel": "Enable font ligatures",
  "settings.global.editor.fontLigaturesHint":
    "Only affects fonts that ship ligatures (e.g. Fira Code, JetBrains Mono).",

  // VSX-4: format on save (Global Settings → Appearance → Editor)
  "settings.global.editor.formatOnSaveLabel": "Format file on save",
  "settings.global.editor.formatOnSaveHint":
    "Runs Monaco's Format Document before Cmd/Ctrl+S writes the file. Markdown and languages without a formatter are skipped; if formatting fails the file is saved as-is.",
  "editor.formatOnSaveFailed": "Format on save failed — the file was saved as-is.",
  "editor.formatNoTarget": "Format document: no open editor for this file.",

  // NEXT-13: Global Settings → Keybindings
  "settings.keybindings.title": "Keybindings",
  "settings.keybindings.description":
    "Every shortcut lives in one registry. Click Change then press a new combination — it applies immediately and is stored in the global preferences (ui_preferences.keybindings).",
  "settings.keybindings.searchPlaceholder": "Search action or shortcut…",
  "settings.keybindings.searchAria": "Search actions",
  "settings.keybindings.empty": "No matching action.",
  "settings.keybindings.change": "Change",
  "settings.keybindings.changeAria": "Change shortcut for {name}",
  "settings.keybindings.recording": "Press shortcut…",
  "settings.keybindings.cancel": "Cancel",
  "settings.keybindings.reset": "Reset",
  "settings.keybindings.resetAria": "Reset shortcut for {name} to default",
  "settings.keybindings.resetAll": "Reset all",
  "settings.keybindings.unbind": "Unbind",
  "settings.keybindings.none": "—",
  "settings.keybindings.hint": "While recording: Esc cancels, Backspace unbinds the shortcut.",
  "settings.keybindings.conflict": "Conflicts with {names}",
  "settings.keybindings.conflictsTitle": "Keybinding conflicts",
  "settings.keybindings.conflictLine": "{chord} is used by {names}",
  "settings.keybindings.defaultHint": "Default: {chord}",
  "settings.keybindings.overrideBadge": "Changed",

  "settings.global.editorTheme.auto": "Auto",
  "settings.global.editorTheme.light": "Light",
  "settings.global.editorTheme.dark": "Dark",
  "settings.global.editorTheme.hcDark": "HC Dark",
  "settings.global.editorTheme.hcLight": "HC Light",

  // GlobalSettingsView — Chat
  "settings.global.chat.title": "Chat",
  "settings.global.chat.description": "Font and text size for chat messages and input.",
  "settings.global.chat.font": "Chat font",
  "settings.global.chat.size": "Chat font size",
  "settings.global.chat.previewTitle": "Sample chat message",
  "settings.global.chat.previewBody": "These settings apply to chat messages and input.",

  // GlobalSettingsView — Icons
  "settings.global.icons.title": "Icons",
  "settings.global.icons.description": "Size and weight of interface icons.",
  "settings.global.icons.size": "Icon size",
  "settings.global.icons.weight": "Icon weight",
  "settings.global.iconSize.sm": "Compact",
  "settings.global.iconSize.md": "Normal",
  "settings.global.iconSize.lg": "Large",
  "settings.global.iconWeight.light": "Light",
  "settings.global.iconWeight.regular": "Regular",
  "settings.global.iconWeight.bold": "Bold",

  // GlobalSettingsView — About
  "settings.global.about.title": "About",
  "settings.global.about.description":
    "AI-powered developer companion for repetitive work — so you can focus on building things that matter.",
  "settings.global.about.name": "Name",
  "settings.global.about.version": "Version",
  "settings.global.about.dataDir": "Data dir",

  // LlmProvidersSettings
  "settings.llm.title": "LLM Providers",
  "settings.llm.description":
    "Global LLM providers, shared by every project (chat and ticket generation).",
  "settings.llm.add": "Provider",
  "settings.llm.empty": "No LLM provider yet. Add at least one for chat and ticket generation.",
  "settings.llm.newProvider": "New provider",

  // LlmProviderForm
  "settings.llm.form.mode": "Mode",
  "settings.llm.form.savedPlaceholder": "Stored — enter a value to replace it",
  "settings.llm.form.testConnection": "Test Connection",
  "settings.llm.form.confirmDelete": "Delete this provider?",

  // LlmProviderModelSelect
  "settings.llm.model.aria": "Select provider / model",
  "settings.llm.model.placeholder": "Provider",

  // RolesSettings
  "settings.roles.title": "Roles",
  "settings.roles.description":
    "A role decides the persona and LLM provider used automatically in chat.",
  "settings.roles.add": "Role",
  "settings.roles.empty": "No role yet. Add a role for a custom persona + provider.",
  "settings.roles.newRole": "New role",
  "settings.roles.form.name": "Name",
  "settings.roles.form.description": "Short description",
  "settings.roles.form.descriptionPlaceholder": "optional",
  "settings.roles.form.namePlaceholder": "e.g. Backend Engineer",
  "settings.roles.form.persona": "Persona",
  "settings.roles.form.personaPlaceholder":
    "You are a senior backend engineer. Always consider performance, security, and tests…",
  "settings.roles.form.provider": "LLM provider",
  "settings.roles.form.providerAria": "Role provider",
  "settings.roles.form.providerFollow": "Follow chat selection",
  "settings.roles.form.providerHint":
    "When selected, chat automatically uses this provider while the role is active.",
  "settings.roles.form.errorRequired": "Name and persona are required.",
  "settings.roles.form.confirmDelete": 'Delete role "{name}"?',

  // PromptsSettings
  "settings.prompts.title": "Prompts",
  "settings.prompts.description":
    "Override the global system prompt for Build and Plan modes, plus the prompt used by Generate ticket on the Document tab. The role persona (if active) is still prepended to the chat prompts.",
  "settings.prompts.loading": "Loading prompts…",
  "settings.prompts.systemLabel": "SYSTEM PROMPT (Build)",
  "settings.prompts.planLabel": "PLAN PROMPT",
  "settings.prompts.ticketLabel": "TICKET GENERATION PROMPT (document → ticket)",
  "settings.prompts.ticketHint":
    "Used by the Generate ticket button on the Document tab. The document title and content are sent as the user message; this text is the system prompt.",
  "settings.prompts.resetDefault": "Reset to default",
  "settings.prompts.custom": "Using a custom prompt.",
  "settings.prompts.default": "Using the default.",
  "settings.prompts.saved": "Saved.",

  "settings.llm.cli.tab": "CLI Agent",
  "settings.llm.cli.badge": "CLI",
  "settings.llm.cli.badgeParen": "(CLI)",
  "settings.llm.cli.kind": "CLI",
  "settings.llm.cli.cursor": "Cursor CLI (cursor-agent)",
  "settings.llm.cli.antigravity": "Antigravity CLI (agy)",
  "settings.llm.cli.name": "Name",
  "settings.llm.cli.model": "Model",
  "settings.llm.cli.modelPlaceholder": "optional — leave empty for the CLI default",
  "settings.llm.cli.loadModels": "Load models from CLI",
  "settings.llm.cli.pickModel": "Pick a model",
  "settings.llm.cli.modelsLoaded": "Loaded {count} models from the CLI.",
  "settings.llm.cli.apiKey": "API Key (optional)",
  "settings.llm.cli.apiKeyPlaceholder": "CURSOR_API_KEY — or use a local CLI login",
  "settings.llm.cli.apiKeyHint":
    "Leave empty to use the local CLI login session. Keys are stored encrypted.",
  "settings.llm.cli.command": "Binary path",
  "settings.llm.cli.commandCursor": "auto-detect cursor-agent / agent",
  "settings.llm.cli.commandAgy": "auto-detect agy",
  "settings.llm.cli.timeout": "Timeout (seconds)",
  "settings.llm.cli.sandbox": "Sandbox",
  "settings.llm.cli.sandboxDefault": "CLI default",
  "settings.llm.cli.sandboxEnabled": "Enabled",
  "settings.llm.cli.sandboxDisabled": "Disabled",
  "settings.llm.cli.allowEdits": "Allow file edits in Build mode",
  "settings.llm.cli.autoApprove": "Auto-approve CLI tool use in Build mode",
};
