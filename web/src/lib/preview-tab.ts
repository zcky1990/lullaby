/**
 * Helper murni **tab preview** (PREVIEW-09).
 *
 * Tab preview adalah tab `kind: "preview"` tersendiri (bukan sekadar flag di
 * tab file), jadi ia punya strip, id, dan pane sendiri. Karena tab adalah unit
 * yang dipindah antar pane oleh split view (`Cmd/Ctrl+\`), "kode kiri, browser
 * kanan" cukup dengan menaruh tab preview di pane kanan — tidak perlu mode
 * khusus di editor.
 *
 * Modul ini bebas React (hanya tipe) supaya kunci tab bisa diuji dengan vitest.
 */
import { previewKindForPath } from "@/lib/preview-url";
import type { EditorTab } from "@/lib/tab-types";

/**
 * Kunci tab preview: `preview:${projectId}:${path}`.
 *
 * Path ikut ke dalam kunci supaya satu file = satu tab preview (membuka ulang
 * file yang sama memfokuskan tab yang sudah ada, bukan menumpuk tab baru).
 */
export function previewTabKey(projectId: string, path: string): string {
  return ["preview", projectId, path].join(":");
}

/** Baca kembali kunci tab preview (dipakai saat restore session / debug). */
export function parsePreviewTabKey(
  key: string,
): { projectId: string; path: string } | null {
  const first = key.indexOf(":");
  const second = key.indexOf(":", first + 1);
  if (first < 0 || second < 0) return null;
  if (key.slice(0, first) !== "preview") return null;
  const projectId = key.slice(first + 1, second);
  const path = key.slice(second + 1);
  if (!projectId || !path) return null;
  return { projectId, path };
}

/** `src/pages/index.html` → `index.html`. */
export function previewBasename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const name = normalized.split("/").filter(Boolean).pop() ?? normalized;
  return name || path;
}

/** Judul tab preview; sama untuk semua jenis (HTML/gambar/SVG/PDF). */
export function previewTabTitle(path: string): string {
  return `Preview: ${previewBasename(path)}`;
}

/**
 * Tab preview siap pakai untuk `path`, atau `null` bila file tidak bisa
 * dipreview (`previewKindForPath` → `null`).
 */
export function previewTabFor(projectId: string, path: string): EditorTab | null {
  const trimmed = path.trim();
  if (!projectId || !trimmed) return null;
  if (previewKindForPath(trimmed) === null) return null;
  return {
    id: previewTabKey(projectId, trimmed),
    kind: "preview",
    title: previewTabTitle(trimmed),
    ref: trimmed,
    // Field inilah yang dibaca renderer (`previewSourcePath`), jadi tab preview
    // tetap tahu file mana yang ditampilkan walau `ref` dipakai untuk hal lain.
    previewPath: trimmed,
  };
}

/**
 * Path yang dipratinjau sebuah tab: `previewPath` bila ada (tab preview),
 * kalau tidak jatuh ke `ref`/`title`.
 *
 * Tab `file` boleh membawa `previewPath` sendiri supaya satu tab tetap tahu
 * pasangan browser-nya saat ditampilkan di pane kanan (split kode ⇄ browser).
 */
export function previewSourcePath(tab: EditorTab): string {
  return tab.previewPath ?? tab.ref ?? tab.title;
}
