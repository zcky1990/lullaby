import type { MessageDict } from "../../types";

/** Project Settings → Project rules & memory (NEXT-2 / LOCAL-78B1CF). */
export const projectContext: MessageDict = {
  "projectContext.nav": "Aturan & memori",
  "projectContext.loading": "Memuat konteks project…",
  "projectContext.reload": "Muat ulang",

  "projectContext.rulesTitle": "Project rules (auto-load)",
  "projectContext.rulesDescription":
    "File konvensi repo dibaca otomatis dari workspace dan disuntikkan ke system prompt di awal setiap sesi chat baru, jadi aturan repo tidak perlu diingatkan lagi.",
  "projectContext.rulesToggle": "Project rules",
  "projectContext.rulesToggleHint":
    "Matikan untuk berhenti menyuntikkan aturan repo. Total prompt dibatasi {limit} karakter supaya file raksasa tidak membuat request gagal.",
  "projectContext.rulesNeedWorkspace":
    "Workspace belum diatur, jadi aturan repo belum bisa dibaca.",
  "projectContext.rulesDetected": "{count} file aturan terdeteksi",
  "projectContext.rulesChars": "{chars} kar.",
  "projectContext.rulesTruncated": "dipotong",
  "projectContext.rulesSkipped": "{count} file tidak disuntikkan karena batas ukuran.",
  "projectContext.rulesNone": "Tidak ada file aturan yang ditemukan di workspace. Didukung:",

  "projectContext.memoryTitle": "Project memory",
  "projectContext.memoryDescription":
    "Fakta dan preferensi berulang untuk project ini (arsitektur, perintah test, aturan gaya). Tersimpan di SQLite sehingga bertahan antar sesi dan antar restart; maksimal {items} memori paling relevan yang disuntikkan ke prompt.",
  "projectContext.memoryToggle": "Project memory",
  "projectContext.memoryToggleHint":
    "Matikan untuk berhenti menyuntikkan memori ke system prompt (total maks {chars} karakter).",
  "projectContext.memoryAddLabel": "Tambah memori",
  "projectContext.memoryPlaceholder": "mis. Jalankan test dengan deno task verify",
  "projectContext.memoryAdd": "Tambah",
  "projectContext.memoryCount": "{count} memori tersimpan",
  "projectContext.memoryHint": "maks {chars} karakter per memori",
  "projectContext.memoryEmpty": "Belum ada memori untuk project ini.",
  "projectContext.memoryDelete": "Hapus memori",
};
