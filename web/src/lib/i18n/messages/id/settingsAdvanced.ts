import type { MessageDict } from "../../types";

/** Global Settings bagian MCP/Skills/Tools/LSP/Notifications/Backup + Project Settings. */
export const settingsAdvanced: MessageDict = {
  // McpSettings
  "settings.mcp.descriptionPrefix":
    "Server MCP global (Model Context Protocol). Default: agent hanya melihat nama server dan boleh memanggil list_mcp_tools / call_mcp_tool jika perlu. Inject penuh mengekspos setiap tool sebagai",
  "settings.mcp.descriptionSuffix":
    "Nonaktifkan per-tool di bawah setelah Refresh tools.",
  "settings.mcp.serverCount": "{count} server",
  "settings.mcp.globalOn": "MCP aktif",
  "settings.mcp.globalOff": "MCP nonaktif",
  "settings.mcp.toggleGlobalAria": "Aktifkan MCP",
  "settings.mcp.injectChat": "Inject semua tool ke chat",
  "settings.mcp.injectChatHint":
    "Mati (default): progressive — list_mcp_tools / call_mcp_tool hanya saat dibutuhkan (tanpa spawn Playwright tiap chat). Nyala: inject semua tool enabled sebagai mcp_* saat chat mulai.",
  "settings.mcp.injectChatAria": "Inject semua tool MCP ke chat",
  "settings.mcp.editJson": "Edit JSON",
  "settings.mcp.addServer": "Tambah server",
  "settings.mcp.loading": "Memuat konfigurasi MCP…",
  "settings.mcp.empty": "Belum ada server MCP. Tambahkan server stdio (command) atau http (url).",
  "settings.mcp.tools": "Tools",
  "settings.mcp.enableServer": "Aktifkan {name}",
  "settings.mcp.disableServer": "Nonaktifkan {name}",
  "settings.mcp.editServer": "Edit {name}",
  "settings.mcp.deleteServer": "Hapus {name}",
  "settings.mcp.noTools": "Server tidak menyediakan tool.",
  "settings.mcp.enableTool": "Aktifkan {name}",
  "settings.mcp.disableTool": "Nonaktifkan {name}",
  "settings.mcp.jsonAddTitle": "Tambah server MCP (JSON)",
  "settings.mcp.jsonEditTitle": "Edit konfigurasi MCP (JSON)",
  "settings.mcp.jsonFormatPrefix": "Format sama seperti",
  "settings.mcp.jsonFormatCursor": "di Cursor:",
  "settings.mcp.jsonFormatSuffix": "berisi command/args/env atau url/headers.",
  "settings.mcp.dialogAddTitle": "Tambah server MCP",
  "settings.mcp.dialogEditTitle": "Edit server MCP",
  "settings.mcp.dialogDescription": "Konfigurasi disimpan lokal. Header/env dapat berisi token.",
  "settings.mcp.name": "Nama",
  "settings.mcp.namePlaceholder": "mis. filesystem",
  "settings.mcp.transport": "Transport",
  "settings.mcp.transportAria": "Transport MCP",
  "settings.mcp.transportStdio": "stdio (command)",
  "settings.mcp.transportHttp": "http (url)",
  "settings.mcp.command": "Command",
  "settings.mcp.args": "Args (satu per baris)",
  "settings.mcp.env": "Env (KEY=VALUE per baris)",
  "settings.mcp.headers": "Headers (KEY=VALUE per baris)",
  "settings.mcp.url": "URL",
  "settings.mcp.errorNameRequired": "Nama server wajib diisi.",
  "settings.mcp.errorCommandRequired": "Command wajib untuk transport stdio.",
  "settings.mcp.errorUrlRequired": "URL wajib untuk transport http.",
  "settings.mcp.jsonErrorObject": '"{name}": harus berupa objek.',
  "settings.mcp.jsonErrorCommandOrUrl": '"{name}": butuh "command" atau "url".',
  "settings.mcp.jsonErrorUrlScheme": '"{name}": url harus http(s).',
  "settings.mcp.jsonErrorInvalid": "JSON tidak valid: {message}",
  "settings.mcp.jsonErrorMissingServers": 'JSON harus berisi objek "mcpServers".',
  "settings.mcp.jsonErrorEmptyServers": "Minimal satu server di mcpServers.",

  // SkillsSettings
  "settings.skills.intro": "Skill adalah folder",
  "settings.skills.frontmatter": "berisi frontmatter",
  "settings.skills.toolIntro": "AI memilih skill lewat tool",
  "settings.skills.toolOutro": "saat deskripsinya cocok dengan tugas.",
  "settings.skills.active": "Skills aktif",
  "settings.skills.inactive": "Skills nonaktif",
  "settings.skills.toggleAria": "Aktifkan skills",
  "settings.skills.integrationCount":
    "{count} skill integrasi API (Docmost, Jira, Confluence, ClickUp) terpasang di Global.",
  "settings.skills.integrationAuto":
    "Skill integrasi API (Docmost, Jira, Confluence, ClickUp) otomatis dipasang ke Global saat aplikasi pertama dibuka.",
  "settings.skills.integrationConfigIntro": "Token integrasi diatur per project di",
  "settings.skills.integrationConfigLink": "Project Settings → Integrations",
  "settings.skills.integrationConfigOutro": "dan disimpan di",
  "settings.skills.statTotal": "Total skill",
  "settings.skills.statActive": "Aktif",
  "settings.skills.statDisabled": "Nonaktif",
  "settings.skills.statSources": "Sumber",
  "settings.skills.searchPlaceholder": "Cari nama, deskripsi, atau path skill…",
  "settings.skills.searchAria": "Cari skill",
  "settings.skills.filterAria": "Filter sumber skill",
  "settings.skills.allSources": "Semua sumber",
  "settings.skills.loading": "Memuat skills…",
  "settings.skills.source.workspace": "Workspace",
  "settings.skills.source.workspaceDescription": "Dibaca dari .agents/skills, prioritas tertinggi",
  "settings.skills.source.project": "Project",
  "settings.skills.source.projectDescription": "Dibuat otomatis dari chat Build",
  "settings.skills.source.global": "Global",
  "settings.skills.source.globalDescription": "Tersedia untuk semua project",
  "settings.skills.source.builtin": "Builtin",
  "settings.skills.source.builtinDescription": "Bundled bersama aplikasi",
  "settings.skills.workspacePlaceholder": "(pilih project untuk skill workspace)",
  "settings.skills.projectPlaceholder": "(pilih project untuk skill project)",
  "settings.skills.showing": "Menampilkan {filtered} dari {total} skill",
  "settings.skills.resetFilter": "Reset filter",
  "settings.skills.emptyBefore":
    "Belum ada skill. Jalankan chat Build, atau buat folder (mis.",
  "settings.skills.emptyAfter": ") di salah satu folder di atas.",
  "settings.skills.noMatch": "Tidak ada skill yang cocok dengan filter.",
  "settings.skills.integrationBadge": "Integrasi API",
  "settings.skills.disabledBadge": "nonaktif",
  "settings.skills.enableSkill": "Aktifkan {name}",
  "settings.skills.disableSkill": "Nonaktifkan {name}",
  "settings.skills.noDescription": "(tanpa deskripsi)",

  // ChatToolsSettings
  "settings.tools.title": "Tools",
  "settings.tools.description":
    "Atur auto-approve dan cara review write file di chat Build, batas langkah agent, dan enable/disable tool. Perubahan hanya berlaku untuk chat interaktif (bukan workflow agent).",
  "settings.tools.autoApproveTitle": "Auto-approve file writes",
  "settings.tools.autoApproveBefore": "Jika aktif,",
  "settings.tools.autoApproveAfter":
    "langsung ditulis ke disk tanpa Review tab. Default nonaktif.",
  "settings.tools.reviewTitle": "Review perubahan AI",
  "settings.tools.reviewModeAfter": "Setelah selesai",
  "settings.tools.reviewModeAfterHint":
    "(default): perubahan langsung diterapkan selama agent bekerja, lalu semua file dikumpulkan di tab Review ketika chat selesai — chat tidak terblokir.",
  "settings.tools.reviewModeBefore": "Sebelum diterapkan",
  "settings.tools.reviewModeBeforeHint":
    ": agent berhenti dan menunggu persetujuan per hunk sebelum menulis ke disk.",
  "settings.tools.reviewModeAria": "Mode review perubahan",
  "settings.tools.reviewKeepTitle": "Durasi simpan antrean review",
  "settings.tools.reviewKeepDescription":
    "Berapa lama run dengan hunk Keep/Revert tetap di memori setelah chat selesai (1–168 jam). Default 24. Restart aplikasi tetap menghapus antrean Review.",
  "settings.tools.hours": "jam",
  "settings.tools.resetReviewKeep": "Reset 24 jam",
  "settings.tools.maxStepsTitle": "Max agent steps",
  "settings.tools.maxStepsDescription":
    "Kosong = unlimited (seperti OpenCode). Jika diisi, langkah terakhir memaksa jawaban teks saja (tanpa tool) + ringkasan progress.",
  "settings.tools.unlimited": "Unlimited",
  "settings.tools.alwaysAllowTitle": "Always allow (tool)",
  "settings.tools.alwaysAllowDescription":
    "Tool di daftar ini dijalankan tanpa meminta izin di sidebar chat.",
  "settings.tools.alwaysAllowEmpty":
    'Belum ada. Pilih "Always allow" saat chat meminta izin tool.',
  "settings.tools.revokeAria": "Cabut izin {name}",
  "settings.tools.chatToolsTitle": "Tool chat",
  "settings.tools.chatToolsDescription":
    "Tool yang dimatikan tidak dikirim ke model dan ditolak jika dipanggil.",
  "settings.tools.enableAll": "Enable all",
  "settings.tools.badgeAutoApproveOn": "Auto-approve on",
  "settings.tools.badgeReviewEnd": "Review di akhir",
  "settings.tools.badgeNeedsApproval": "Needs approval",
  "settings.tools.enableToolAria": "Enable {name}",
  "settings.tools.maxStepsError": "Max steps harus kosong (unlimited) atau angka 1–200.",
  "settings.tools.reviewKeepError": "Durasi simpan review harus angka 1–168 jam.",

  // LspSettings
  "settings.lsp.title": "Language Servers",
  "settings.lsp.description":
    "Hubungkan Monaco ke language server (LSP) untuk diagnostics, completion, hover, go to definition, references, rename, dan formatting. Server dijalankan lokal dengan hak user. Language server",
  "settings.lsp.notBundled": "tidak di-bundle",
  "settings.lsp.beforeNpx": "— install sendiri atau gunakan preset",
  "settings.lsp.loading": "Memuat konfigurasi LSP…",
  "settings.lsp.enable": "Aktifkan LSP",
  "settings.lsp.enableDescription":
    "{count} server aktif. Setelah disimpan, tab file terbuka reconnect otomatis.",
  "settings.lsp.unsaved": "Belum disimpan",
  "settings.lsp.configuredCount": "{count} server terkonfigurasi",
  "settings.lsp.addPreset": "Tambah preset",
  "settings.lsp.empty":
    "Belum ada language server. Tambahkan preset, lalu sesuaikan command/args bila perlu.",
  "settings.lsp.serverName": "Nama server",
  "settings.lsp.probe": "Cek",
  "settings.lsp.enableServer": "Aktifkan {name}",
  "settings.lsp.deleteServer": "Hapus {name}",
  "settings.lsp.command": "Command",
  "settings.lsp.languages": "Languages (pisahkan koma)",
  "settings.lsp.args": "Args (satu argumen per baris)",
  "settings.lsp.environment": "Environment (opsional)",
  "settings.lsp.initOptions": "Initialization options (JSON, opsional)",
  "settings.lsp.initOptionsHint": "Dikirim ke language server sebagai",
  "settings.lsp.fixInitOptions": "Perbaiki initialization options sebelum menyimpan.",
  "settings.lsp.initOptionsError": "Initialization options harus objek JSON.",
  "settings.lsp.jsonInvalid": "JSON tidak valid: {message}",
  "settings.lsp.probing": "Mengecek command…",
  "settings.lsp.probeFound": "Ditemukan: {path}",
  "settings.lsp.probeNotFound": "Tidak ditemukan: {command}",
  "settings.lsp.probePathNote": "({path})",
  "settings.lsp.probeNpxNote": "(probe hanya mengecek binary npx, bukan package args)",
  "settings.lsp.npxModeHint": "Mode npx: tombol Cek hanya memverifikasi binary",
  "settings.lsp.securityPrefix":
    "Keamanan: language server adalah proses lokal yang Anda konfigurasi sendiri. Hanya jalankan command tepercaya. Preset",
  "settings.lsp.securitySuffix":
    "dapat mengunduh package saat pertama kali dipakai dan membutuhkan Node + koneksi internet.",

  // NotificationSettings
  "settings.notifications.title": "Notifications",
  "settings.notifications.description":
    "Daftarkan channel (Slack / Google Chat / Discord / webhook). Di workflow YAML, kirim pesan lewat step",
  "settings.notifications.descriptionWith": "dengan",
  "settings.notifications.descriptionOutro": "sesuai nama channel di sini.",
  "settings.notifications.loading": "Memuat…",
  "settings.notifications.channelCount": "{count} channel",
  "settings.notifications.testAll": "Test semua",
  "settings.notifications.addChannel": "Tambah channel",
  "settings.notifications.emptyBefore":
    "Belum ada channel. Tambahkan Slack / Google Chat / Discord / webhook,",
  "settings.notifications.emptyAfter": "lalu referensikan namanya di step",
  "settings.notifications.webhookSaved": "Webhook tersimpan",
  "settings.notifications.enableChannel": "Aktifkan {name}",
  "settings.notifications.test": "Test",
  "settings.notifications.editChannel": "Edit {name}",
  "settings.notifications.deleteChannel": "Hapus {name}",
  "settings.notifications.errorNameRequired": "Nama channel wajib diisi.",
  "settings.notifications.errorWebhookUrl": "Webhook URL harus http(s).",
  "settings.notifications.updated": "Channel diperbarui.",
  "settings.notifications.added": "Channel ditambahkan.",
  "settings.notifications.removed": "Channel dihapus.",
  "settings.notifications.testSent": "Test notifikasi terkirim.",
  "settings.notifications.testSentCount": "Test terkirim ke {count} channel.",
  "settings.notifications.failed": "gagal",
  "settings.notifications.testFailed": "Test gagal.",
  "settings.notifications.editTitle": "Edit channel",
  "settings.notifications.addTitle": "Tambah channel",
  "settings.notifications.dialogDescription": "Nama channel dipakai di YAML sebagai",
  "settings.notifications.dialogDescriptionOutro": "Webhook URL hanya disimpan lokal.",
  "settings.notifications.name": "Nama",
  "settings.notifications.typeLabel": "Tipe",
  "settings.notifications.webhookUrl": "Webhook URL",
  "settings.notifications.active": "Aktif",
  "settings.notifications.channelActiveAria": "Channel aktif",
  "settings.notifications.type.slack": "Slack",
  "settings.notifications.type.slackHint": "Incoming Webhook URL dari Slack app / workspace",
  "settings.notifications.type.googleChat": "Google Chat",
  "settings.notifications.type.googleChatHint": "Incoming webhook URL dari space Google Chat",
  "settings.notifications.type.discord": "Discord",
  "settings.notifications.type.discordHint": "Webhook URL channel Discord",
  "settings.notifications.type.webhook": "Generic webhook",
  "settings.notifications.type.webhookHint": "POST JSON event ke URL kustom",

  // BackupSettings
  "settings.backup.exportTitleGlobal": "Export global",
  "settings.backup.exportTitleProject": "Export project",
  "settings.backup.exportDescriptionGlobal":
    "Menyimpan seluruh config (settings, LLM provider, role, integrasi) dan database (project, tiket lokal, dokumen lokal, riwayat chat, workflow) ke satu file JSON.",
  "settings.backup.exportDescriptionProject":
    "Menyimpan config integration project ini beserta database-nya: tiket lokal, dokumen lokal, riwayat chat, dan workflow run.",
  "settings.backup.includeSecrets": "Sertakan nilai rahasia",
  "settings.backup.plainText": "plain text",
  "settings.backup.includeSecretsDescription":
    "API key, token integrasi, dan webhook URL disertakan apa adanya. Tanpa opsi ini, nilainya diganti",
  "settings.backup.safePlaceWarning": "Simpan file di tempat aman.",
  "settings.backup.download": "Unduh backup",
  "settings.backup.saveToFolder": "Simpan ke folder backup",
  "settings.backup.preparing": "Menyiapkan…",
  "settings.backup.fileBackup": "File backup",
  "settings.backup.downloadMessage":
    "File backup dibuat ({size}). Jika unduhan diblokir, pakai “Simpan ke folder backup”.",
  "settings.backup.savedMessage": "Backup tersimpan di disk ({size}).",
  "settings.backup.importTitleGlobal": "Import global",
  "settings.backup.importTitleProject": "Import project",
  "settings.backup.importDescriptionGlobal":
    "Memulihkan config & database dari file backup. Gunakan mode Merge untuk menambal data yang ada, atau Replace untuk mengganti seluruh isi.",
  "settings.backup.importDescriptionProject":
    "Memulihkan data dari file backup ke project ini. Tiket, sesi chat, dan workflow run diimpor sebagai salinan baru.",
  "settings.backup.importMode": "Mode import",
  "settings.backup.merge": "Merge",
  "settings.backup.mergeAria": "Mode merge",
  "settings.backup.replace": "Replace (hapus data lama)",
  "settings.backup.replaceAria": "Mode replace",
  "settings.backup.mergeDescription":
    "Data lama dipertahankan; baris dengan id sama akan ditimpa.",
  "settings.backup.replaceDescription":
    "Data lama dihapus lebih dulu sebelum import. Tidak bisa dibatalkan.",
  "settings.backup.confirmReplaceGlobal":
    "Import mode REPLACE akan MENGHAPUS seluruh config & database aplikasi (project, tiket, chat, workflow), lalu menggantinya dengan isi file backup.\n\nLanjutkan?",
  "settings.backup.confirmReplaceProject":
    "Import mode REPLACE akan menghapus tiket lokal, dokumen lokal, sesi chat, integration, dan workflow milik project ini, lalu menggantinya dengan isi backup.\n\nLanjutkan?",
  "settings.backup.pickFile": "Pilih file backup",
  "settings.backup.import": "Import",
  "settings.backup.selectProjectFirst": "Pilih project dulu.",
  "settings.backup.previewTitle": "Preview file",
  "settings.backup.previewMeta": "{name} · diekspor {date}",
  "settings.backup.previewSecrets": " · berisi rahasia",
  "settings.backup.noData": "Tidak ada data.",
  "settings.backup.reloadApp": "Muat ulang aplikasi",

  // AutomationSettings
  "settings.workflow.title": "Workflow",
  "settings.workflow.description":
    "Retensi cache continue-from-failed di `.workflows/cache` pada tiap workspace project.",
  "settings.workflow.loading": "Memuat…",
  "settings.workflow.cacheKeepHours": "Retensi cache (jam)",
  "settings.workflow.cacheKeepHoursDescription":
    "Berapa lama output step disimpan agar run yang gagal bisa dilanjutkan (1–168 jam). File lama dihapus otomatis.",

  "settings.automation.title": "Automation",
  "settings.automation.descriptionPrefix": "Saat aktif, menggeser tiket dari",
  "settings.automation.descriptionMid": "ke",
  "settings.automation.descriptionOutro":
    "membuka Chat Build baru dan meminta agent mengerjakan tiket tersebut. Perubahan file tetap lewat Review tab.",
  "settings.automation.loading": "Memuat…",
  "settings.automation.autoBuild": "Auto-build on In Progress",
  "settings.automation.autoBuildDescription":
    "Trigger hanya To Do → In Progress. Default nonaktif.",
  "settings.automation.autoBuildIsolated": "Auto-build di worktree terisolasi",
  "settings.automation.autoBuildIsolatedDescription":
    "Auto-build membuat branch + worktree sementara di app data dir, jadi beberapa tiket bisa dikerjakan paralel tanpa saling menimpa working tree utama. Hasilnya di-merge dari panel Worktree/tab Review.",
  "settings.automation.autoTransition": "Pindahkan tiket setelah Build + Review",
  "settings.automation.autoTransitionDescription":
    "Setelah Build berhasil dan Review diterima, tiket dipindahkan dari In Progress ke Test — atau langsung ke Done bila tiket tidak punya langkah test (label no-test / deskripsi menyebut \"tanpa test\"). Run yang dibatalkan, review yang masih menunggu, dan review yang ditolak akan dilewati. Setiap perpindahan dicatat di timeline sebagai ticket.transitioned.",
  "settings.automation.autoOpenPr": "Buka PR setelah Review",
  "settings.automation.autoOpenPrDescription":
    "Setelah Review diterima, buat pull request/merge request untuk branch aktif (butuh integrasi code hosting: GitHub/GitLab/Bitbucket) dan tulis URL PR-nya ke deskripsi tiket.",

  // TerminalSettings
  "settings.terminal.title": "Terminal",
  "settings.terminal.description":
    "Shell default untuk session terminal baru. Bisa diganti per session di panel Terminal sebelum menekan +.",
  "settings.terminal.loading": "Memuat…",
  "settings.terminal.defaultShell": "Default shell",
  "settings.terminal.defaultShellDescription":
    "Disimpan di global settings. Session yang sudah terbuka tidak berubah.",
  "settings.terminal.zshHint": "/bin/zsh (default di macOS)",
  "settings.terminal.bashHint": "/bin/bash",

  // LayoutSettings
  "settings.layout.title": "Layout",
  "settings.layout.deepWork": "Deep work",
  "settings.layout.descriptionPrefix":
    "menyembunyikan activity bar, panel kiri, tab strip, dan status bar sehingga tersisa Kanban + chat. Toggle cepat",
  "settings.layout.modeLabel": "Mode layout",
  "settings.layout.modeStandard": "Standard",
  "settings.layout.modeFocus": "Deep work",
  "settings.layout.savedLocally":
    "Disimpan lokal di mesin ini (tidak ikut export/import config).",

  // SettingsPanel
  "settings.panel.title": "Settings",
  "settings.panel.workspace": "Workspace",
  "settings.panel.integrations": "Integrations",
  "settings.panel.activity": "Activity",
  "settings.panel.backup": "Backup & Restore",

  // SettingsView
  "settings.project.loading": "Memuat…",
  "settings.project.workspaceInfo": "Workspace: {path}",
  "settings.project.workspace": "Workspace",
  "settings.project.cloneRepository": "Clone repository",
  "settings.project.sectionDocument": "Document",
  "settings.project.sectionTicket": "Ticket",
  "settings.project.sectionCode": "Code",
  "settings.project.addSection": "Tambah {section}",
  "settings.project.chooseType": "Pilih tipe",
  "settings.project.comingSoon": "segera",
  "settings.project.emptySection": "Belum ada {section}. Klik tombol",
  "settings.project.emptySectionOutro": "untuk menambahkan.",
  "settings.project.workspaceFormDescription":
    "Folder repo/proyek di komputer ini. Menu",
  "settings.project.explorer": "Explorer",
  "settings.project.workspaceFormDescriptionMid": "muncul setelah workspace diset.",
  "settings.project.documentWorkspace": "Document workspace",
  "settings.project.workspaceFormDescriptionOutro":
    "adalah folder markdown untuk dokumen lokal (bisa disync ke Docmost nanti).",
  "settings.project.workspacePath": "Path workspace",
  "settings.project.workspacePlaceholder": "Folder workspace…",
  "settings.project.documentPlaceholder": "Folder dokumen lokal…",
  "settings.project.pickFolder": "Pilih folder",
  "settings.project.pickFolderDesktopOnly": "Folder picker hanya di app desktop",
  "settings.project.pickWorkspaceFolderAria": "Pilih folder workspace",
  "settings.project.pickDocumentFolderAria": "Pilih folder document workspace",
  "settings.project.cloneDescription":
    "Clone langsung ke path workspace di atas. Folder harus kosong. Auth memakai credential mesin (HTTPS credential helper / SSH key).",
  "settings.project.cloneNeedPathBefore": "Set dan simpan",
  "settings.project.cloneNeedPathAfter": "dulu sebelum clone.",
  "settings.project.cloneTarget": "Tujuan:",
  "settings.project.protocol": "Protokol",
  "settings.project.cloneViaHttps": "Clone via HTTPS",
  "settings.project.cloneViaSsh": "Clone via SSH",
  "settings.project.repository": "Repository",
  "settings.project.cloning": "Cloning…",
  "settings.project.clone": "Clone",
  "settings.project.cloneDone": "Clone selesai ke {path}",

  // NEXT-8: pemilih provider code hosting (Project Settings → Code)
  "settings.codeHost.providerLabel": "Provider code hosting aktif",
  "settings.codeHost.description":
    "Dipakai tombol Buat PR/MR di tab Git, PR Inbox, dan Automation buka PR setelah Review. Fallback: GitHub → GitLab → Bitbucket.",

  // IntegrationForm
  "settings.integration.savedPlaceholder": "Tersimpan — isi untuk mengganti",
  "settings.integration.mode": "Mode",
  "settings.integration.mcpNotExecuted": "mcp (belum dieksekusi)",
  "settings.integration.testConnection": "Test Connection",
  "settings.tools.autoCompactTitle": "Ringkas konteks otomatis (auto-compact)",
  "settings.tools.autoCompactDescription":
    "Saat keterisian context window melewati ambang, turn lama diringkas jadi ringkasan terstruktur. Terpicu sekali per ambang dan riwayat asli tetap tersimpan.",
  "settings.tools.autoCompactPercent": "% context window",
};
