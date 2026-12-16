/**
 * PROD-8 (LOCAL-8703B4) — graf dependensi + hierarki tiket lokal.
 *
 * Semua keputusan ada di sini (pure, tanpa DB/LLM) supaya bisa diuji tanpa
 * runtime: `test/ticket-graph.test.ts`.
 *
 * Model data (`local_tickets`):
 * - `parent_id  TEXT`  → id tiket induk (epic → story → task), maks 3 level.
 * - `depends_on TEXT`  → JSON array id tiket yang harus selesai lebih dulu.
 *
 * Arah edge: `A dependsOn [B]` ⇒ B → A (B dikerjakan dulu). Jadi topologis
 * berarti "semua blocker muncul sebelum tiket yang diblokir".
 */

/** Kedalaman hierarki maksimum: epic (1) → story (2) → task (3). */
export const MAX_TICKET_DEPTH = 3;

export interface TicketGraphNode {
  /** Id lokal (UUID) atau key remote — pembanding utama. */
  id: string;
  /** Key tampilan: `LOCAL-xxxxxx` atau key Jira/ClickUp/Linear. */
  key: string;
  title?: string;
  status?: string | null;
  type?: string | null;
  parentId?: string | null;
  dependsOn?: readonly string[];
}

export type ValidationResult = { ok: true } | { ok: false; error: string };

/** `depends_on` disimpan sebagai JSON array; toleran terhadap nilai lama/rusak. */
export function parseDependsOn(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return dedupeIds(raw.filter((value): value is string => typeof value === "string"));
  }
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return [];
    return dedupeIds(parsed.filter((value): value is string => typeof value === "string"));
  } catch {
    // Nilai lama mungkin berupa koma: "a,b" — tetap dipakai daripada dibuang.
    return dedupeIds(trimmed.split(",").map((part) => part.trim()));
  }
}

export function serializeDependsOn(ids: readonly string[]): string {
  return JSON.stringify(dedupeIds(ids ?? []));
}

function dedupeIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    const id = String(raw ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Cari tiket dari referensi bebas: UUID, `LOCAL-xxxxxx`, atau key remote.
 * Dipakai tool chat (`parentKey`/`dependsOn`) dan import batch.
 */
export function findTicketByRef<T extends { id: string; key: string; jiraKey?: string | null }>(
  nodes: readonly T[],
  ref: string,
): T | null {
  const wanted = String(ref ?? "").trim();
  if (!wanted) return null;
  const upper = wanted.toUpperCase();
  const direct = nodes.find(
    (node) =>
      node.id === wanted ||
      node.key.toUpperCase() === upper ||
      (node.jiraKey ?? "").toUpperCase() === upper,
  );
  if (direct) return direct;
  if (upper.startsWith("LOCAL-")) {
    const prefix = upper.slice(6).toLowerCase();
    if (prefix) {
      return nodes.find((node) => node.id.toLowerCase().startsWith(prefix)) ?? null;
    }
  }
  return nodes.find((node) => node.id.toLowerCase().startsWith(wanted.toLowerCase())) ?? null;
}

function depsOf(node: TicketGraphNode): string[] {
  return dedupeIds(node.dependsOn ?? []);
}

/* ------------------------------------------------------------------ *
 * Hierarki (parent_id)
 * ------------------------------------------------------------------ */

/** Kedalaman tiket (1 = akar/epic). Aman terhadap parent hilang/siklus. */
export function ticketDepth(nodes: readonly TicketGraphNode[], id: string): number {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return depthOf(byId, id, new Set());
}

function depthOf(
  byId: Map<string, TicketGraphNode>,
  id: string,
  seen: Set<string>,
): number {
  if (seen.has(id)) return 1;
  seen.add(id);
  const parentId = byId.get(id)?.parentId ?? null;
  if (!parentId) return 1;
  if (!byId.has(parentId)) return 1;
  return 1 + depthOf(byId, parentId, seen);
}

/** Validasi `parentId` untuk tiket `id` (null = lepas dari induk). */
export function validateParentLink(
  nodes: readonly TicketGraphNode[],
  id: string,
  parentId: string | null | undefined,
): ValidationResult {
  if (!parentId) return { ok: true };
  if (parentId === id) {
    return { ok: false, error: "Tiket tidak bisa menjadi induk dirinya sendiri." };
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parent = byId.get(parentId);
  if (!parent) return { ok: false, error: `Tiket induk "${parentId}" tidak ditemukan.` };

  // Siklus hierarki: induk tidak boleh berupa turunan tiket ini.
  let cursor: string | null = parent.parentId ?? null;
  const seen = new Set<string>([parentId]);
  while (cursor) {
    if (cursor === id || seen.has(cursor)) {
      return { ok: false, error: "Relasi induk membentuk siklus (parent_id)." };
    }
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }

  const parentDepth = depthOf(byId, parentId, new Set());
  if (parentDepth + 1 > MAX_TICKET_DEPTH) {
    return {
      ok: false,
      error: `Kedalaman hierarki maksimum ${MAX_TICKET_DEPTH} level (epic → story → task); ` +
        `induk sudah di level ${parentDepth}.`,
    };
  }

  // Subtree yang sudah ada tidak boleh ikut terdorong melewati batas.
  const subtree = deepestDescendantDepth(byId, id, 1);
  if (subtree > 1 && parentDepth + subtree > MAX_TICKET_DEPTH) {
    return {
      ok: false,
      error: `Memindahkan tiket membuat turunannya melewati ${MAX_TICKET_DEPTH} level.`,
    };
  }
  return { ok: true };
}

/** Kedalaman relatif paling dalam dari subtree milik `id` (1 = dirinya). */
function deepestDescendantDepth(
  byId: Map<string, TicketGraphNode>,
  id: string,
  level: number,
  seen: Set<string> = new Set(),
): number {
  if (seen.has(id)) return level;
  seen.add(id);
  let deepest = level;
  for (const node of byId.values()) {
    if ((node.parentId ?? null) !== id) continue;
    deepest = Math.max(deepest, deepestDescendantDepth(byId, node.id, level + 1, seen));
  }
  return deepest;
}

/* ------------------------------------------------------------------ *
 * Dependensi (depends_on)
 * ------------------------------------------------------------------ */

/**
 * Cari siklus dependensi (DFS) dan kembalikan jalurnya (`[a, b, a]`), atau
 * `null` bila graf acyclic.
 */
export function findDependencyCycle(nodes: readonly TicketGraphNode[]): string[] | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const state = new Map<string, 0 | 1 | 2>(); // 0 = baru, 1 = di stack, 2 = selesai
  const stack: string[] = [];

  const visit = (id: string): string[] | null => {
    const current = state.get(id) ?? 0;
    if (current === 1) return [...stack.slice(stack.indexOf(id)), id];
    if (current === 2) return null;
    state.set(id, 1);
    stack.push(id);
    for (const dep of depsOf(byId.get(id) ?? { id, key: id })) {
      if (!byId.has(dep)) continue;
      const cycle = visit(dep);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };

  for (const node of nodes) {
    if ((state.get(node.id) ?? 0) !== 0) continue;
    const cycle = visit(node.id);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * Validasi `dependsOn` untuk tiket `id`.
 *
 * `nodes` harus memuat semua tiket yang ada; `id` boleh belum ada (tiket baru).
 * Dependensi tiket baru tetap diperiksa terhadap graf lama sehingga
 * `A → B → A` tidak bisa lolos.
 */
export function validateDependencies(
  nodes: readonly TicketGraphNode[],
  id: string,
  dependsOn: readonly string[] | undefined,
): ValidationResult {
  const deps = dedupeIds(dependsOn ?? []);
  if (deps.length === 0) return { ok: true };
  if (deps.includes(id)) {
    return { ok: false, error: "Tiket tidak bisa bergantung pada dirinya sendiri." };
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const self = byId.get(id);
  const merged = new Map(byId);
  merged.set(id, {
    id,
    key: self?.key ?? id,
    parentId: self?.parentId ?? null,
    dependsOn: deps,
  });
  const cycle = findDependencyCycle([...merged.values()]);
  if (cycle) {
    const keys = cycle.map((item) => byId.get(item)?.key ?? item);
    return { ok: false, error: `Dependensi membentuk siklus: ${keys.join(" → ")}.` };
  }
  return { ok: true };
}

export interface TopologicalResult {
  /** Id tiket dalam urutan pengerjaan (blocker dulu). */
  order: string[];
  /** Jalur siklus bila graf tidak acyclic. */
  cycle: string[] | null;
  /** Id yang disebut di `dependsOn` tapi tidak ada di daftar. */
  missing: string[];
}

/**
 * Urutan topologis (Kahn). Seri dipecah dengan urutan input supaya hasilnya
 * deterministik — penting untuk test dan tampilan graf.
 */
export function topologicalOrder(nodes: readonly TicketGraphNode[]): TopologicalResult {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const missing = new Set<string>();
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const node of nodes) {
    indegree.set(node.id, 0);
    dependents.set(node.id, []);
  }
  for (const node of nodes) {
    for (const dep of depsOf(node)) {
      if (!byId.has(dep)) {
        missing.add(dep);
        continue;
      }
      indegree.set(node.id, (indegree.get(node.id) ?? 0) + 1);
      dependents.get(dep)!.push(node.id);
    }
  }

  const queue = nodes.filter((node) => (indegree.get(node.id) ?? 0) === 0).map((node) => node.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const dependent of dependents.get(id) ?? []) {
      const next = (indegree.get(dependent) ?? 0) - 1;
      indegree.set(dependent, next);
      if (next === 0) queue.push(dependent);
    }
  }

  if (order.length !== nodes.length) {
    return { order, cycle: findDependencyCycle(nodes), missing: [...missing] };
  }
  return { order, cycle: null, missing: [...missing] };
}

export interface TicketGraphAnalysis {
  /** Id dalam urutan pengerjaan (blocker dulu). */
  order: string[];
  cycle: string[] | null;
  missing: string[];
  /** Kedalaman hierarki per id (1 = akar). */
  depths: Record<string, number>;
  /** id → id blocker (yang harus selesai lebih dulu). */
  blockedBy: Record<string, string[]>;
  /** id → id tiket yang diblokir tiket ini. */
  blocks: Record<string, string[]>;
  /** Tiket yang sedang memblokir tiket lain dan belum selesai. */
  blocking: string[];
  /** Jalur kritis: rantai dependensi terpanjang (blocker → … → terakhir). */
  criticalPath: string[];
  /** Edge jalur kritis `[blocker, dependent]` untuk penebalan edge di UI. */
  criticalEdges: Array<[string, string]>;
}

function isDone(status?: string | null): boolean {
  return /done|complete|closed|resolve|finish|release|deploy/i.test(status ?? "");
}

/** Analisis lengkap untuk UI graf + tool chat: topologis, blocker, jalur kritis. */
export function analyzeTicketGraph(nodes: readonly TicketGraphNode[]): TicketGraphAnalysis {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const topo = topologicalOrder(nodes);

  const blockedBy: Record<string, string[]> = {};
  const blocks: Record<string, string[]> = {};
  for (const node of nodes) {
    blockedBy[node.id] = [];
    blocks[node.id] = [];
  }
  const missing = new Set(topo.missing);
  for (const node of nodes) {
    for (const dep of depsOf(node)) {
      if (!byId.has(dep)) {
        missing.add(dep);
        continue;
      }
      blockedBy[node.id].push(dep);
      blocks[dep].push(node.id);
    }
  }

  const depths: Record<string, number> = {};
  for (const node of nodes) depths[node.id] = ticketDepth(nodes, node.id);

  const blocking = nodes
    .filter((node) => (blocks[node.id]?.length ?? 0) > 0 && !isDone(node.status))
    .map((node) => node.id);

  const { path, edges } = criticalPathOf(nodes, byId, blocks);

  return {
    order: topo.order,
    cycle: topo.cycle,
    missing: [...missing],
    depths,
    blockedBy,
    blocks,
    blocking,
    criticalPath: path,
    criticalEdges: edges,
  };
}

/**
 * Jalur kritis = rantai dependensi terpanjang pada DAG, diukur dari jumlah
 * tiket yang belum selesai (tiket Done berbobot 0). Dihitung dengan DP memo;
 * aman untuk graf siklik (node yang sedang dihitung tidak diikuti lagi).
 */
function criticalPathOf(
  nodes: readonly TicketGraphNode[],
  byId: Map<string, TicketGraphNode>,
  blocks: Record<string, string[]>,
): { path: string[]; edges: Array<[string, string]> } {
  const weightOf = (id: string) => (isDone(byId.get(id)?.status) ? 0 : 1);
  const suffix = new Map<string, number>();
  const hop = new Map<string, string | null>();
  const visiting = new Set<string>();

  // Panjang rantai setelah `id` (tanpa berat `id` sendiri) + hop terbaiknya.
  const suffixOf = (id: string): number => {
    if (suffix.has(id)) return suffix.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let best = 0;
    let next: string | null = null;
    for (const dependent of blocks[id] ?? []) {
      const candidate = weightOf(dependent) + suffixOf(dependent);
      if (candidate > best) {
        best = candidate;
        next = dependent;
      }
    }
    visiting.delete(id);
    suffix.set(id, best);
    hop.set(id, next);
    return best;
  };

  let start: string | null = null;
  let bestTotal = 0;
  for (const node of nodes) {
    const total = weightOf(node.id) + suffixOf(node.id);
    if (total > bestTotal) {
      bestTotal = total;
      start = node.id;
    }
  }

  const path: string[] = [];
  const edges: Array<[string, string]> = [];
  const guard = new Set<string>();
  let cursor = start;
  while (cursor && !guard.has(cursor)) {
    guard.add(cursor);
    path.push(cursor);
    const next = hop.get(cursor) ?? null;
    if (!next) break;
    edges.push([cursor, next]);
    cursor = next;
  }
  // Rantai tunggal (tanpa edge) bukan "jalur kritis".
  if (edges.length === 0) return { path: [], edges: [] };
  return { path, edges };
}

/* ------------------------------------------------------------------ *
 * Batch breakdown (PRD → epic/story) — validasi sebelum ditulis ke DB
 * ------------------------------------------------------------------ */

export interface BreakdownTicketInput {
  /** Referensi sementara di dalam batch (mis. "T1") untuk parentRef/dependsOnRefs. */
  ref?: string;
  title: string;
  description?: string;
  status?: string;
  priority?: string | null;
  type?: string;
  parentRef?: string | null;
  dependsOnRefs?: string[];
}

export interface ResolvedBreakdownTicket extends BreakdownTicketInput {
  ref: string;
  parentRef: string | null;
  dependsOnRefs: string[];
}

export type BreakdownValidation =
  | { ok: true; tickets: ResolvedBreakdownTicket[] }
  | { ok: false; error: string };

/**
 * Validasi satu batch breakdown PRD: ref unik, parent ada, kedalaman ≤ 3,
 * tanpa siklus dependensi. Batch ditolak utuh (rollback) bila satu saja gagal.
 */
export function validateBreakdownBatch(
  items: readonly BreakdownTicketInput[],
): BreakdownValidation {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "Breakdown tidak menghasilkan tiket apa pun." };
  }
  const resolved: ResolvedBreakdownTicket[] = [];
  const refs = new Set<string>();
  for (const [index, raw] of items.entries()) {
    const title = String(raw?.title ?? "").trim();
    if (!title) return { ok: false, error: `Tiket #${index + 1} tidak punya judul.` };
    const ref = String(raw.ref ?? `T${index + 1}`).trim() || `T${index + 1}`;
    if (refs.has(ref)) return { ok: false, error: `Ref "${ref}" duplikat di dalam batch.` };
    refs.add(ref);
    resolved.push({
      ...raw,
      title,
      ref,
      parentRef: raw.parentRef ? String(raw.parentRef).trim() : null,
      dependsOnRefs: dedupeIds(raw.dependsOnRefs ?? []),
    });
  }

  const nodes: TicketGraphNode[] = resolved.map((item) => ({
    id: item.ref,
    key: item.ref,
    parentId: item.parentRef,
    dependsOn: item.dependsOnRefs,
    status: item.status ?? null,
  }));

  for (const node of nodes) {
    if (node.parentId && !refs.has(node.parentId)) {
      return {
        ok: false,
        error: `Parent "${node.parentId}" untuk ${node.key} tidak ada di batch.`,
      };
    }
    for (const dep of node.dependsOn ?? []) {
      if (!refs.has(dep)) {
        return { ok: false, error: `Dependensi "${dep}" untuk ${node.key} tidak ada di batch.` };
      }
    }
    const parentCheck = validateParentLink(nodes, node.id, node.parentId);
    if (!parentCheck.ok) return { ok: false, error: parentCheck.error };
    const depCheck = validateDependencies(nodes, node.id, node.dependsOn);
    if (!depCheck.ok) return { ok: false, error: depCheck.error };
  }

  return { ok: true, tickets: resolved };
}
