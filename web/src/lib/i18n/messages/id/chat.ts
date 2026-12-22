import type { MessageDict } from "../../types";

/** Chat sidebar, composer, sesi, dan step agent. */
export const chat: MessageDict = {
  "chat.activity.title": "Activity",
  "chat.activity.empty": "Belum ada aktivitas.",
  "chat.skillMenu.label": "Pilih skill",
  "chat.skillMenu.empty": "Tidak ada skill yang cocok.",
  // @ Context Mention (NEXT-3)
  "chat.mentionMenu.label": "Pilih konteks",
  "chat.mentionMenu.empty": "Tidak ada konteks yang cocok.",
  "chat.mentionMenu.loading": "Memuat konteks…",
  "chat.mention.kind.file": "File dari workspace",
  "chat.mention.kind.doc": "Dokumen lokal / remote",
  "chat.mention.kind.ticket": "Tiket lokal / remote",
  "chat.mention.kind.git": "Diff / branch aktif",
  "chat.mention.kind.problems": "Diagnostics editor",
  "chat.mention.kind.api": "Request Menu API",
  "chat.addToChat.title": "Tambah ke chat",
  "chat.addToChat.description":
    "Seleksi akan dilampirkan ke chat aktif. Tulis prompt lalu Enter.",
  "chat.addToChat.source": " Sumber: {source}.",
  "chat.addToChat.emptySelection": "(seleksi kosong)",
  "chat.addToChat.placeholder": "Prompt untuk chat… (Enter kirim ke composer)",
  "chat.addToChat.cancel": "Batal",
  "chat.addToChat.submit": "Tambah ke chat",
  "chat.addToChat.selection": "Seleksi",
  "chat.changes.title": "Perubahan file",
  "chat.changes.show": "Tampilkan daftar file",
  "chat.changes.hide": "Sembunyikan daftar file",
  "chat.changes.created": "{count} baru",
  "chat.changes.updated": "{count} diubah",
  "chat.changes.action.create": "baru",
  "chat.changes.action.update": "diubah",
  "chat.changes.openTitle": "Buka {path} di tab ({action})",
  "chat.changes.pathWithAction": "{path} ({action})",
  "chat.changes.openAria": "Buka {path} di tab",

  // Salin jawaban / blok kode
  "chat.message.copy": "Salin jawaban",
  "chat.message.copied": "Tersalin",
  "chat.message.copyFailed": "Gagal menyalin",
  "chat.message.copyCode": "Salin kode",
  "chat.message.codeCopied": "Kode tersalin",

  // Hasil mode Plan: lihat / build / simpan
  "chat.plan.view": "Lihat plan",
  "chat.plan.viewHint": "Buka plan penuh di dialog",
  "chat.plan.dialogHint":
    "Hasil mode Plan — bisa disalin, di-build, atau disimpan ke {dir}.",
  "chat.plan.build": "Build",
  "chat.plan.buildHint": "Lanjut di mode Build dengan plan ini sebagai konteks",
  "chat.plan.save": "Simpan ke {dir}",
  "chat.plan.saving": "Menyimpan…",
  "chat.plan.saved": "Tersimpan",
  "chat.plan.saveFailed": "Gagal menyimpan",
  "chat.plan.savedTo": "Tersimpan di {path}",

  // Tab sidebar kanan: Chat / Sesi
  "chat.sidebar.tabsAria": "Chat dan sesi",
  "chat.sidebar.tab.chat": "Chat",
  "chat.sidebar.tab.session": "Sesi",

  // Sesi chat (tab Sesi di sidebar kanan)
  "chat.sessions.new": "Chat baru",
  "chat.sessions.newPlaceholder": "Chat baru",
  "chat.sessions.selectAria": "Sesi chat",
  "chat.sessions.deleteAria": "Hapus sesi chat",
  "chat.sessions.deleteOneAria": "Hapus {title}",
  "chat.sessions.deleteConfirm": "Hapus sesi chat?",
  "chat.sessions.deleteOneConfirm":
    "Hapus sesi chat ini? Tidak bisa dibatalkan.",
  "chat.sessions.manage": "Kelola sesi chat",
  "chat.sessions.manageTitle": "Kelola sesi chat",
  "chat.sessions.view.chat": "Chat",
  "chat.sessions.view.agent": "Agent",
  "chat.sessions.manageHint":
    "Pilih sesi yang ingin dihapus. Tindakan ini tidak bisa dibatalkan.",
  "chat.sessions.count": "{count} sesi",
  "chat.sessions.searchPlaceholder": "Cari sesi…",
  "chat.sessions.searchAria": "Cari sesi chat",
  "chat.sessions.searchEmpty": "Tidak ada sesi yang cocok.",
  "chat.sessions.selectOne": "Pilih {title}",
  "chat.sessions.selectAll": "Pilih semua",
  "chat.sessions.clearSelection": "Kosongkan pilihan",
  "chat.sessions.selectedCount": "{count} dipilih",
  "chat.sessions.deleteSelected": "Hapus {count} sesi",
  "chat.sessions.deleteManyConfirm":
    "Hapus {count} sesi chat? Tidak bisa dibatalkan.",
  "chat.sessions.deleting": "Menghapus…",
  "chat.sessions.manageEmpty": "Belum ada sesi chat.",
  "chat.sessions.needProject": "Pilih project dulu untuk melihat sesi chat.",
  "chat.sessions.groupsAria": "Sesi chat menurut waktu",
  "chat.sessions.group.today": "Hari ini",
  "chat.sessions.group.yesterday": "Kemarin",
  "chat.sessions.group.earlier": "Lebih lama",
  "chat.sessions.manageFailed": "Gagal menghapus: {error}",
  "chat.sessions.currentBadge": "Terbuka",

  // Panel kosong & resize
  "chat.empty.intro":
    "Mulai chat dengan LLM. Lampirkan gambar/file teks, atau seret file, dokumen, dan tiket dari panel kiri ke sini sebagai konteks. Aplikasi dapat membaca/menulis file di workspace — setiap edit langsung diterapkan lalu bisa di-review atau di-revert setelah chat selesai.",
  "chat.resize.aria": "Resize chat",
  "chat.resize.title": "Drag to resize",

  // Drag & drop
  "chat.drag.drop": "Lepaskan file, dokumen, atau tiket di sini",

  // Varian model
  "chat.variant.low": "Low",
  "chat.variant.medium": "Medium",
  "chat.variant.high": "High",

  // Step agent
  "chat.steps.allowOnce": "Izinkan sekali",
  "chat.steps.alwaysAllow": "Selalu izinkan",
  "chat.steps.deny": "Tidak",
  "chat.steps.working": "Bekerja…",

  // Proses berpikir (blok collapsible di atas langkah tool)
  "chat.thinking.title": "Proses berpikir",
  "chat.thinking.running": "Sedang berpikir…",
  "chat.thinking.error": "Proses berpikir gagal",
  "chat.thinking.steps": "{count} langkah",
  "chat.thinking.expand": "Tampilkan proses berpikir",
  "chat.thinking.collapse": "Sembunyikan proses berpikir",

  // Review perubahan dari chat
  "chat.review.pendingTitle": "Perubahan menunggu review",
  "chat.review.pendingHint":
    "Diff dan tombol accept/reject tersedia di tab editor.",
  "chat.review.open": "Buka review",
  "chat.review.appliedTitle": "Perubahan sudah diterapkan",
  "chat.review.closeAria": "Tutup review perubahan",
  "chat.review.appliedHint": "{summary} · chat tetap bisa dilanjutkan",
  "chat.review.revert": "Review & revert",

  // Run background (BG-1): reattach setelah webview reload / window ditutup
  "chat.backgroundRun.title":
    "Run masih berjalan di background · {count} langkah",
  "chat.backgroundRun.hint":
    "Langkah baru terus masuk otomatis. Menutup jendela membuat run lanjut di background; hentikan di sini kalau sudah tidak perlu.",
  "chat.backgroundRun.cancel": "Hentikan run",
  "chat.backgroundRun.quitAnyway": "Keluar sekarang",

  // Resume run background (BG-6): run berhenti di tengah jalan (crash / app ditutup)
  "chat.backgroundRun.resumableTitle":
    "Run terhenti di tengah jalan · {count} langkah tersimpan",
  "chat.backgroundRun.resumableHint":
    "Run belum selesai (aplikasi ditutup atau crash). Lanjutkan dari langkah terakhir yang tersimpan.",
  "chat.backgroundRun.resume": "Lanjutkan run",
  "chat.backgroundRun.resuming": "Melanjutkan…",

  // Konteks & lampiran
  "chat.context.loading": "Membaca dokumen/tiket…",
  "chat.attachment.remove": "Hapus {name}",
  "chat.attachment.readFailed": "Gagal membaca file.",
  "chat.attachment.unsupportedType": "Tipe file tidak didukung: {name}",
  "chat.attachment.unsupportedImage":
    "Tipe gambar tidak didukung (pakai PNG/JPEG/GIF/WebP): {name}",
  "chat.attachment.imageTooLarge": "Gambar terlalu besar (maks 3 MB): {name}",
  "chat.attachment.textTooLarge":
    "File teks terlalu besar (maks 200 KB): {name}",

  // Composer
  "chat.composer.role": "Role",
  "chat.composer.roleAria": "Role chat",
  "chat.composer.roleNone": "Tanpa role",
  "chat.composer.removeSkillAria": "Hapus skill",
  "chat.composer.placeholder": "Tulis pesan… /skill-name · Enter kirim",
  "chat.composer.placeholderPending": "Selesaikan persetujuan dulu…",
  "chat.composer.attachAria": "Lampirkan file",
  "chat.composer.attachTitle":
    "Lampirkan gambar/file — atau seret file dari Explorer",
  "chat.composer.modeAria": "Mode chat",
  "chat.composer.providerAria": "Pilih provider / model",
  "chat.composer.providerPlaceholder": "Provider",
  "chat.composer.providerLocked": "Provider ditentukan oleh role",
  "chat.composer.variantAria": "Variant model",
  "chat.composer.variantPlaceholder": "Variant",
  "chat.composer.followSkill": "Ikuti skill /{skill}.",
  "chat.composer.seeAttachment": "Lihat lampiran.",

  // Error
  "chat.error.pickProjectFirst": "Pilih project dulu.",
  "chat.error.maxAttachments": "Maksimal {count} lampiran per pesan.",
  "chat.error.noProvider":
    "Belum ada provider LLM (Global Settings → LLM Providers).",
  "chat.error.generic": "Terjadi kesalahan.",

  // /autoskill
  "chat.autoskill.running":
    "Menjalankan `npx autoskills` di workspace… (bisa beberapa menit)",
  "chat.autoskill.dryRunDone": "Dry-run selesai.",
  "chat.autoskill.done": "Autoskills selesai.",
  "chat.autoskill.skills": "Skill workspace ({count}): {list}",
  "chat.autoskill.none":
    "Tidak ada skill workspace baru terdeteksi (cek output CLI).",
  "chat.autoskill.failed": "Gagal: {error}",
  "chat.context.label": "Context window",
  "chat.context.compact": "Ringkas sesi",
  "chat.context.compacting": "Meringkas…",
  "chat.context.compacted": "{count} turn diringkas jadi ringkasan.",
  "chat.context.nothing": "Belum ada turn lama yang bisa diringkas.",
  "chat.context.failed": "Gagal meringkas sesi.",
  "chat.context.unknownPrice": "harga tidak diketahui",
  "chat.context.title": "Pemakaian token & context window",
};
