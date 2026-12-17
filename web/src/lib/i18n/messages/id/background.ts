import type { MessageDict } from "../../types";

/** Global Settings → Tools: mode "tutup aplikasi saat run chat masih berjalan" (BG-2/BG-4). */
export const background: MessageDict = {
  "settings.tools.backgroundTitle": "Saat aplikasi ditutup",
  "settings.tools.backgroundDescription":
    "Hanya berlaku saat masih ada run chat yang bekerja: tanpa run aktif, menutup window selalu mengakhiri proses.",
  "settings.tools.backgroundModeAria": "Mode saat aplikasi ditutup",
  "settings.tools.backgroundMode.off": "Keluar dari aplikasi",
  "settings.tools.backgroundMode.park": "Minimize window",
  "settings.tools.backgroundMode.background": "Sembunyikan ke tray (background)",
  "settings.tools.backgroundModeHint.off":
    "Menutup window mengakhiri proses dan mematikan chat yang sedang berjalan.",
  "settings.tools.backgroundModeHint.park":
    "Default: window di-minimize (di-hide bila minimize tidak ada) dan run lanjut; tampilkan window lagi untuk menempel ulang.",
  "settings.tools.backgroundModeHint.background":
    "Window disembunyikan ke tray (Show window / Running sessions / Cancel all runs / Quit). Selama window tersembunyi, write file selalu di-review di akhir dan hasil run dikirim ke channel di Global Settings → Notifications. Tanpa tray, otomatis jatuh ke minimize.",

  /** BG-9: popover panel sesi di bawah ikon tray (`/panel/sessions`). */
  "panel.sessions.title": "Sesi berjalan",
  "panel.sessions.count": "{count} aktif",
  "panel.sessions.loading": "Memuat sesi…",
  "panel.sessions.empty": "Tidak ada run aktif",
  "panel.sessions.failed": "Gagal membaca sesi yang berjalan.",
  "panel.sessions.unauthorized":
    "Panel ini tidak punya token sesi. Buka window aplikasi untuk mengendalikan run.",
  "panel.sessions.cancel": "Batalkan",
  "panel.sessions.cancelAll": "Batalkan semua",
  "panel.sessions.quit": "Keluar",
  "panel.sessions.close": "Tutup",

  /** BG-10: daftar workflow + dialog params di panel tray. */
  "panel.workflows.title": "Workflow",
  "panel.workflows.count": "{count} tersedia",
  "panel.workflows.loading": "Memuat workflow…",
  "panel.workflows.empty": "Belum ada workflow",
  "panel.workflows.failed": "Gagal membaca workflow.",
  "panel.workflows.unauthorized":
    "Panel ini tidak punya token sesi. Buka window aplikasi untuk menjalankan workflow.",
  "panel.workflows.run": "Jalankan",
  "panel.workflows.runNamed": "Jalankan {name}",
  "panel.workflows.reload": "Muat ulang",
  "panel.workflows.needsParams": "butuh params",
  "panel.workflows.started": "{name}: workflow dijalankan.",
  "panel.workflows.startFailed": "{name}: gagal menjalankan workflow.",

  /** BG-11: dialog params workflow dari menu tray native (`/panel/workflow-params`). */
  "panel.workflowParams.title": "Parameter workflow",
  "panel.workflowParams.missing": "Workflow tidak ditemukan di project ini.",
};
