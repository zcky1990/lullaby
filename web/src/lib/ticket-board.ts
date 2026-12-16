import type { TicketSummary } from "@/lib/api";

/**
 * Helper presentasional board tiket (murni, tanpa React): warna kolom,
 * prioritas, inisial assignee, dan urutan kartu.
 */

export interface ColumnTone {
  /** Dot kecil di header kolom. */
  dot: string;
  /** Border atas kolom (aksen status). */
  bar: string;
  /** Latar header kolom. */
  header: string;
}

const COLUMN_TONES: Record<string, ColumnTone> = {
  Backlog: { dot: "bg-slate-400", bar: "border-t-slate-400/70", header: "bg-slate-500/5" },
  "To Do": { dot: "bg-sky-500", bar: "border-t-sky-500/70", header: "bg-sky-500/5" },
  "In Progress": { dot: "bg-amber-500", bar: "border-t-amber-500/70", header: "bg-amber-500/5" },
  Test: { dot: "bg-violet-500", bar: "border-t-violet-500/70", header: "bg-violet-500/5" },
  Done: { dot: "bg-emerald-500", bar: "border-t-emerald-500/70", header: "bg-emerald-500/5" },
};

const DEFAULT_TONE: ColumnTone = {
  dot: "bg-muted-foreground/40",
  bar: "border-t-border",
  header: "",
};

/** Aksen kolom kanonik; status lain (custom Jira/ClickUp) memakai warna netral. */
export function columnTone(column: string): ColumnTone {
  return COLUMN_TONES[column] ?? DEFAULT_TONE;
}

export interface PriorityStyle {
  /** 0 = paling mendesak; 4 = tanpa prioritas. */
  rank: number;
  /** Bar aksen kiri kartu; `null` bila tidak ada prioritas. */
  accent: string | null;
  /** Class tambahan untuk Badge prioritas. */
  badge: string;
}

const PRIORITY_STYLES: { matcher: RegExp; style: PriorityStyle }[] = [
  {
    matcher: /urgent|highest|critical|blocker/i,
    style: { rank: 0, accent: "bg-destructive", badge: "border-destructive/40 text-destructive" },
  },
  {
    matcher: /high/i,
    style: {
      rank: 1,
      accent: "bg-orange-500",
      badge: "border-orange-500/40 text-orange-600 dark:text-orange-400",
    },
  },
  {
    matcher: /medium|normal|moderate/i,
    style: { rank: 2, accent: "bg-sky-500/70", badge: "" },
  },
  {
    matcher: /low|lowest|minor|trivial/i,
    style: { rank: 3, accent: "bg-muted-foreground/40", badge: "border-muted-foreground/30 text-muted-foreground" },
  },
];

const NO_PRIORITY: PriorityStyle = { rank: 4, accent: null, badge: "" };

export function priorityStyle(priority?: string | null): PriorityStyle {
  const value = priority?.trim();
  if (!value) return NO_PRIORITY;
  for (const entry of PRIORITY_STYLES) {
    if (entry.matcher.test(value)) return entry.style;
  }
  return NO_PRIORITY;
}

/**
 * Urutkan kartu dalam satu kolom: prioritas paling mendesak dulu, lalu key.
 * Urutan ini hanya presentasional — perpindahan kolom tetap memakai
 * `onMove(key, from, to)`; reorder di dalam kolom tidak dipersist.
 */
export function sortColumnTickets(tickets: TicketSummary[]): TicketSummary[] {
  return [...tickets].sort((a, b) => {
    const rank = priorityStyle(a.priority).rank - priorityStyle(b.priority).rank;
    if (rank !== 0) return rank;
    return a.key.localeCompare(b.key);
  });
}

/** Badge kecil di kartu: status sync tiket lokal. */
export function localBadge(
  ticket: Pick<TicketSummary, "source" | "syncStatus">,
): "error" | "local" | null {
  if (ticket.source !== "local" || ticket.syncStatus === "synced") return null;
  return ticket.syncStatus === "error" ? "error" : "local";
}

export type ExternalProviderLabel = "ClickUp" | "Jira" | "Linear";

/** Nama provider remote untuk label link: `ClickUp`, `Jira`, atau `Linear`. */
export function externalProviderLabel(
  ticket: Pick<TicketSummary, "source" | "syncProvider">,
): ExternalProviderLabel {
  const provider = `${ticket.syncProvider ?? ""}`.toLowerCase();
  const source = `${ticket.source ?? ""}`.toLowerCase();
  if (source === "linear" || provider === "linear") return "Linear";
  return source === "clickup" || provider === "clickup" ? "ClickUp" : "Jira";
}

/** Label provider dari kind integrasi / nama provider (`linear` → `Linear`). */
export function providerLabel(provider: string): ExternalProviderLabel {
  const value = provider.toLowerCase();
  if (value === "linear") return "Linear";
  if (value === "clickup") return "ClickUp";
  return "Jira";
}

/** Inisial assignee untuk avatar bulat: `Ada Lovelace` → `AL`, kosong → `?`. */
export function assigneeInitials(name?: string | null): string {
  const trimmed = name?.trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return [...parts[0]].slice(0, 1).join("").toUpperCase();
  return ([...parts[0]].slice(0, 1).join("") + [...parts[1]].slice(0, 1).join(""))
    .toUpperCase();
}
