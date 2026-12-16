/**
 * VSX-7 (LOCAL-EB660B): helper murni untuk ergonomi Explorer.
 *
 * `FileTreePanel` sebelumnya hanya punya satu seleksi (`focusPath`) dan drag
 * hanya untuk chat. Modul ini menampung keputusan yang bisa diuji tanpa React:
 *
 * - multi-select: `Cmd/Ctrl+klik` = toggle, `Shift+klik` = rentang pada baris
 *   yang **terlihat** (flatten sesuai expand state),
 * - drag & drop pindah: target valid / tidak (tidak boleh ke dalam dirinya
 *   sendiri, tidak boleh no-op), plus rencana `movePath` per sumber,
 * - entri bersarang: folder + anaknya yang ikut terpilih tidak dikirim dua kali,
 * - reveal file aktif: folder induk yang perlu di-expand.
 */

export type ExplorerEntryType = "file" | "dir";

export interface ExplorerEntryLike {
  path: string;
  type: ExplorerEntryType;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

/** Folder induk sebuah path (`""` = root). */
export function parentOfPath(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "" : normalized.slice(0, index);
}

/** Nama file/folder terakhir dari sebuah path. */
export function basenameOfPath(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  return index < 0 ? normalized : normalized.slice(index + 1);
}

/**
 * MIME internal drag & drop pohon (pindah file/folder). Dipisah dari
 * `application/x-rnd-workspace-path` supaya chat sidebar tidak menerima
 * folder / banyak path sekaligus.
 */
export const EXPLORER_TREE_DRAG_MIME = "application/x-rnd-explorer-paths";

/** Payload drag pohon: daftar entri (path + tipe) yang diseret. */
export function serializeTreeDrag(entries: readonly ExplorerEntryLike[]): string {
  return JSON.stringify({
    entries: pruneNestedEntries(entries).map((entry) => ({
      path: normalizePath(entry.path),
      type: entry.type,
    })),
  });
}

/** Baca payload drag pohon; `null` = payload rusak / kosong. */
export function parseTreeDrag(raw: string): ExplorerEntryLike[] | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const entries = (value as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return null;
  const out: ExplorerEntryLike[] = [];
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const path = (item as { path?: unknown }).path;
    const type = (item as { type?: unknown }).type;
    if (typeof path !== "string") continue;
    const normalized = normalizePath(path);
    if (!normalized) continue;
    out.push({ path: normalized, type: type === "dir" ? "dir" : "file" });
  }
  return out.length > 0 ? out : null;
}

/** Apakah `path` berada **di dalam** folder `ancestor` (bukan dirinya sendiri). */
export function isDescendantPath(path: string, ancestor: string): boolean {
  const child = normalizePath(path);
  const dir = normalizePath(ancestor);
  if (!child || !dir) return false;
  return child.startsWith(`${dir}/`);
}

/**
 * Baris yang terlihat di pohon, urut tampil (folder dulu lalu nama, sama
 * seperti render). Dipakai untuk menghitung rentang `Shift+klik`.
 */
export function flattenVisible<T extends ExplorerEntryLike>(
  rootEntries: readonly T[],
  children: Readonly<Record<string, readonly T[] | undefined>>,
  expanded: ReadonlySet<string>,
): T[] {
  const out: T[] = [];
  const walk = (entries: readonly T[] | undefined) => {
    for (const entry of entries ?? []) {
      out.push(entry);
      if (entry.type !== "dir" || !expanded.has(entry.path)) continue;
      const nested = children[entry.path];
      if (nested) walk(nested);
    }
  };
  walk(rootEntries);
  return out;
}

export interface SelectionClickModifiers {
  /** Cmd (macOS) / Ctrl — toggle satu entri. */
  toggle?: boolean;
  /** Shift — pilih rentang dari anchor ke entri yang diklik. */
  range?: boolean;
}

export interface SelectionClickInput {
  selected: readonly string[];
  /** Entri jangkar rentang (klik biasa / toggle terakhir). */
  anchor?: string | null;
  path: string;
  /** Urutan baris terlihat (`flattenVisible(...).map(e => e.path)`). */
  order: readonly string[];
  modifiers?: SelectionClickModifiers;
}

export interface SelectionClickResult {
  selected: string[];
  anchor: string | null;
  /** Entri yang terakhir difokus — dasar aksi (delete/cut/copy/paste). */
  primary: string;
}

/** Hitung seleksi baru setelah satu klik pada baris explorer. */
export function applySelectionClick(input: SelectionClickInput): SelectionClickResult {
  const path = input.path;

  if (input.modifiers?.range) {
    const from = input.anchor ?? path;
    const start = input.order.indexOf(from);
    const end = input.order.indexOf(path);
    if (start < 0 || end < 0) return { selected: [path], anchor: path, primary: path };
    const [lo, hi] = start <= end ? [start, end] : [end, start];
    return {
      selected: input.order.slice(lo, hi + 1),
      anchor: from,
      primary: path,
    };
  }

  if (input.modifiers?.toggle) {
    const exists = input.selected.includes(path);
    const next = exists
      ? input.selected.filter((item) => item !== path)
      : [...input.selected, path];
    return { selected: next, anchor: path, primary: path };
  }

  return { selected: [path], anchor: path, primary: path };
}

/**
 * Buang entri yang berada di dalam folder lain yang juga terpilih, supaya
 * delete/copy/move tidak mengirim path yang sama dua kali.
 */
export function pruneNestedEntries<T extends ExplorerEntryLike>(entries: readonly T[]): T[] {
  const dirs = entries.filter((entry) => entry.type === "dir").map((entry) =>
    normalizePath(entry.path)
  );
  return entries.filter((entry) => {
    const path = normalizePath(entry.path);
    return !dirs.some((dir) => dir !== path && isDescendantPath(path, dir));
  });
}

export interface MoveStep {
  from: string;
  /** Folder tujuan (`""` = root). */
  parent: string;
}

/**
 * Rencana pemindahan untuk drag & drop: satu `movePath` per sumber, melewati
 * sumber yang sudah berada di folder tujuan (no-op).
 */
export function planMove(
  sources: readonly ExplorerEntryLike[],
  targetDir: string,
): MoveStep[] {
  const target = normalizePath(targetDir);
  return pruneNestedEntries(sources)
    .map((entry) => normalizePath(entry.path))
    .filter((from) => parentOfPath(from) !== target)
    .map((from) => ({ from, parent: target }));
}

/**
 * Boleh tidak men-drop `sources` ke folder `targetDir`?
 *
 * Ditolak bila: daftar kosong, target adalah salah satu folder sumber atau
 * berada di dalamnya (backend juga menjaga, tapi UI tidak boleh menawarkan
 * drop yang pasti gagal), atau semua sumber sudah ada di target (no-op).
 */
export function isValidDropTarget(
  sources: readonly ExplorerEntryLike[],
  targetDir: string,
): boolean {
  const items = pruneNestedEntries(sources);
  if (items.length === 0) return false;
  const target = normalizePath(targetDir);
  for (const item of items) {
    const path = normalizePath(item.path);
    if (!path) return false;
    if (item.type !== "dir") continue;
    if (target === path || isDescendantPath(target, path)) return false;
  }
  return planMove(items, target).length > 0;
}

/** Semua folder induk dari sebuah path, urut dari luar ke dalam. */
export function ancestorDirsOf(path: string): string[] {
  const parts = normalizePath(path).split("/").filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

export function isAbsoluteWorkspacePath(path: string): boolean {
  const value = path.replace(/\\/g, "/");
  return value.startsWith("/") || /^[A-Za-z]:\//.test(value);
}

/**
 * Path relatif Explorer untuk file aktif di tab.
 *
 * Tab bisa menyimpan path absolut (mis. dibuka dari chat), jadi bila bentuknya
 * absolut kecocokan dicari lewat suffix dari path yang sudah dimuat. `null` =
 * file aktif tidak bisa di-reveal (di luar workspace / path kosong).
 */
export function resolveRevealTarget(
  activePath: string | null | undefined,
  knownPaths: readonly string[],
): string | null {
  const active = normalizePath(activePath ?? "");
  if (!active) return null;
  const known = knownPaths.map(normalizePath).filter(Boolean);
  if (known.includes(active)) return active;
  if (!isAbsoluteWorkspacePath(active)) return active;
  let best = "";
  for (const candidate of known) {
    if (active.endsWith(`/${candidate}`) && candidate.length > best.length) best = candidate;
  }
  return best || null;
}
