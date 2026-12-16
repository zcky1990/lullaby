/**
 * Helper murni untuk daftar sesi chat (menu **Kelola sesi chat** di title bar).
 *
 * Semua logika yang tidak butuh React/DOM dipisah ke sini supaya bisa diuji
 * tanpa merender komponen: filter pencarian, seleksi banyak (toggle / pilih
 * semua / buang id yang sudah hilang), dan format waktu `updated_at`.
 *
 * Bentuk baris dibuat longgar (`title`/`source`/`updatedAt` opsional + boleh
 * null) supaya tipe `ChatSession` dari `@/lib/api` langsung memenuhinya tanpa
 * casting.
 */
export interface ChatSessionRow {
  id: string;
  title?: string | null;
  source?: string | null;
  updatedAt?: string | null;
}

/** Saring sesi berdasarkan judul atau id (case-insensitive, trim). */
export function filterSessionRows<T extends ChatSessionRow>(
  rows: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter((row) =>
    (row.title ?? "").toLowerCase().includes(needle) ||
    row.id.toLowerCase().includes(needle)
  );
}

/** Toggle satu baris tanpa memutasi set lama. */
export function toggleSessionSelection(
  current: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Buang id yang sesinya sudah tidak ada (mis. dihapus di tempat lain). */
export function pruneSessionSelection(
  current: ReadonlySet<string>,
  rows: readonly ChatSessionRow[],
): Set<string> {
  if (current.size === 0) return new Set(current);
  const alive = new Set(rows.map((row) => row.id));
  const next = new Set<string>();
  for (const id of current) if (alive.has(id)) next.add(id);
  return next;
}

/** true bila semua baris yang terlihat sedang terpilih. */
export function allRowsSelected(
  rows: readonly ChatSessionRow[],
  selection: ReadonlySet<string>,
): boolean {
  return rows.length > 0 && rows.every((row) => selection.has(row.id));
}

/**
 * Tombol **Pilih semua / Kosongkan pilihan** bekerja pada baris yang terlihat
 * (hasil filter), bukan seluruh sesi — supaya "hapus yang terpilih" tidak
 * menghapus sesi yang sedang disembunyikan filter.
 */
export function toggleAllSessionSelection(
  rows: readonly ChatSessionRow[],
  selection: ReadonlySet<string>,
): Set<string> {
  if (allRowsSelected(rows, selection)) {
    const visible = new Set(rows.map((row) => row.id));
    return new Set([...selection].filter((id) => !visible.has(id)));
  }
  return new Set([...selection, ...rows.map((row) => row.id)]);
}

/**
 * `updated_at` SQLite (`YYYY-MM-DD HH:MM:SS`, UTC) → waktu lokal.
 * Nilai yang tidak bisa di-parse dikembalikan kosong supaya baris tetap rapi.
 */
export function formatSessionWhen(value?: string | null): string {
  if (!value) return "";
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleString();
  } catch {
    return "";
  }
}
