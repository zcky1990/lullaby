/**
 * Helper murni alur collection Menu API (tanpa React).
 *
 * Dipakai panel + dialog supaya keputusan "boleh edit request / commit / repair"
 * tidak tersebar sebagai `if` berlapis di JSX. Alur terkunci:
 * - collection `local`  → semua aksi request/environment tersedia,
 * - collection `git`    → **wajib** lewat Setup wizard; sebelum worktree ada
 *   (`not_setup`) aksi request/commit/push disembunyikan dan yang ditawarkan
 *   hanya Setup,
 * - `missing` / `detached` → hanya Repair worktree yang masuk akal.
 */

export type ApiCollectionHealth = "local" | "not_setup" | "ok" | "missing" | "detached";

export interface HealthInput {
  storage: "local" | "git";
  worktreePath: string | null;
  gitHealth?: "ok" | "missing" | "detached" | "not_setup";
}

/**
 * Status efektif collection. `not_setup` = mode git tapi worktree belum ada
 * (collection baru / wizard belum dijalankan).
 */
export function collectionHealth(
  collection: HealthInput,
  git?: { health: "ok" | "missing" | "detached" } | null,
): ApiCollectionHealth {
  if (collection.storage !== "git") return "local";
  if (!collection.worktreePath) return "not_setup";
  const health = git?.health ?? collection.gitHealth;
  if (health === "ok" || health === "missing" || health === "detached") return health;
  return "missing";
}

/** Request/environment boleh dibaca-tulis (mode git: hanya saat worktree sehat). */
export function canEditRequests(health: ApiCollectionHealth): boolean {
  return health === "local" || health === "ok";
}

/** Commit & push terpisah, keduanya hanya untuk worktree sehat. */
export function canCommit(health: ApiCollectionHealth): boolean {
  return health === "ok";
}

export function canPush(health: ApiCollectionHealth): boolean {
  return health === "ok";
}

export function canRepairWorktree(health: ApiCollectionHealth): boolean {
  return health === "missing" || health === "detached";
}

/** Mode git tanpa worktree → jalankan Setup wizard dulu. */
export function needsGitSetup(health: ApiCollectionHealth): boolean {
  return health === "not_setup";
}

/** Setelah collection baru dibuat, wizard setup harus langsung dibuka untuk mode git. */
export function requiresSetupAfterCreate(storage: "local" | "git"): boolean {
  return storage === "git";
}

/** Nama environment harus slug (selaras `ApiEnvironmentInput.name` di server). */
export function validEnvironmentName(name: string): boolean {
  return /^[a-zA-Z0-9_.-]{1,120}$/.test(name.trim());
}

/** Environment hanya bisa disimpan bila semua nama valid + minimal satu environment. */
export function canSaveEnvironments(environments: Array<{ name: string }>): boolean {
  if (environments.length === 0) return false;
  return environments.every((environment) => validEnvironmentName(environment.name));
}
