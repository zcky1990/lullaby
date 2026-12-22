import { useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import { hasCommandHandler, runCommand } from "@/lib/commands";

/**
 * NEXT-13 (LOCAL-F7E518) — registry keybinding terpusat.
 *
 * Sebelum ini pintasan tersebar di banyak berkas (`App.tsx`, `ActivityBar.tsx`,
 * `layout-mode.ts`, `zoom.ts`) dan tidak bisa diubah pengguna. Sekarang:
 *
 *   1. `COMMANDS` = satu-satunya daftar aksi + chord default-nya,
 *   2. override pengguna disimpan di `app_settings.ui_preferences.keybindings`
 *      (cache localStorage `rnd.keybindings:v1` supaya berlaku sebelum server
 *      menjawab, sama seperti preferensi bahasa),
 *   3. `installKeybindings()` memasang satu listener `keydown` global yang
 *      menerjemahkan chord → `runCommand(id)` (`lib/commands.ts`),
 *   4. `findKeybindingConflicts()` dipakai halaman Global Settings → Keybindings.
 *
 * Modul ini murni untuk bagian chord/registry supaya bisa diuji tanpa DOM.
 */

export interface Chord {
  /** Cmd (macOS) / Ctrl (lain) — keduanya dianggap "Mod" seperti `metaKey || ctrlKey`. */
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** Nama tombol huruf kecil: `p`, `arrowleft`, `=`, `\`. */
  key: string;
}

export type CommandCategory =
  | "general"
  | "view"
  | "navigate"
  | "file"
  | "document"
  | "ticket"
  | "chat"
  | "workflow"
  | "project";

export interface CommandDefinition {
  id: string;
  /** Key kamus i18n untuk judul aksi (dipakai palette + Keybindings). */
  titleKey: string;
  category: CommandCategory;
  /** Chord default, mis. `Mod+Shift+P`. Kosong = tidak punya pintasan default. */
  defaultChord?: string;
  /** Kata kunci pencarian tambahan (tidak diterjemahkan). */
  keywords?: string[];
}

/**
 * Command yang butuh argumen (dipilih dari daftar dinamis di palette), jadi
 * tidak muncul sebagai entri statis dan tidak bisa di-bind ke satu chord.
 */
export const DYNAMIC_COMMANDS = {
  projectSwitch: "project.switch",
  workflowRun: "workflow.run",
  chatStartWithRole: "chat.startWithRole",
  chatStartWithSkill: "chat.startWithSkill",
} as const;

/** Id command yang dipakai lintas modul (menghindari string literal berulang). */
export const COMMAND_IDS = {
  paletteOpen: "palette.open",
  quickOpen: "quickOpen.open",
  toggleFocusMode: "view.toggleFocusMode",
  toggleProblems: "view.toggleProblems",
  openReports: "view.openReports",
  manageChatSessions: "chat.manageSessions",
  zoomIn: "zoom.in",
  zoomOut: "zoom.out",
  zoomReset: "zoom.reset",
  findOpen: "find.open",
  findWorkspace: "find.workspace",
  fileSave: "file.save",
  fileTogglePreview: "file.togglePreview",
  documentFormat: "document.format",
  documentSync: "document.sync",
  ticketSync: "ticket.sync",
  chatAddSelection: "chat.addSelection",
} as const;

/** Menu activity bar yang bisa dibuka lewat palette (`menu.<id>`). */
export const MENU_COMMAND_IDS = [
  "workspace",
  "files",
  "document",
  "ticket",
  "git",
  "api",
  "workflow",
  "tests",
  "settings",
  "global",
] as const;

export type MenuCommandId = (typeof MENU_COMMAND_IDS)[number];

export function menuCommandId(menu: MenuCommandId): string {
  return `menu.${menu}`;
}

export const COMMANDS: CommandDefinition[] = [
  {
    id: COMMAND_IDS.paletteOpen,
    titleKey: "command.palette.open",
    category: "general",
    defaultChord: "Mod+Shift+P",
  },
  {
    id: COMMAND_IDS.quickOpen,
    titleKey: "command.quickOpen.open",
    category: "navigate",
    defaultChord: "Mod+P",
    keywords: ["file", "berkas", "goto", "quick open"],
  },
  {
    id: COMMAND_IDS.toggleFocusMode,
    titleKey: "command.view.toggleFocusMode",
    category: "view",
    defaultChord: "Mod+Shift+D",
    keywords: ["layout", "deep work", "zen"],
  },
  {
    id: COMMAND_IDS.toggleProblems,
    titleKey: "command.view.toggleProblems",
    category: "view",
    defaultChord: "Mod+Shift+M",
    keywords: ["diagnostics", "errors", "warning"],
  },
  {
    id: COMMAND_IDS.openReports,
    titleKey: "command.view.openReports",
    category: "view",
    keywords: ["reports", "laporan", "activity"],
  },
  {
    id: COMMAND_IDS.zoomIn,
    titleKey: "command.zoom.in",
    category: "view",
    defaultChord: "Mod+=",
  },
  {
    id: COMMAND_IDS.zoomOut,
    titleKey: "command.zoom.out",
    category: "view",
    defaultChord: "Mod+-",
  },
  {
    id: COMMAND_IDS.zoomReset,
    titleKey: "command.zoom.reset",
    category: "view",
    defaultChord: "Mod+0",
  },
  {
    id: COMMAND_IDS.manageChatSessions,
    titleKey: "command.chat.manageSessions",
    category: "chat",
    keywords: ["sessions", "sesi", "agent", "cursor", "antigravity"],
  },
  {
    id: COMMAND_IDS.findOpen,
    titleKey: "command.find.open",
    category: "navigate",
    defaultChord: "Mod+F",
  },
  {
    id: COMMAND_IDS.findWorkspace,
    titleKey: "command.find.workspace",
    category: "navigate",
    defaultChord: "Mod+Shift+F",
  },
  ...MENU_COMMAND_IDS.map((menu): CommandDefinition => ({
    id: menuCommandId(menu),
    titleKey: `command.menu.${menu}`,
    category: "navigate",
    keywords: ["open", "buka", "menu", menu],
  })),
  {
    id: COMMAND_IDS.fileSave,
    titleKey: "command.file.save",
    category: "file",
    defaultChord: "Mod+S",
  },
  {
    id: COMMAND_IDS.fileTogglePreview,
    titleKey: "command.file.togglePreview",
    category: "file",
    defaultChord: "Mod+Shift+V",
    keywords: ["markdown", "html", "preview"],
  },
  {
    id: COMMAND_IDS.documentFormat,
    titleKey: "command.document.format",
    category: "file",
    defaultChord: "Shift+Alt+F",
    keywords: ["format", "prettier", "rapikan"],
  },
  {
    id: COMMAND_IDS.documentSync,
    titleKey: "command.document.sync",
    category: "document",
    keywords: ["docmost", "notion", "confluence", "sinkron"],
  },
  {
    id: COMMAND_IDS.ticketSync,
    titleKey: "command.ticket.sync",
    category: "ticket",
    keywords: ["jira", "clickup", "linear", "sinkron"],
  },
  {
    id: COMMAND_IDS.chatAddSelection,
    titleKey: "command.chat.addSelection",
    category: "chat",
    defaultChord: "Mod+L",
    keywords: ["selection", "seleksi", "tambah ke chat"],
  },
];

const COMMANDS_BY_ID = new Map(
  COMMANDS.map((command) => [command.id, command]),
);

export function getCommand(id: string): CommandDefinition | undefined {
  return COMMANDS_BY_ID.get(id);
}

export const COMMAND_CATEGORIES: CommandCategory[] = [
  "general",
  "view",
  "navigate",
  "file",
  "document",
  "ticket",
  "chat",
  "workflow",
  "project",
];

// ---------------------------------------------------------------------------
// Parsing & format chord.
// ---------------------------------------------------------------------------

const MOD_ALIASES = new Set(["mod", "cmd", "command", "ctrl", "control"]);
const ALT_ALIASES = new Set(["alt", "option", "opt"]);
const MODIFIER_KEYS = new Set([
  "meta",
  "control",
  "shift",
  "alt",
  "altgraph",
  "capslock",
  "dead",
]);

const KEY_LABELS: Record<string, string> = {
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  escape: "Esc",
  enter: "Enter",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  tab: "Tab",
};

/** Nama tombol kanonik (huruf kecil, tanpa spasi). */
export function normalizeKeyName(raw: string | null | undefined): string {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return "";
  if (value === "spacebar" || value === " ") return "space";
  return value;
}

export function parseChord(raw: string | null | undefined): Chord | null {
  if (!raw) return null;
  const parts = raw.split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const keyPart = parts[parts.length - 1];
  if (
    MOD_ALIASES.has(keyPart.toLowerCase()) ||
    ALT_ALIASES.has(keyPart.toLowerCase())
  ) {
    return null;
  }
  const modifiers = parts.slice(0, -1).map((part) => part.toLowerCase());
  let mod = false;
  let shift = false;
  let alt = false;
  for (const modifier of modifiers) {
    if (MOD_ALIASES.has(modifier)) mod = true;
    else if (modifier === "shift") shift = true;
    else if (ALT_ALIASES.has(modifier)) alt = true;
    else return null;
  }
  const key = normalizeKeyName(keyPart);
  if (!key || MODIFIER_KEYS.has(key)) return null;
  return { mod, shift, alt, key };
}

/** Bentuk kanonik untuk penyimpanan + perbandingan konflik (`Mod+Shift+P`). */
export function serializeChord(chord: Chord): string {
  const parts: string[] = [];
  if (chord.mod) parts.push("Mod");
  if (chord.shift) parts.push("Shift");
  if (chord.alt) parts.push("Alt");
  parts.push(chord.key);
  return parts.join("+");
}

/** Label untuk UI (gaya yang sudah dipakai aplikasi: `Cmd/Ctrl+Shift+D`). */
export function displayChord(chord: Chord): string {
  const parts: string[] = [];
  if (chord.mod) parts.push("Cmd/Ctrl");
  if (chord.shift) parts.push("Shift");
  if (chord.alt) parts.push("Alt");
  const key = KEY_LABELS[chord.key] ??
    (chord.key.length === 1 ? chord.key.toUpperCase() : chord.key);
  parts.push(key);
  return parts.join("+");
}

export function normalizeChordString(
  raw: string | null | undefined,
): string | null {
  const chord = parseChord(raw);
  return chord ? serializeChord(chord) : null;
}

export function displayChordString(
  raw: string | null | undefined,
): string | null {
  const chord = parseChord(raw);
  return chord ? displayChord(chord) : null;
}

/** Bentuk minimal `KeyboardEvent` supaya parsing bisa diuji tanpa DOM. */
export interface KeyboardEventLike {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export function chordFromEvent(event: KeyboardEventLike): Chord | null {
  const key = normalizeKeyName(event.key);
  if (!key || MODIFIER_KEYS.has(key)) return null;
  return {
    mod: Boolean(event.metaKey || event.ctrlKey),
    shift: Boolean(event.shiftKey),
    alt: Boolean(event.altKey),
    key,
  };
}

function keyMatches(chordKey: string, event: KeyboardEventLike): boolean {
  const pressed = normalizeKeyName(event.key);
  if (pressed === chordKey) return true;
  const code = event.code ?? "";
  if (
    chordKey === "=" &&
    (pressed === "+" || code === "Equal" || code === "NumpadAdd")
  ) return true;
  if (
    chordKey === "-" &&
    (pressed === "_" || code === "Minus" || code === "NumpadSubtract")
  ) {
    return true;
  }
  if (chordKey === "0" && (code === "Digit0" || code === "Numpad0")) {
    return true;
  }
  return false;
}

export function matchesChord(chord: Chord, event: KeyboardEventLike): boolean {
  const eventMod = Boolean(event.metaKey || event.ctrlKey);
  if (chord.mod !== eventMod) return false;
  if (chord.alt !== Boolean(event.altKey)) return false;
  if (chord.shift !== Boolean(event.shiftKey)) {
    // Simbol yang butuh Shift secara fisik (`+` di tombol `=`, `_` di tombol `-`)
    // tetap dianggap cocok dengan chord tanpa Shift (`Mod+=` / `Mod+-`), sama
    // seperti perilaku shortcut zoom sebelumnya.
    const pressed = normalizeKeyName(event.key);
    const symbolShift = !chord.shift && Boolean(event.shiftKey) &&
      ((chord.key === "=" && pressed === "+") ||
        (chord.key === "-" && pressed === "_"));
    if (!symbolShift) return false;
  }
  return keyMatches(chord.key, event);
}

// ---------------------------------------------------------------------------
// Override pengguna (`app_settings.ui_preferences.keybindings`).
// ---------------------------------------------------------------------------

/** id → chord kanonik; string kosong = sengaja dilepas (unbind). */
export type KeybindingOverrides = Record<string, string>;

export const KEYBINDINGS_STORAGE_KEY = "rnd.keybindings:v1";

export function sanitizeKeybindingOverrides(
  input: unknown,
): KeybindingOverrides {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const result: KeybindingOverrides = {};
  for (const [id, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    if (!getCommand(id)) continue;
    const trimmed = value.trim();
    if (!trimmed) {
      result[id] = "";
      continue;
    }
    const normalized = normalizeChordString(trimmed);
    if (normalized) result[id] = normalized;
  }
  return result;
}

export function readStoredKeybindingOverrides(): KeybindingOverrides {
  try {
    const raw = localStorage.getItem(KEYBINDINGS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeKeybindingOverrides(JSON.parse(raw));
  } catch {
    return {};
  }
}

let overrides: KeybindingOverrides = readStoredKeybindingOverrides();
const listeners = new Set<() => void>();

/**
 * Saat halaman Global Settings → Keybindings sedang merekam chord baru, listener
 * global harus diam: ia dipasang lebih dulu di `window` (capture) dan memanggil
 * `stopImmediatePropagation()`, sehingga tanpa flag ini event tidak pernah tiba
 * di perekam — chord yang sudah terpakai jadi tidak bisa direkam.
 */
let captureSuspended = false;

export function setKeybindingCaptureSuspended(suspended: boolean): void {
  captureSuspended = suspended;
}

export function getKeybindingOverrides(): KeybindingOverrides {
  return overrides;
}

export function subscribeKeybindings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKeybindingOverrides(): KeybindingOverrides {
  return useSyncExternalStore(
    subscribeKeybindings,
    getKeybindingOverrides,
    getKeybindingOverrides,
  );
}

function publish(next: KeybindingOverrides, persist = true): void {
  overrides = next;
  if (persist) {
    try {
      localStorage.setItem(KEYBINDINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // localStorage bisa diblokir; server tetap sumber utama setelah load
    }
    void api.saveUiPreferences({ keybindings: next }).catch(() => {
      // offline / server belum siap: cache localStorage tetap berlaku
    });
  }
  for (const listener of [...listeners]) listener();
}

/** Chord efektif untuk satu command (override → default). `null` = tanpa pintasan. */
export function resolveCommandChord(
  id: string,
  values: KeybindingOverrides = overrides,
): string | null {
  const definition = getCommand(id);
  if (!definition) return null;
  if (Object.prototype.hasOwnProperty.call(values, id)) {
    const value = values[id];
    return value ? value : null;
  }
  return normalizeChordString(definition.defaultChord);
}

/** Semua binding aktif (id → chord kanonik), tanpa entri yang di-unbind. */
export function resolveBindings(
  values: KeybindingOverrides = overrides,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const command of COMMANDS) {
    const chord = resolveCommandChord(command.id, values);
    if (chord) result[command.id] = chord;
  }
  return result;
}

export function setKeybindingOverride(id: string, rawChord: string): void {
  if (!getCommand(id)) return;
  const value = rawChord.trim() ? normalizeChordString(rawChord) : "";
  if (value === null) return;
  publish({ ...overrides, [id]: value });
}

export function resetKeybindingOverride(id: string): void {
  if (!Object.prototype.hasOwnProperty.call(overrides, id)) return;
  const next = { ...overrides };
  delete next[id];
  publish(next);
}

export function resetAllKeybindingOverrides(): void {
  if (Object.keys(overrides).length === 0) return;
  publish({});
}

/** Muat override dari server (`GET /api/settings/ui`). Gagal = pakai cache lokal. */
export async function loadKeybindingOverrides(): Promise<KeybindingOverrides> {
  try {
    const { preferences } = await api.getUiPreferences();
    const server = sanitizeKeybindingOverrides(
      (preferences as { keybindings?: unknown } | null)?.keybindings,
    );
    if (Object.keys(server).length === 0 && Object.keys(overrides).length > 0) {
      // Server belum punya nilai (mis. cache lokal lebih baru) → dorong ke server.
      publish(overrides);
      return overrides;
    }
    publish(server, false);
    return overrides;
  } catch {
    return overrides;
  }
}

/** Dipakai test: kembalikan store ke default tanpa menyentuh server. */
export function resetKeybindingsForTest(
  values: KeybindingOverrides = {},
): void {
  overrides = values;
  captureSuspended = false;
  for (const listener of [...listeners]) listener();
}

// ---------------------------------------------------------------------------
// Konflik & pencocokan chord.
// ---------------------------------------------------------------------------

export interface KeybindingConflict {
  /** Chord kanonik yang dipakai lebih dari satu command. */
  chord: string;
  commandIds: string[];
}

export function findKeybindingConflicts(
  values: KeybindingOverrides = overrides,
): KeybindingConflict[] {
  const groups = new Map<string, string[]>();
  for (const [id, chord] of Object.entries(resolveBindings(values))) {
    const list = groups.get(chord);
    if (list) list.push(id);
    else groups.set(chord, [id]);
  }
  const conflicts: KeybindingConflict[] = [];
  for (const [chord, ids] of groups) {
    if (ids.length > 1) conflicts.push({ chord, commandIds: ids.sort() });
  }
  return conflicts.sort((a, b) => a.chord.localeCompare(b.chord));
}

export function commandIdForChord(
  chord: Chord | string,
  values: KeybindingOverrides = overrides,
): string | null {
  const key = typeof chord === "string"
    ? normalizeChordString(chord)
    : serializeChord(chord);
  if (!key) return null;
  for (const [id, value] of Object.entries(resolveBindings(values))) {
    if (value === key) return id;
  }
  return null;
}

export interface InstallKeybindingsOptions {
  /** Default: `runCommand` dari `lib/commands`. */
  run?: (id: string) => void | Promise<void>;
  /** Default: `window`. Dipakai test. */
  target?: Window;
}

/**
 * Satu listener `keydown` global untuk semua chord di `COMMANDS`.
 *
 * Event hanya di-`preventDefault` kalau handler command-nya ada, supaya
 * pintasan browser (mis. `Cmd+P` saat palette belum siap) tidak ikut tertelan.
 */
export function installKeybindings(
  options: InstallKeybindingsOptions = {},
): () => void {
  const run = options.run ?? ((id: string) => runCommand(id));
  const target = options.target ?? window;
  const handler = (event: KeyboardEvent) => {
    if (captureSuspended) return;
    if (event.repeat || event.isComposing) return;
    const chord = chordFromEvent(event);
    if (!chord) return;
    const id = commandIdForChord(chord);
    if (!id || !hasCommandHandler(id)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    try {
      void Promise.resolve(run(id)).catch((error) => {
        console.warn("[keybindings] command gagal:", id, error);
      });
    } catch (error) {
      console.warn("[keybindings] command gagal:", id, error);
    }
  };
  target.addEventListener("keydown", handler, { capture: true });
  return () =>
    target.removeEventListener("keydown", handler, { capture: true });
}
