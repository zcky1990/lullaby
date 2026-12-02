/**
 * Helper murni alur collection Menu API (tanpa React).
 *
 * Dipakai panel + dialog supaya keputusan "boleh edit request / commit / repair"
 * tidak tersebar sebagai `if` berlapis di JSX. Alur terkunci:
 * - collection `local`  → semua aksi request/environment tersedia,
 * - collection `git`    → **wajib** lewat Setup wizard; sebelum worktree/folder
 *   ada (`not_setup`) aksi request/commit/push disembunyikan dan yang
 *   ditawarkan hanya Setup,
 * - **scope git** menentukan tombol git:
 *   - `worktree`  → git berbeda dengan project: Commit/Push/Repair tersedia,
 *   - `workspace` → git sama dengan project: Commit/Push/Repair **tidak
 *     ditampilkan** (commit & push lewat panel Git project),
 * - `missing` / `detached` → hanya Repair worktree yang masuk akal (scope
 *   `worktree`); scope `workspace` cukup Setup ulang.
 */

export type ApiCollectionHealth = "local" | "not_setup" | "ok" | "missing" | "detached";
export type ApiGitScope = "worktree" | "workspace";

export interface HealthInput {
  storage: "local" | "git";
  worktreePath: string | null;
  gitScope?: ApiGitScope;
  gitHealth?: "ok" | "missing" | "detached" | "not_setup";
}

/** Input minimal untuk keputusan tombol git. */
export interface GitScopeInput {
  storage: "local" | "git";
  gitScope?: ApiGitScope;
}

/**
 * `true` bila collection memakai **git project** (git sama, bukan worktree).
 * Commit/push-nya milik panel Git project, bukan panel API.
 */
export function usesProjectGit(collection: GitScopeInput): boolean {
  return collection.storage === "git" && collection.gitScope === "workspace";
}

/**
 * Status efektif collection. `not_setup` = mode git tapi worktree/folder belum
 * ada (collection baru / wizard belum dijalankan).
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

/** Commit & push terpisah, hanya scope `worktree` yang sehat. */
export function canCommit(
  collection: GitScopeInput,
  health: ApiCollectionHealth,
): boolean {
  return health === "ok" && !usesProjectGit(collection);
}

export function canPush(collection: GitScopeInput, health: ApiCollectionHealth): boolean {
  return health === "ok" && !usesProjectGit(collection);
}

/** Repair worktree hanya relevan untuk scope `worktree`. */
export function canRepairWorktree(
  collection: GitScopeInput,
  health: ApiCollectionHealth,
): boolean {
  if (usesProjectGit(collection)) return false;
  return health === "missing" || health === "detached";
}

/** Mode git tanpa worktree → jalankan Setup wizard dulu. */
export function needsGitSetup(health: ApiCollectionHealth): boolean {
  return health === "not_setup";
}

/**
 * Tombol Setup Git di panel. Selain collection yang belum pernah di-setup,
 * scope `workspace` yang foldernya hilang juga butuh Setup ulang (tidak ada
 * worktree untuk di-Repair).
 */
export function needsSetupWizard(
  collection: GitScopeInput,
  health: ApiCollectionHealth,
): boolean {
  if (needsGitSetup(health)) return true;
  return usesProjectGit(collection) && health === "missing";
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

/** Scope git default saat wizard dibuka (collection lama = `worktree`). */
export function initialGitScope(gitScope?: ApiGitScope): ApiGitScope {
  return gitScope === "workspace" ? "workspace" : "worktree";
}
