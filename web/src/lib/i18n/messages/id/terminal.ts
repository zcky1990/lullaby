import type { MessageDict } from "../../types";

/** Panel + sesi terminal. */
export const terminal: MessageDict = {
  // TerminalPanel
  "terminal.panel.title": "Terminal",
  "terminal.panel.appTitle": "Terminal aplikasi (tanpa project)",
  "terminal.panel.resize": "Resize terminal",
  "terminal.panel.closeTab": "Tutup {title}",
  "terminal.panel.sessionTitle": "{title} · sesi {id}",
  "terminal.panel.shellLabel": "Shell untuk terminal baru",
  "terminal.panel.newSession": "Terminal baru",
  "terminal.panel.newSessionTitle": "Terminal baru ({shell})",
  "terminal.panel.newWithShell": "Baru {shell}",
  "terminal.panel.clear": "Clear",
  "terminal.panel.clearSession": "Clear terminal",
  "terminal.panel.killSession": "Kill terminal",
  "terminal.panel.hide": "Sembunyikan panel",
  "terminal.panel.hideSession": "Sembunyikan terminal",
  "terminal.panel.noProject": "Belum ada project",
  "terminal.panel.noProjectHint":
    "Pilih project di Workspace, atau aktifkan terminal aplikasi di Global Settings → Terminal.",
  "terminal.panel.empty": "Tidak ada terminal",
  "terminal.panel.emptyHint": "Klik + untuk membuat session baru.",
  "terminal.panel.connecting": "Connecting…",
  "terminal.panel.reconnecting": "Menyambung ulang…",
  "terminal.panel.error": "Terminal error",

  // Label status sesi terminal
  "terminal.status.ready": "Ready",
  "terminal.status.connecting": "Connecting",
  "terminal.status.reconnecting": "Menyambung ulang",
  "terminal.status.error": "Error",
  "terminal.status.closed": "Exited",

  // TerminalSession
  "terminal.session.findPlaceholder": "Find",
  "terminal.session.previous": "Previous",
  "terminal.session.previousMatch": "Previous match",
  "terminal.session.next": "Next",
  "terminal.session.nextMatch": "Next match",
  "terminal.session.close": "Close",
  "terminal.session.closeFind": "Close find",

  // Global Settings → Terminal (terminal milik aplikasi)
  "settings.terminal.appTerminal": "Terminal aplikasi",
  "settings.terminal.appTerminalDescription":
    "Sesi shell milik aplikasi (tanpa project), dijalankan di direktori home. Default mati.",

  // Aktivitas isolate terminal per chat session (LOCAL-67BE3F)
  "terminal.isolate.open": "Aktivitas isolate terminal AI",
  "terminal.isolate.title": "Isolate terminal AI",
  "terminal.isolate.readOnly": "Hanya-baca",
  "terminal.isolate.subtitle":
    "Isolate milik sesi chat ini — terpisah dari terminal Anda sendiri.",
  "terminal.isolate.close": "Tutup aktivitas isolate",
  "terminal.isolate.footer":
    "Semua perintah di sini diminta AI di isolate sesi ini. Panel ini hanya-baca: tidak bisa mengetik ke isolate.",
  "terminal.isolate.loading": "Memuat aktivitas isolate…",
  "terminal.isolate.loadFailed": "Gagal memuat aktivitas isolate: {error}",
  "terminal.isolate.isolateMeta": "Isolate {id} · {shell} · {workspace}",
  "terminal.isolate.commandCount": "{count} perintah",
  "terminal.isolate.activeCommands": "{count} berjalan",
  "terminal.isolate.terminated": "Dihentikan: {reason}",
  "terminal.isolate.actorAi": "AI",
  "terminal.isolate.output": "Output",
  "terminal.isolate.noOutput": "(tidak ada output)",
  "terminal.isolate.runningNoOutput": "Menunggu output…",
  "terminal.isolate.truncated": "Output dipotong mengikuti retensi isolate.",
  "terminal.isolate.exitCode": "exit {code}",
  "terminal.isolate.emptyNoSessionTitle": "Belum ada sesi chat",
  "terminal.isolate.emptyNoSessionHint":
    "Kirim pesan dulu. Isolate terminal dibuat per sesi chat saat AI butuh menjalankan perintah.",
  "terminal.isolate.emptyNoIsolateTitle": "Belum ada isolate",
  "terminal.isolate.emptyNoIsolateHint":
    "Isolate terminal sesi ini baru dibuat saat AI pertama kali menjalankan perintah.",
  "terminal.isolate.emptyNoCommandsTitle": "Belum ada perintah",
  "terminal.isolate.emptyNoCommandsHint":
    "Isolate sudah siap, tetapi AI belum menjalankan perintah apa pun di sesi ini.",
  "terminal.isolate.status.ready": "Siap",
  "terminal.isolate.status.terminated": "Dihentikan",
  "terminal.isolate.commandStatus.running": "Berjalan",
  "terminal.isolate.commandStatus.done": "Selesai",
  "terminal.isolate.commandStatus.failed": "Gagal",
  "terminal.isolate.commandStatus.timeout": "Timeout",
  "terminal.isolate.commandStatus.canceled": "Dibatalkan",
  "terminal.isolate.commandStatus.error": "Error",
  "terminal.isolate.commandStatus.rejected": "Ditolak",
};
