/**
 * NEXT-4: metadata model (limit context window + harga) dari katalog aktif.
 *
 * Dipakai `src/server/chat/usage.ts` (lewat `agent.ts`) untuk:
 * - menghitung estimasi biaya per panggilan model (`cost` per 1 juta token),
 * - menampilkan indikator keterisian context window (`% · 54k / 128k`),
 * - memicu auto-compaction saat konteks melewati ambang.
 *
 * Sumber katalog = pilihan user (`openrouter` default, atau `modelsdev`) lewat
 * `loadCatalogSource()` yang sudah punya cache memori + snapshot + seed dan
 * **tidak pernah melempar**, jadi lookup ini aman dipanggil di jalur chat.
 */
import { loadCatalogSource, readPreferredSource } from "./catalog.ts";
import type { CatalogModel, CatalogModelCost, CatalogSnapshot } from "./models-dev.ts";

export interface ModelMeta {
  contextLimit: number | null;
  cost: CatalogModelCost | null;
}

export const UNKNOWN_MODEL_META: ModelMeta = { contextLimit: null, cost: null };

function normalizeId(id: string): string {
  return id.trim().toLowerCase();
}

/** `anthropic/claude-sonnet-4.5` → `claude-sonnet-4.5` (tanpa prefix vendor). */
export function bareModelId(id: string): string {
  const value = normalizeId(id);
  const slash = value.indexOf("/");
  return slash >= 0 ? value.slice(slash + 1) : value;
}

/** `claude-sonnet-4.5` ↔ `claude-sonnet-4-5` (pemisah `.`/`-` sering berbeda antar sumber). */
function squashId(id: string): string {
  return bareModelId(id).replace(/[._-]+/g, "");
}

/**
 * Cari model di snapshot katalog. Urutan pencocokan:
 * 1. id persis (case-insensitive),
 * 2. id tanpa prefix vendor (`anthropic/claude-sonnet-4.5` ↔ `claude-sonnet-4.5`),
 * 3. id yang dinormalkan pemisahnya (`claude-sonnet-4-5` ↔ `claude-sonnet-4.5`).
 *
 * Murni (tanpa I/O) supaya mudah dites.
 */
export function findCatalogModel(
  snapshot: Pick<CatalogSnapshot, "models">,
  modelId: string | null | undefined,
): CatalogModel | null {
  const wanted = typeof modelId === "string" ? normalizeId(modelId) : "";
  if (!wanted) return null;

  const all: CatalogModel[] = [];
  for (const list of Object.values(snapshot.models ?? {})) {
    if (Array.isArray(list)) all.push(...list);
  }
  if (!all.length) return null;

  const exact = all.find((model) => normalizeId(model.id) === wanted);
  if (exact) return exact;

  const wantedBare = bareModelId(wanted);
  const bare = all.find((model) => bareModelId(model.id) === wantedBare);
  if (bare) return bare;

  const wantedSquash = squashId(wanted);
  return all.find((model) => squashId(model.id) === wantedSquash) ?? null;
}

/**
 * Cache memori kecil: `lookupModelMeta` dipanggil di setiap `advance()` chat,
 * sedangkan katalog bisa kosong (offline, belum ada snapshot) sehingga
 * `loadCatalogSource` akan mencoba fetch berulang. TTL 1 menit cukup: harga dan
 * limit context window model tidak berubah per detik.
 */
const META_TTL_MS = 60_000;
const memo = new Map<string, { meta: ModelMeta; at: number }>();

/** Dipakai test agar cache module-level tidak bocor antar kasus. */
export function resetModelMetaCache(): void {
  memo.clear();
}

/**
 * Metadata model untuk id tertentu. Tidak pernah melempar: kegagalan DB/jaringan
 * → `UNKNOWN_MODEL_META` (biaya dianggap "harga tidak diketahui", limit `null`).
 */
export async function lookupModelMeta(
  modelId: string | null | undefined,
  options: { snapshot?: CatalogSnapshot; now?: () => number } = {},
): Promise<ModelMeta> {
  if (!modelId || !modelId.trim()) return UNKNOWN_MODEL_META;
  const now = options.now ?? Date.now;
  const key = normalizeId(modelId);
  const cached = memo.get(key);
  if (!options.snapshot && cached && now() - cached.at < META_TTL_MS) return cached.meta;
  try {
    const snapshot = options.snapshot ??
      await loadCatalogSource(await readPreferredSource());
    const model = findCatalogModel(snapshot, modelId);
    const meta: ModelMeta = model
      ? { contextLimit: model.contextLimit, cost: model.cost }
      : UNKNOWN_MODEL_META;
    memo.set(key, { meta, at: now() });
    return meta;
  } catch {
    return UNKNOWN_MODEL_META;
  }
}
