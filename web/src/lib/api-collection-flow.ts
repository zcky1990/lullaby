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
 * - **sumber git** `clone` → repo sendiri hasil `git clone`; Commit/Push/Repair
 *   tetap tersedia dan branch boleh diganti dari panel API,
 * - `missing` / `detached` → hanya Repair worktree yang masuk akal (scope
 *   `worktree`); scope `workspace` cukup Setup ulang.
 *
 * Bagian bawah berkas ini berisi helper **pemilih folder** dan **input clone**
 * (dialog Setup Git): path dari dialog native dinormalisasi, dibandingkan dengan
 * workspace, diubah menjadi folder relatif / usulan path worktree, dan URL clone
 * divalidasi ringan di klien (server tetap sumber kebenaran).
 */

export type ApiCollectionHealth = "local" | "not_setup" | "ok" | "missing" | "detached";
export type ApiGitScope = "worktree" | "workspace";
export type ApiGitSource = "existing" | "clone";
export type ApiCloneProtocol = "ssh" | "https";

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
  gitSource?: ApiGitSource;
}

/**
 * `true` bila collection memakai **git project** (git sama, bukan worktree).
 * Commit/push-nya milik panel Git project, bukan panel API.
 */
export function usesProjectGit(collection: GitScopeInput): boolean {
  return collection.storage === "git" && collection.gitScope === "workspace";
}

/** `true` bila lokasi git collection adalah hasil `git clone` (repo sendiri). */
export function isCloneCollection(collection: GitScopeInput): boolean {
  return collection.storage === "git" && collection.gitSource === "clone";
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

/** Commit & push terpisah, hanya scope `worktree`/`clone` yang sehat. */
export function canCommit(
  collection: GitScopeInput,
  health: ApiCollectionHealth,
): boolean {
  return health === "ok" && !usesProjectGit(collection);
}

export function canPush(collection: GitScopeInput, health: ApiCollectionHealth): boolean {
  return health === "ok" && !usesProjectGit(collection);
}

/** Repair worktree hanya relevan untuk scope `worktree` (termasuk `clone`). */
export function canRepairWorktree(
  collection: GitScopeInput,
  health: ApiCollectionHealth,
): boolean {
  if (usesProjectGit(collection)) return false;
  return health === "missing" || health === "detached";
}

/**
 * Ganti branch hanya untuk repo milik collection (worktree/clone) yang sehat.
 * Scope `workspace` = repo project → ganti branch lewat panel Git project.
 */
export function canSwitchBranch(
  collection: GitScopeInput,
  health: ApiCollectionHealth,
): boolean {
  return health === "ok" && !usesProjectGit(collection);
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

/** Sumber git default saat wizard dibuka (collection lama = `existing`). */
export function initialGitSource(gitSource?: ApiGitSource): ApiGitSource {
  return gitSource === "clone" ? "clone" : "existing";
}

/** Protokol clone default: `ssh` bila URL tersimpan berbentuk scp-like. */
export function initialCloneProtocol(remoteUrl?: string | null): ApiCloneProtocol {
  return /^(git@|ssh:\/\/)/i.test((remoteUrl ?? "").trim()) ? "ssh" : "https";
}

// ---------------------------------------------------------------------------
// Input clone (dialog Setup Git)
// ---------------------------------------------------------------------------

export type CloneUrlError = "empty" | "credentials" | "protocol" | "invalid";

/**
 * Validasi ringan URL clone di klien (server tetap memvalidasi ulang lewat
 * preflight/setup). Tujuannya: pesan langsung di dialog tanpa round-trip.
 */
export function cloneUrlError(
  protocol: ApiCloneProtocol,
  value: string,
): CloneUrlError | null {
  const raw = value.trim();
  if (!raw) return "empty";
  if (/[\s]/.test(raw)) return "invalid";
  if (/^(https?|git|ssh):\/\//i.test(raw)) {
    const authority = raw.slice(raw.indexOf("//") + 2).split("/")[0] ?? "";
    const at = authority.lastIndexOf("@");
    if (at >= 0 && authority.slice(0, at).includes(":")) return "credentials";
  }
  const https = /^https?:\/\//i.test(raw);
  const ssh = /^(git@|ssh:\/\/)/i.test(raw);
  if (protocol === "ssh" && https) return "protocol";
  if (protocol === "https" && ssh) return "protocol";
  if (!https && !ssh && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?$/.test(raw)) {
    return "invalid";
  }
  return null;
}

/** Placeholder URL sesuai protokol (biar user tahu bentuk yang diterima). */
export function cloneUrlPlaceholder(protocol: ApiCloneProtocol): string {
  return protocol === "ssh"
    ? "git@github.com:org/repo.git"
    : "https://github.com/org/repo.git";
}

// ---------------------------------------------------------------------------
// Pemilih folder (dialog Setup Git)
// ---------------------------------------------------------------------------

/**
 * Normalisasi path absolut dari pemilih folder native: trim, backslash Windows
 * jadi `/`, tanpa trailing slash. Server tetap memvalidasi ulang — ini hanya
 * supaya input, preflight, dan perbandingan path memakai bentuk yang sama.
 */
export function normalizePickedPath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
}

function isDrivePath(value: string): boolean {
  return /^[a-zA-Z]:\//.test(value);
}

/** Kunci perbandingan path: case-insensitive untuk path drive Windows (`C:/`). */
function compareKey(value: string): string {
  return isDrivePath(value) ? value.toLowerCase() : value;
}

/**
 * `true` bila `path` berada di dalam `root` — root itu sendiri dihitung di
 * dalam (selaras `isPathInside` di `src/fs/paths-root.ts`).
 */
export function isInsideWorkspacePath(root: string | null, path: string): boolean {
  const base = compareKey(normalizePickedPath(root ?? ""));
  const target = compareKey(normalizePickedPath(path));
  if (!base || !target) return false;
  return target === base || target.startsWith(`${base}/`);
}

export interface WorkspacePickResult {
  /** Folder relatif di dalam workspace (nilai untuk input scope `workspace`). */
  folder: string;
  /** `true` bila folder yang dipilih **pasti** di luar workspace. */
  outside: boolean;
}

/**
 * Path absolut hasil pemilih folder → folder untuk scope `workspace`.
 *
 * Folder di luar workspace ditandai `outside` supaya dialog bisa menampilkan
 * error tanpa round-trip; bila workspace belum diketahui (preflight gagal),
 * nilai apa adanya diteruskan ke server yang akan menolaknya dengan pesan jelas.
 */
export function toWorkspaceRelativePath(
  workspace: string | null,
  picked: string,
): WorkspacePickResult {
  const path = normalizePickedPath(picked);
  const base = normalizePickedPath(workspace ?? "");
  if (!path) return { folder: "", outside: false };
  if (!base) return { folder: path, outside: false };
  if (!isInsideWorkspacePath(base, path)) return { folder: path, outside: true };
  if (compareKey(path) === compareKey(base)) return { folder: "", outside: false };
  return { folder: path.slice(base.length + 1), outside: false };
}

/**
 * Usulan path worktree dari folder yang dipilih user.
 *
 * Folder yang namanya sudah sama dengan slug dipakai apa adanya (memilih ulang
 * worktree yang ada), selain itu slug ditambahkan. Alasannya: user biasanya
 * memilih **folder induk** (mis. `~/worktrees`) dan `git worktree add` menolak
 * folder yang tidak kosong — jadi target harus subfolder milik collection.
 */
export function worktreePathFromPick(picked: string, slug: string): string {
  const path = normalizePickedPath(picked);
  const cleanSlug = normalizePickedPath(slug);
  if (!path || !cleanSlug) return path;
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.toLowerCase() === cleanSlug.toLowerCase()) return path;
  return `${path}/${cleanSlug}`;
}
