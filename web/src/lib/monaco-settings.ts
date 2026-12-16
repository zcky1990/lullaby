import { useSyncExternalStore } from "react";
import type { editor } from "monaco-editor";

/**
 * Preferensi Monaco yang harus terbaca **sebelum** editor dibuat.
 *
 * `MonacoEnvironment.getWorker` memilih worker saat model dibuka dan
 * `languages/features/typescript` didaftarkan sebelum editor pertama
 * di-mount, jadi nilainya tidak bisa menunggu round-trip `ui_preferences`.
 * Karena itu preferensi ini disimpan di `localStorage` (per mesin / per
 * webview), dengan modul ini sebagai satu-satunya pembaca/penulisnya.
 */
const STORAGE_KEY = "rnd.monacoTypeScriptService:v1";

/**
 * Opsi editor (VSX-5, LOCAL-676612). Satu objek JSON supaya menambah opsi
 * tidak menambah key localStorage; setiap field divalidasi saat dibaca
 * sehingga nilai lama/rusak jatuh ke default.
 */
const OPTIONS_KEY = "rnd.monacoEditorOptions:v1";

type Listener = () => void;

const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/**
 * Default: aktif (perilaku lama). Nilai `off` berarti layanan TypeScript
 * bawaan Monaco — beserta `ts.worker` ±7 MB — tidak pernah dimuat.
 */
export function isMonacoTypeScriptServiceEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    // localStorage tidak tersedia: pakai default yang aman (fitur tetap ada).
    return true;
  }
}

export function setMonacoTypeScriptServiceEnabled(enabled: boolean): void {
  const previous = isMonacoTypeScriptServiceEnabled();
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // ignore — nilai tetap berlaku untuk sesi ini lewat listener di bawah
  }
  if (previous === enabled) return;
  notify();
}

/** Kontrak `useSyncExternalStore` supaya UI ikut berubah saat opsi di-toggle. */
export function subscribeMonacoSettings(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Opsi editor (VSX-5).
// ---------------------------------------------------------------------------

export type MonacoWordWrap = "on" | "off";
export type MonacoTabSize = 2 | 4 | 8;
export type MonacoRenderWhitespace = "none" | "selection" | "all";

export interface MonacoEditorOptions {
  /** `wordWrap: "on" | "off"`. */
  wordWrap: MonacoWordWrap;
  /** `tabSize` + `indentSize` model. */
  tabSize: MonacoTabSize;
  /** `insertSpaces` (false = Tab menyisipkan karakter tab). */
  insertSpaces: boolean;
  /** `minimap.enabled`. */
  minimap: boolean;
  /** `stickyScroll.enabled` — butuh modul `features/stickyScroll`. */
  stickyScroll: boolean;
  /** `inlayHints.enabled` — butuh modul `features/inlayHints`. */
  inlayHints: boolean;
  /** `renderWhitespace`. */
  renderWhitespace: MonacoRenderWhitespace;
  /** `fontLigatures`. */
  fontLigatures: boolean;
}

export const MONACO_WORD_WRAP_OPTIONS: readonly MonacoWordWrap[] = ["off", "on"];
export const MONACO_TAB_SIZE_OPTIONS: readonly MonacoTabSize[] = [2, 4, 8];
export const MONACO_RENDER_WHITESPACE_OPTIONS: readonly MonacoRenderWhitespace[] = [
  "none",
  "selection",
  "all",
];

/**
 * Default = perilaku sebelum VSX-5, jadi tidak ada yang berubah sampai user
 * menyalakan opsinya: minimap mati, word wrap mati, whitespace hanya saat
 * seleksi, tab 4 spasi (default Monaco).
 */
export const DEFAULT_MONACO_EDITOR_OPTIONS: MonacoEditorOptions = {
  wordWrap: "off",
  tabSize: 4,
  insertSpaces: true,
  minimap: false,
  stickyScroll: false,
  inlayHints: false,
  renderWhitespace: "selection",
  fontLigatures: false,
};

function readRawOptions(): string {
  try {
    return localStorage.getItem(OPTIONS_KEY) ?? "";
  } catch {
    return "";
  }
}

function oneOf<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Gabungkan nilai tersimpan dengan default, field per field. */
function parseOptions(raw: string): MonacoEditorOptions {
  const fallback = DEFAULT_MONACO_EDITOR_OPTIONS;
  if (!raw) return fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (!parsed || typeof parsed !== "object") return fallback;
  const source = parsed as Record<string, unknown>;
  return {
    wordWrap: oneOf(source.wordWrap, MONACO_WORD_WRAP_OPTIONS, fallback.wordWrap),
    tabSize: oneOf(source.tabSize, MONACO_TAB_SIZE_OPTIONS, fallback.tabSize),
    insertSpaces: bool(source.insertSpaces, fallback.insertSpaces),
    minimap: bool(source.minimap, fallback.minimap),
    stickyScroll: bool(source.stickyScroll, fallback.stickyScroll),
    inlayHints: bool(source.inlayHints, fallback.inlayHints),
    renderWhitespace: oneOf(
      source.renderWhitespace,
      MONACO_RENDER_WHITESPACE_OPTIONS,
      fallback.renderWhitespace,
    ),
    fontLigatures: bool(source.fontLigatures, fallback.fontLigatures),
  };
}

// `useSyncExternalStore` mewajibkan snapshot yang stabil (referensi sama)
// selama isi localStorage tidak berubah, jadi hasil parse di-cache per isi mentah.
let cachedRaw: string | undefined;
let cachedOptions: MonacoEditorOptions = DEFAULT_MONACO_EDITOR_OPTIONS;

export function readMonacoEditorOptions(): MonacoEditorOptions {
  const raw = readRawOptions();
  if (raw === cachedRaw) return cachedOptions;
  cachedRaw = raw;
  cachedOptions = parseOptions(raw);
  return cachedOptions;
}

export function setMonacoEditorOption<K extends keyof MonacoEditorOptions>(
  key: K,
  value: MonacoEditorOptions[K],
): void {
  const current = readMonacoEditorOptions();
  if (current[key] === value) return;
  const next: MonacoEditorOptions = { ...current, [key]: value };
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(next));
  } catch {
    // localStorage penuh/diblokir: nilai tetap berlaku untuk sesi ini.
  }
  cachedRaw = readRawOptions();
  cachedOptions = next;
  notify();
}

/**
 * Opsi yang butuh modul `features/<nama>/register` (tidak ada di chunk editor).
 * Dipakai `lib/monaco` untuk mendaftarkan modul secara kondisional.
 */
export function optionalEditorFeatures(
  options: MonacoEditorOptions,
): Array<"stickyScroll" | "inlayHints"> {
  const features: Array<"stickyScroll" | "inlayHints"> = [];
  if (options.stickyScroll) features.push("stickyScroll");
  if (options.inlayHints) features.push("inlayHints");
  return features;
}

export type MonacoEditorConstructionOptions = editor.IStandaloneEditorConstructionOptions;

/**
 * Petakan opsi user ke opsi Monaco. `detectIndentation: false` supaya
 * `tabSize`/`insertSpaces` pilihan user selalu dipakai (tanpa ini Monaco
 * menimpanya dengan hasil deteksi isi file).
 */
export function toMonacoEditorOptions(
  options: MonacoEditorOptions,
): MonacoEditorConstructionOptions {
  const patch = {
    wordWrap: options.wordWrap,
    renderWhitespace: options.renderWhitespace,
    tabSize: options.tabSize,
    indentSize: options.tabSize,
    insertSpaces: options.insertSpaces,
    detectIndentation: false,
    minimap: { enabled: options.minimap },
    stickyScroll: { enabled: options.stickyScroll },
    // `inlayHints.enabled` berupa string union di monaco 0.57, jadi patch
    // di-cast sekali di sini daripada menduplikasi tipe internal Monaco.
    inlayHints: { enabled: options.inlayHints ? "on" : "off" },
    fontLigatures: options.fontLigatures,
  };
  return patch as unknown as MonacoEditorConstructionOptions;
}

/** Hook untuk komponen: opsi editor + perubahan tanpa reload. */
export function useMonacoEditorOptions(): MonacoEditorOptions {
  return useSyncExternalStore(
    subscribeMonacoSettings,
    readMonacoEditorOptions,
    readMonacoEditorOptions,
  );
}
