import type { MessageDict } from "../../types";

/** NEXT-6: panel worktree agent (Build paralel di git worktree terisolasi). */
export const worktree: MessageDict = {
  "worktree.title": "Worktree terisolasi",
  "worktree.description":
    "Run Build dengan opsi \"Run in isolated worktree\" bekerja di branch + worktree sementara di app data dir. Merge hasilnya ke branch lokal, buka PR, atau buang worktree-nya.",
  "worktree.loading": "Memuat worktree…",
  "worktree.empty": "Belum ada worktree aktif.",
  "worktree.reload": "Muat ulang",
  "worktree.reloadTitle": "Baca ulang daftar worktree",
  "worktree.diff": "Diff",
  "worktree.hideDiff": "Tutup diff",
  "worktree.merge": "Merge",
  "worktree.cherryPick": "Cherry-pick",
  "worktree.discard": "Buang",
  "worktree.discardConfirm": "Buang worktree {branch}? Commit yang belum di-merge tetap ada di branch.",
  "worktree.meta": "{commits} commit",
  "worktree.files": "{count} file berubah",
  "worktree.dirty": "belum di-commit",
  "worktree.active": "run aktif",
  "worktree.activeHint": "Hentikan run yang memakai worktree ini sebelum membuangnya.",
  "worktree.merged": "Selesai: {output}",
  "worktree.discarded": "Worktree dibuang ({branch}).",
  "worktree.error": "Gagal memproses worktree",
};
