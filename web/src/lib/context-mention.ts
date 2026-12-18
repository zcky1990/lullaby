/**
 * NEXT-3 (LOCAL-6EBB0E) — `@ Context Mention` di composer chat.
 *
 * Modul murni (tanpa React/DOM/network) supaya bisa diuji lewat vitest dan
 * dipakai ulang oleh `ContextMentionMenu` + `ChatSidebar`:
 *
 *   1. `detectMentionQuery` — apakah kursor sedang berada di token `@…`?
 *      `@` di dalam blok kode (``` / inline `` ` ``) dan di dalam URL tidak
 *      memicu popover.
 *   2. `replaceMentionToken` — ganti token `@…` dengan prefix kategori
 *      (`@file:`) atau hapus token saat item dipilih menjadi chip.
 *   3. Pembangun opsi popover (`categoryOptions`, `fileOptions`, `docOptions`,
 *      `ticketOptions`, `apiOptions`, `gitOptions`, `problemsOptions`) dengan
 *      fuzzy match sederhana untuk `@file`.
 *
 * Chip yang dipilih disimpan di state composer dan **di-resolve backend**
 * saat pesan dikirim (`src/server/chat/mentions.ts`) — jadi modul ini tidak
 * pernah membaca isi file/dokumen/tiket.
 */

export type MentionKind = "file" | "doc" | "ticket" | "git" | "problems" | "api";

export const MENTION_KIND_ORDER: MentionKind[] = [
  "file",
  "doc",
  "ticket",
  "git",
  "problems",
  "api",
];

export const MENTION_PREFIX: Record<MentionKind, string> = {
  file: "@file",
  doc: "@doc",
  ticket: "@ticket",
  git: "@git",
  problems: "@problems",
  api: "@api",
};

/** Kategori tanpa daftar item: sekali dipilih langsung menjadi chip. */
export const MENTION_SINGLETON: Record<MentionKind, boolean> = {
  file: false,
  doc: false,
  ticket: false,
  git: false,
  problems: true,
  api: false,
};

export interface MentionQuery {
  active: boolean;
  /** `null` = user baru mengetik `@` → popover menampilkan pemilih kategori. */
  kind: MentionKind | null;
  query: string;
  start: number;
  end: number;
}

export interface ContextMention {
  id: string;
  kind: MentionKind;
  /** Nilai yang dikirim ke backend (path file, path/pageId dokumen, key tiket, …). */
  value: string;
  label: string;
  /** Asal dokumen/tiket (local/docmost/notion/confluence/jira/clickup/linear). */
  source?: string;
  title?: string;
}

export interface MentionOption {
  /** `category` = entri pemilih kategori (`@` tanpa kind). */
  kind: MentionKind | "category";
  value: string;
  label: string;
  hint?: string;
  source?: string;
}

const INACTIVE: MentionQuery = {
  active: false,
  kind: null,
  query: "",
  start: -1,
  end: -1,
};

export function resolveMentionKind(name: string): MentionKind | null {
  const key = name.trim().toLowerCase();
  return MENTION_KIND_ORDER.find((kind) => kind === key) ?? null;
}

function insideCodeFence(text: string): boolean {
  let fences = 0;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fences += 1;
  }
  return fences % 2 === 1;
}

function insideInlineCode(text: string): boolean {
  const line = text.slice(text.lastIndexOf("\n") + 1);
  let ticks = 0;
  for (const char of line) {
    if (char === "`") ticks += 1;
  }
  return ticks % 2 === 1;
}

/**
 * `@` yang menempel pada URL (`https://situs/@user`, `www.situs.com/@user`)
 * bukan mention. Karena `@` juga wajib didahului spasi/kurung, pengecekan ini
 * jadi jaring pengaman kedua untuk URL yang mengandung spasi.
 */
function insideUrl(text: string, atIndex: number): boolean {
  const boundary = Math.max(
    text.lastIndexOf(" ", atIndex),
    text.lastIndexOf("\n", atIndex),
    text.lastIndexOf("\t", atIndex),
  );
  const chunk = text.slice(boundary + 1, atIndex);
  return chunk.includes("://") || chunk.startsWith("www.");
}

/**
 * Deteksi token mention di sekitar kursor.
 *
 * Bentuk yang dikenali: `@`, `@fi`, `@file`, `@file:src/a.ts`, `@ticket:LOCAL-1`.
 * `@` harus di awal input atau didahului spasi/kurung supaya email
 * (`budi@example.com`) tidak memicu popover.
 */
export function detectMentionQuery(input: string, cursor = input.length): MentionQuery {
  const caret = Math.max(0, Math.min(cursor, input.length));
  const before = input.slice(0, caret);
  if (insideCodeFence(before)) return INACTIVE;
  if (insideInlineCode(before)) return INACTIVE;

  const match = /(^|[\s([{])@([^\s@]*)$/.exec(before);
  if (!match) return INACTIVE;
  const raw = match[2] ?? "";
  const start = before.length - raw.length - 1;
  if (insideUrl(before, start)) return INACTIVE;

  if (!raw.includes(":")) {
    const kind = resolveMentionKind(raw);
    return { active: true, kind, query: kind ? "" : raw, start, end: caret };
  }

  const [kindRaw, ...rest] = raw.split(":");
  const kind = resolveMentionKind(kindRaw);
  if (!kind) return INACTIVE;
  return { active: true, kind, query: rest.join(":"), start, end: caret };
}

export interface MentionInsertion {
  text: string;
  caret: number;
}

/**
 * Ganti token mention (`start`–`end`) dengan teks lain (prefix kategori atau
 * kosong). Saat token dihapus (item dipilih jadi chip), satu spasi sisa di
 * sambungan ikut dibuang supaya teks tidak berlubang (`"cek  ya"` -> `"cek ya"`).
 */
export function replaceMentionToken(
  input: string,
  start: number,
  end: number,
  replacement: string,
): MentionInsertion {
  const safeStart = Math.max(0, Math.min(start, input.length));
  const safeEnd = Math.max(safeStart, Math.min(end, input.length));
  const before = input.slice(0, safeStart);
  let after = input.slice(safeEnd);
  if (!replacement && after.startsWith(" ") && (before === "" || before.endsWith(" "))) {
    after = after.slice(1);
  }
  return { text: `${before}${replacement}${after}`, caret: safeStart + replacement.length };
}

/** Prefix kategori yang disisipkan saat kategori dipilih (mis. `@file:`). */
export function mentionPrefixFor(kind: MentionKind): string {
  return `${MENTION_PREFIX[kind]}:`;
}

// ---------------------------------------------------------------------------
// Fuzzy match untuk `@file` (indeks workspace bisa ribuan path).
// ---------------------------------------------------------------------------
export interface FuzzyMatch {
  score: number;
  indexes: number[];
}

/**
 * Subsequence match ala command palette.
 *
 * Skor lebih tinggi untuk karakter berurutan (`consecutive`) dan untuk match
 * yang dimulai setelah `/`, `.`, `-`, atau `_` (batas kata pada path). Jadi
 * `abc` → `src/abc.ts` menang atas `src/xx-a-xx-b-xx-c.ts`.
 */
export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return { score: 0, indexes: [] };
  const haystack = target.toLowerCase();
  if (needle.length > haystack.length) return null;

  const indexes: number[] = [];
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of needle) {
    const found = haystack.indexOf(char, from);
    if (found < 0) return null;
    indexes.push(found);
    score += 1;
    if (found === previous + 1) score += 2;
    const boundary = found === 0 ? "" : haystack[found - 1];
    if (found === 0 || boundary === "/" || boundary === "." || boundary === "-" || boundary === "_") {
      score += 2;
    }
    score -= Math.min(found - from, 6) * 0.1;
    previous = found;
    from = found + 1;
  }
  return { score, indexes };
}

/** Urutkan item berdasarkan fuzzy match (item tanpa match dibuang). */
export function rankByFuzzy<T>(
  items: T[],
  query: string,
  toText: (item: T) => string,
  limit = 8,
): T[] {
  const needle = query.trim();
  if (!needle) return items.slice(0, limit);
  const scored: Array<{ item: T; score: number; index: number }> = [];
  items.forEach((item, index) => {
    const match = fuzzyMatch(needle, toText(item));
    if (!match) return;
    scored.push({ item, score: match.score, index });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.item);
}

// ---------------------------------------------------------------------------
// Pembangun opsi popover (murni; datanya diambil komposer dari API yang ada).
// ---------------------------------------------------------------------------
export function categoryOptions(query: string): MentionOption[] {
  const needle = query.trim().toLowerCase();
  return MENTION_KIND_ORDER.filter((kind) =>
    !needle || kind.startsWith(needle) || MENTION_PREFIX[kind].includes(needle)
  ).map((kind) => ({
    kind: "category" as const,
    value: kind,
    label: mentionPrefixFor(kind),
  }));
}

export function fileOptions(files: string[], query: string, limit = 8): MentionOption[] {
  return rankByFuzzy(files, query, (path) => path, limit).map((path) => ({
    kind: "file" as const,
    value: path,
    label: path,
    hint: path.split("/").slice(-2, -1)[0] ?? "",
  }));
}

export interface MentionDocSource {
  title: string;
  path?: string;
  id?: string;
  source: string;
}

export function docOptions(
  docs: MentionDocSource[],
  query: string,
  limit = 8,
): MentionOption[] {
  return rankByFuzzy(
    docs,
    query,
    (doc) => `${doc.title} ${doc.path ?? doc.id ?? ""}`,
    limit,
  ).map((doc) => ({
    kind: "doc" as const,
    value: doc.path ?? doc.id ?? doc.title,
    label: doc.title || doc.path || doc.id || "Dokumen",
    hint: doc.source,
    source: doc.source,
  }));
}

export interface MentionTicketSource {
  key: string;
  summary?: string;
  status?: string;
  source?: string;
  localId?: string;
}

export function ticketOptions(
  tickets: MentionTicketSource[],
  query: string,
  limit = 8,
): MentionOption[] {
  return rankByFuzzy(tickets, query, (ticket) => `${ticket.key} ${ticket.summary ?? ""}`, limit)
    .map((ticket) => ({
      kind: "ticket" as const,
      value: ticket.localId || ticket.key,
      label: `${ticket.key}${ticket.summary ? ` — ${ticket.summary}` : ""}`,
      hint: [ticket.status, ticket.source].filter(Boolean).join(" · "),
      source: ticket.source,
    }));
}

export interface MentionApiRequestSource {
  collection: string;
  collectionSlug: string;
  slug: string;
  name: string;
  method: string;
  url: string;
  folder?: string;
}

/** `value` = `<slug-koleksi>/<slug-request>` yang di-resolve backend. */
export function apiOptions(
  requests: MentionApiRequestSource[],
  query: string,
  limit = 8,
): MentionOption[] {
  return rankByFuzzy(
    requests,
    query,
    (request) => `${request.collectionSlug}/${request.slug} ${request.name} ${request.url}`,
    limit,
  ).map((request) => ({
    kind: "api" as const,
    value: `${request.collectionSlug}/${request.slug}`,
    label: `${request.method.toUpperCase()} ${request.name}`,
    hint: `${request.collection} · ${request.url}`,
  }));
}

export function gitOptions(query: string): MentionOption[] {
  const entries: MentionOption[] = [
    {
      kind: "git",
      value: "diff",
      label: "@git diff",
      hint: "diff belum di-commit (staged + unstaged)",
    },
    {
      kind: "git",
      value: "branch",
      label: "@git branch",
      hint: "branch aktif + status file berubah",
    },
  ];
  const needle = query.trim().toLowerCase();
  return needle ? entries.filter((entry) => entry.value.startsWith(needle)) : entries;
}

export function problemsOptions(query: string, count: number): MentionOption[] {
  const needle = query.trim().toLowerCase();
  if (needle && !"problems".startsWith(needle)) return [];
  return [
    {
      kind: "problems",
      value: "",
      label: "@problems",
      hint: count > 0 ? `${count} error/warning` : "tidak ada masalah",
    },
  ];
}

/** Chip ringkas: label + kategori (`@file src/a.ts`). */
export function mentionChipLabel(mention: ContextMention): string {
  const value = mention.value ? ` ${mention.value}` : "";
  return `${MENTION_PREFIX[mention.kind]}${value}`;
}

/** Buang duplikat mention dengan kind+value yang sama. */
export function addMention(list: ContextMention[], mention: ContextMention): ContextMention[] {
  if (list.some((item) => item.kind === mention.kind && item.value === mention.value)) {
    return list;
  }
  return [...list, mention];
}

/**
 * Pulihkan chip mention setelah kirim ditolak server (mis. mention yang
 * itemnya sudah tidak ada). Chip dari percobaan yang gagal digabung ke chip
 * composer saat ini tanpa duplikat dan tanpa membuang chip yang sudah ada —
 * jadi user tinggal memperbaiki mention-nya, tidak perlu mengetik ulang.
 */
export function restoreMentions(
  current: ContextMention[],
  failed: ContextMention[],
): ContextMention[] {
  return failed.reduce(addMention, current);
}
