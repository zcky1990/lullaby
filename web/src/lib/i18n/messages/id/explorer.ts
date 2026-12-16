import type { MessageDict } from "../../types";

/** Explorer, workspace, quick open, find, dan markdown viewer. */
export const explorer: MessageDict = {
  // FileTreePanel
  "explorer.tree.title": "Explorer",
  "explorer.tree.truncated": "Sebagian entri dipotong (maks 1000).",
  "explorer.tree.nameRequired": "Nama wajib diisi.",
  "explorer.tree.folderLabel": "folder {name}",
  "explorer.tree.deleteConfirm": "Hapus {label}?",
  "explorer.tree.newFileName": "Nama file baru",
  "explorer.tree.newFolderName": "Nama folder baru",
  "explorer.tree.titleUnsaved": "belum disimpan",
  "explorer.tree.titleNewChildren": "berisi file baru",
  "explorer.tree.titleNewFile": "file baru",
  "explorer.tree.titleModifiedChildren": "berisi perubahan",
  "explorer.tree.titleModified": "diubah",
  "explorer.tree.unsavedMark": "(belum disimpan)",
  "explorer.tree.newFile": "File baru",
  "explorer.tree.newFolder": "Folder baru",
  "explorer.tree.rename": "Ganti nama",
  "explorer.tree.renameName": "Ganti nama",
  "explorer.tree.cut": "Cut",
  "explorer.tree.copy": "Copy",
  "explorer.tree.paste": "Paste",
  "explorer.tree.pasteWithName": "Paste ({name})",
  "explorer.tree.pasteIntoRoot": "Paste di root",
  "explorer.tree.delete": "Delete",
  "explorer.tree.createFile": "Buat file baru",
  "explorer.tree.createFolder": "Buat folder baru",
  "explorer.tree.refresh": "Refresh files",
  "explorer.tree.workspaceNotSet": "Workspace belum diset.",
  "explorer.tree.loading": "Memuat file…",
  "explorer.tree.empty":
    "Folder kosong. Klik kanan untuk menambah file/folder.",
  "explorer.tree.clipboardInfo": "Clipboard: {mode} {name}",
  "explorer.tree.clipboardInfoMany": "Clipboard: {mode} {count} entri",
  "explorer.tree.deleteConfirmMany": "Hapus {count} entri?",
  "explorer.tree.pasteCount": "Paste {count} entri",
  "explorer.tree.copyPath": "Copy path relatif",
  "explorer.tree.collapseAll": "Tutup semua folder",
  "explorer.tree.revealActive": "Tampilkan file aktif",

  // WorkspacePanel
  "explorer.workspace.title": "Workspace",
  "explorer.workspace.hintPrefix":
    "Klik dua kali nama project (atau ikon pensil) untuk ",
  "explorer.workspace.hintAction": "ganti nama",
  "explorer.workspace.hintSuffix":
    ". Nama hanya label — folder workspace & data lokal tidak berubah.",
  "explorer.workspace.namePlaceholder": "Nama project…",
  "explorer.workspace.pathPlaceholder": "Folder workspace…",
  "explorer.workspace.pathPlaceholderManual": "/path/ke/workspace",
  "explorer.workspace.pickFolder": "Pilih folder",
  "explorer.workspace.pickFolderUnsupported":
    "Folder picker hanya di app desktop",
  "explorer.workspace.pickWorkspaceAria": "Pilih folder workspace",
  "explorer.workspace.createProject": "Buat project",
  "explorer.workspace.empty": "Belum ada project.",
  "explorer.workspace.renameInputAria": "Nama project {name}",
  "explorer.workspace.saveNameAria": "Simpan nama project",
  "explorer.workspace.cancelRenameAria": "Batal ganti nama",
  "explorer.workspace.itemTitle":
    "Klik untuk pilih, klik dua kali untuk ganti nama",
  "explorer.workspace.activeBadge": "Aktif",
  "explorer.workspace.noWorkspace": "Belum ada workspace",
  "explorer.workspace.renameAria": "Ganti nama project {name}",
  "explorer.workspace.renameTitle": "Ganti nama project",
  "explorer.workspace.deleteAria": "Hapus project {name}",
  "explorer.workspace.deleteTitle": "Hapus project",
  "explorer.workspace.deleteConfirm":
    'Hapus project "{name}"?\n\nData lokal (chat, tiket, sync meta) ikut terhapus. Folder workspace di disk tidak dihapus.',

  // QuickOpen
  "explorer.quickOpen.title": "Quick Open",
  "explorer.quickOpen.placeholder": "Cari file berdasarkan nama…",
  "explorer.quickOpen.searchAria": "Cari file",
  "explorer.quickOpen.loading": "Memuat file…",
  "explorer.quickOpen.empty": "Tidak ada file di workspace.",
  "explorer.quickOpen.noMatch": "Tidak ada file yang cocok.",
  "explorer.quickOpen.results": "{count} file",
  "explorer.quickOpen.resultsQuery": "{count} file cocok untuk “{query}”",
  "explorer.quickOpen.truncatedSuffix": " · indeks dipotong",
  "explorer.quickOpen.hint": "↑↓ pilih · enter buka",

  // FindTab
  "explorer.find.title": "Find",
  "explorer.find.placeholder": "Cari di file workspace…",
  "explorer.find.searchAria": "Cari di file",
  "explorer.find.matchCase": "Match case",
  "explorer.find.regex": "Regex",
  "explorer.find.searching": "Mencari…",
  "explorer.find.results":
    "{count} hasil di {files} file · {scanned} file dipindai",
  "explorer.find.idleHint": "Ketik untuk mencari isi file",
  "explorer.find.truncatedSuffix": " · hasil dipotong",
  "explorer.find.noProject": "Pilih project dengan workspace dulu.",
  "explorer.find.emptyPrompt":
    "Cari teks di seluruh file workspace. Klik hasil untuk membuka file pada baris tersebut.",
  "explorer.find.noResults": "Tidak ada hasil.",

  // FindTab — replace (VSX-6)
  "explorer.find.replacePlaceholder": "Ganti dengan…",
  "explorer.find.replaceAria": "Teks pengganti",
  "explorer.find.replaceAll": "Ganti semua",
  "explorer.find.replaceFile": "Ganti di file ini",
  "explorer.find.replaceFileAria": "Ganti di {path}",
  "explorer.find.replaceFileConfirm":
    "Ganti di {path} (minimal {count} kecocokan)? Tidak bisa dibatalkan.",
  "explorer.find.replaceAllConfirm":
    "Ganti semua kemunculan di {files} file (minimal {count} kecocokan)? Tidak bisa dibatalkan.",
  "explorer.find.replacing": "Mengganti…",
  "explorer.find.replaceDone": "{count} kemunculan diganti di {files} file.",
  "explorer.find.replaceDoneFile": "{count} kemunculan diganti di {path}.",
  "explorer.find.replaceSkipped":
    "{count} file dilewati: ada perubahan belum disimpan di editor.",
  "explorer.find.replaceDirtyHint": "Simpan file ini dulu sebelum mengganti.",
  "explorer.find.replaceFailed": "Gagal mengganti.",

  // SearchableMarkdown
  "explorer.searchableMarkdown.placeholder": "Cari di markdown…",
  "explorer.searchableMarkdown.previousMatch": "Previous match",
  "explorer.searchableMarkdown.previous": "Previous",
  "explorer.searchableMarkdown.nextMatch": "Next match",
  "explorer.searchableMarkdown.next": "Next",
  "explorer.searchableMarkdown.closeAria": "Close find",
  "explorer.searchableMarkdown.close": "Close",
};
