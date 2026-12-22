/**
 * Helper murni untuk daftar sesi chat (tab **Sesi** di sidebar kanan).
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

export type SessionRecency = "today" | "yesterday" | "earlier";

export const SESSION_RECENCY_ORDER: SessionRecency[] = [
  "today",
  "yesterday",
  "earlier",
];

export interface SessionRecencyGroup<T extends ChatSessionRow> {
  recency: SessionRecency;
  sessions: T[];
}

/** `updated_at` SQLite (`YYYY-MM-DD HH:MM:SS`, UTC) atau ISO → Date lokal. */
export function parseSessionWhen(value?: string | null): Date | null {
  if (!value) return null;
  const normalized = value.includes("T")
    ? value
    : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
    .getTime();
}

/**
 * Bucket `updated_at` menurut hari kalender lokal.
 * Nilai kosong/rusak masuk **Lebih lama** supaya daftar tetap utuh.
 */
export function sessionRecency(
  value: string | null | undefined,
  now = new Date(),
): SessionRecency {
  const date = parseSessionWhen(value);
  if (!date) return "earlier";
  const day = startOfLocalDay(date);
  const today = startOfLocalDay(now);
  const yesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  ).getTime();
  if (day === today) return "today";
  if (day === yesterday) return "yesterday";
  return "earlier";
}

/** Kelompokkan daftar (sudah terfilter) jadi Hari ini / Kemarin / Lebih lama. */
export function groupSessionsByRecency<T extends ChatSessionRow>(
  rows: readonly T[],
  now = new Date(),
): SessionRecencyGroup<T>[] {
  const buckets: Record<SessionRecency, T[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  };
  for (const row of rows) {
    buckets[sessionRecency(row.updatedAt, now)].push(row);
  }
  return SESSION_RECENCY_ORDER
    .filter((recency) => buckets[recency].length > 0)
    .map((recency) => ({ recency, sessions: buckets[recency] }));
}

/**
 * `updated_at` SQLite (`YYYY-MM-DD HH:MM:SS`, UTC) → waktu lokal.
 * Nilai yang tidak bisa di-parse dikembalikan kosong supaya baris tetap rapi.
 */
export function formatSessionWhen(value?: string | null): string {
  const date = parseSessionWhen(value);
  if (!date) return "";
  try {
    return date.toLocaleString();
  } catch {
    return "";
  }
}

/**
 * Waktu ringkas di daftar sesi: jam hari ini, "kemarin", atau tanggal pendek.
 * `title` baris tetap memakai `formatSessionWhen` untuk nilai lengkap.
 */
export function formatSessionRelativeWhen(
  value: string | null | undefined,
  locale: string,
  now = new Date(),
): string {
  const date = parseSessionWhen(value);
  if (!date) return "";
  try {
    const recency = sessionRecency(value, now);
    if (recency === "today") {
      return date.toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
      });
    }
    if (recency === "yesterday") {
      return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
        -1,
        "day",
      );
    }
    return date.toLocaleDateString(locale, { day: "numeric", month: "short" });
  } catch {
    return formatSessionWhen(value);
  }
}
