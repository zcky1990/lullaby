import { normalizeDirtyPath } from "@/lib/dirty-paths";
import { languageForPath } from "@/lib/languages";
import {
  loadEditorSaveSettings,
  readEditorSaveSettings,
} from "@/lib/editor-save-settings";
import { notifySaveNotice } from "@/lib/save-notice";
import { readStoredLocale } from "@/lib/i18n/config";
import { messages } from "@/lib/i18n/messages";
import { getTranslator } from "@/lib/i18n/translate";

/**
 * VSX-4 (LOCAL-ED2D61) — format on save.
 *
 * Alur simpan (`App.tsx` → `saveFile`) memanggil `formatContentForSave()`
 * **sebelum** `PUT /files/content`:
 *
 * - setelan `editor_format_on_save` off → konten dikirim apa adanya (perilaku lama);
 * - on → aksi Monaco `editor.action.formatDocument` dijalankan pada editor hidup
 *   milik file itu (registry di bawah, diisi `MonacoViewer`), lalu isi model
 *   terbaru yang disimpan;
 * - bahasa tanpa formatter (`markdown`, `plaintext`, `makefile`) → dilewati;
 * - aksi tidak tersedia / gagal → konten asli tetap disimpan + notifikasi ringan
 *   (simpan tidak pernah diblokir).
 *
 * Semua keputusan ada di `runFormatOnSave()` yang murni (tanpa Monaco) supaya
 * bisa diuji; `formatContentForSave()` hanya merangkai registry + setelan.
 */

/** Id aksi Monaco untuk "Format Document" (`Shift+Alt+F`). */
export const FORMAT_DOCUMENT_ACTION = "editor.action.formatDocument";

/** Bentuk minimal aksi editor yang dipakai di sini (biar bisa di-fake di test). */
export interface FormatActionLike {
  run: () => void | Promise<void>;
}

/** Bentuk minimal editor Monaco yang dipakai di sini. */
export interface FormatEditorLike {
  getAction: (id: string) => FormatActionLike | null;
  getModel: () => { getValue: () => string } | null;
}

export interface FormatTarget {
  editor: FormatEditorLike;
  /** Id bahasa model (mis. `typescript`, `css`). */
  language: string;
  /** Language server untuk bahasa ini sudah tersambung (bisa menyediakan formatter). */
  lspActive: boolean;
}

/** Bahasa yang formatter-nya ikut bundled Monaco (CSS/HTML/JSON/TS). */
const BUILTIN_FORMATTER_LANGUAGES = new Set([
  "css",
  "scss",
  "less",
  "html",
  "json",
  "typescript",
  "javascript",
]);

/**
 * Bahasa yang selalu dilewati: tidak ada formatter bawaan, dan formatter LSP
 * untuk Markdown jarang ada. Tiket VSX-4 meminta `[*.md]` dihormati (skip,
 * tanpa error).
 */
export const SKIPPED_FORMAT_LANGUAGES: ReadonlySet<string> = new Set([
  "markdown",
  "plaintext",
  "makefile",
]);

export function hasFormatter(language: string, lspActive: boolean): boolean {
  const id = String(language ?? "").toLowerCase();
  if (!id) return false;
  if (SKIPPED_FORMAT_LANGUAGES.has(id)) return false;
  if (BUILTIN_FORMATTER_LANGUAGES.has(id)) return true;
  return lspActive;
}

// ---------------------------------------------------------------------------
// Registry editor hidup per path (diisi `MonacoViewer`).
// ---------------------------------------------------------------------------

type FormatTargetResolver = () => FormatTarget | null;

const targets = new Map<string, FormatTargetResolver>();

export function registerFormatTarget(
  path: string,
  resolve: FormatTargetResolver,
): () => void {
  const key = normalizeDirtyPath(path);
  if (!key) return () => {};
  targets.set(key, resolve);
  return () => {
    // Jangan hapus pendaftaran milik editor yang lebih baru untuk path sama.
    if (targets.get(key) === resolve) targets.delete(key);
  };
}

function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  const aAbsolute = a.startsWith("/") || /^[A-Za-z]:\//.test(a);
  const bAbsolute = b.startsWith("/") || /^[A-Za-z]:\//.test(b);
  if (aAbsolute === bAbsolute) return false;
  const longer = aAbsolute ? a : b;
  const shorter = aAbsolute ? b : a;
  return longer.endsWith(`/${shorter}`);
}

/** Cari editor hidup untuk `path` (cocok persis, lalu cocok suffix absolut/relatif). */
export function findFormatTarget(path: string): FormatTarget | null {
  const key = normalizeDirtyPath(path);
  if (!key) return null;
  const exact = targets.get(key);
  if (exact) return exact();
  for (const [registered, resolve] of targets) {
    if (samePath(key, registered)) return resolve();
  }
  return null;
}

/** Dipakai test dan saat project diganti. */
export function resetFormatTargets(): void {
  targets.clear();
}

// ---------------------------------------------------------------------------
// Keputusan format on save.
// ---------------------------------------------------------------------------

export type FormatOnSaveReason =
  | "disabled"
  | "no-target"
  | "unsupported-language"
  | "no-action"
  | "action-error";

export interface FormatOnSaveOutcome {
  /** Isi yang harus disimpan (terformat bila berhasil, apa adanya bila tidak). */
  content: string;
  status: "formatted" | "unchanged" | "skipped" | "failed";
  reason?: FormatOnSaveReason;
}

export interface FormatOnSaveDeps {
  /** Setelan `editor_format_on_save`. */
  enabled: () => boolean;
  target: (path: string) => FormatTarget | null;
  /** Dipanggil saat format gagal; simpan tetap jalan. */
  onFailure?: (reason: FormatOnSaveReason, error: unknown) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Jalankan format (bila diizinkan) dan kembalikan isi yang siap disimpan.
 * Tidak pernah melempar: kegagalan format = simpan apa adanya.
 */
export async function runFormatOnSave(
  path: string,
  content: string,
  deps: FormatOnSaveDeps,
): Promise<FormatOnSaveOutcome> {
  if (!deps.enabled()) return { content, status: "skipped", reason: "disabled" };

  const target = deps.target(path);
  if (!target?.editor) return { content, status: "skipped", reason: "no-target" };

  const language = target.language || languageForPath(path);
  if (!hasFormatter(language, target.lspActive)) {
    return { content, status: "skipped", reason: "unsupported-language" };
  }

  const action = target.editor.getAction(FORMAT_DOCUMENT_ACTION);
  if (!action) return { content, status: "skipped", reason: "no-action" };

  try {
    await action.run();
  } catch (error) {
    deps.onFailure?.("action-error", error);
    return { content, status: "failed", reason: "action-error" };
  }

  const next = target.editor.getModel()?.getValue() ?? content;
  return { content: next, status: next === content ? "unchanged" : "formatted" };
}

function translate(key: string): string {
  return getTranslator(messages, readStoredLocale())(key);
}

/**
 * NEXT-13 (LOCAL-F7E518): "Format Document" yang dipicu manual (Command
 * Palette / pintasan). Beda dengan `formatContentForSave`, setelan
 * `editor_format_on_save` **tidak** dilihat — pengguna memintanya eksplisit —
 * dan hasilnya tidak ditulis ke disk (Monaco menandai tab jadi dirty).
 */
export async function formatActiveEditor(path: string): Promise<FormatOnSaveOutcome> {
  const outcome = await runFormatOnSave(path, "", {
    enabled: () => true,
    target: findFormatTarget,
    onFailure: (reason, error) => {
      console.warn("[format-document]", reason, errorMessage(error));
      notifySaveNotice(translate("editor.formatOnSaveFailed"));
    },
  });
  if (outcome.status === "skipped" && outcome.reason === "no-target") {
    notifySaveNotice(translate("editor.formatNoTarget"));
  }
  return outcome;
}

/**
 * Titik masuk jalur simpan: kembalikan konten yang akan dikirim ke disk.
 * Setelan dimuat sekali dari server (`app_settings.editor_format_on_save`).
 */
export async function formatContentForSave(
  path: string,
  content: string,
): Promise<string> {
  await loadEditorSaveSettings();
  const outcome = await runFormatOnSave(path, content, {
    enabled: () => readEditorSaveSettings().formatOnSave,
    target: findFormatTarget,
    onFailure: (_reason, error) => {
      console.warn("[format-on-save]", errorMessage(error));
      notifySaveNotice(translate("editor.formatOnSaveFailed"));
    },
  });
  return outcome.content;
}
