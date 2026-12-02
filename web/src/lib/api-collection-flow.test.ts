import { describe, expect, it } from "vitest";
import {
  canCommit,
  canEditRequests,
  canPush,
  canRepairWorktree,
  canSaveEnvironments,
  collectionHealth,
  initialGitScope,
  needsGitSetup,
  needsSetupWizard,
  requiresSetupAfterCreate,
  usesProjectGit,
  validEnvironmentName,
} from "./api-collection-flow";

/**
 * Guard alur Menu API: keputusan "boleh edit/commit/repair" berbasis satu
 * sumber (`collectionHealth`) + scope git (`gitScope`), supaya collection git
 * tanpa worktree tidak menawarkan aksi yang pasti gagal di server, dan
 * collection yang memakai git project tidak menampilkan tombol Commit/Push.
 */
const worktreeCollection = { storage: "git" as const, gitScope: "worktree" as const };
const sharedCollection = { storage: "git" as const, gitScope: "workspace" as const };
const localCollection = { storage: "local" as const };

describe("alur collection Menu API", () => {
  it("mode lokal selalu bisa diedit", () => {
    const health = collectionHealth({ storage: "local", worktreePath: null });
    expect(health).toBe("local");
    expect(canEditRequests(health)).toBe(true);
    expect(canCommit(localCollection, health)).toBe(false);
    expect(needsGitSetup(health)).toBe(false);
    expect(usesProjectGit(localCollection)).toBe(false);
  });

  it("git tanpa worktree = not_setup dan hanya menawarkan Setup", () => {
    const health = collectionHealth({
      storage: "git",
      worktreePath: null,
      gitHealth: "not_setup",
    });
    expect(health).toBe("not_setup");
    expect(needsGitSetup(health)).toBe(true);
    expect(needsSetupWizard(worktreeCollection, health)).toBe(true);
    expect(canEditRequests(health)).toBe(false);
    expect(canCommit(worktreeCollection, health)).toBe(false);
    expect(canPush(worktreeCollection, health)).toBe(false);
    expect(canRepairWorktree(worktreeCollection, health)).toBe(false);
  });

  it("git worktree sehat bisa edit + commit + push", () => {
    const health = collectionHealth({ storage: "git", worktreePath: "/tmp/wt" }, { health: "ok" });
    expect(health).toBe("ok");
    expect(usesProjectGit(worktreeCollection)).toBe(false);
    expect(canEditRequests(health)).toBe(true);
    expect(canCommit(worktreeCollection, health)).toBe(true);
    expect(canPush(worktreeCollection, health)).toBe(true);
    expect(canRepairWorktree(worktreeCollection, health)).toBe(false);
  });

  it("git project (scope workspace) tidak menampilkan commit/push", () => {
    const health = collectionHealth({
      storage: "git",
      gitScope: "workspace",
      worktreePath: "/repo/api-collections/demo",
    }, { health: "ok" });
    expect(health).toBe("ok");
    expect(usesProjectGit(sharedCollection)).toBe(true);
    expect(canEditRequests(health)).toBe(true);
    // Commit/push milik panel Git project → tombol panel API disembunyikan.
    expect(canCommit(sharedCollection, health)).toBe(false);
    expect(canPush(sharedCollection, health)).toBe(false);
    expect(canRepairWorktree(sharedCollection, health)).toBe(false);
    expect(needsSetupWizard(sharedCollection, health)).toBe(false);
  });

  it("git project yang foldernya hilang → Setup ulang, bukan Repair", () => {
    const health = collectionHealth({
      storage: "git",
      gitScope: "workspace",
      worktreePath: "/repo/api-collections/demo",
    }, { health: "missing" });
    expect(health).toBe("missing");
    expect(canRepairWorktree(sharedCollection, health)).toBe(false);
    expect(needsSetupWizard(sharedCollection, health)).toBe(true);
  });

  it("worktree hilang/detached hanya bisa Repair", () => {
    for (const status of ["missing", "detached"] as const) {
      const health = collectionHealth({ storage: "git", worktreePath: "/tmp/wt" }, {
        health: status,
      });
      expect(health).toBe(status);
      expect(canRepairWorktree(worktreeCollection, health)).toBe(true);
      expect(canEditRequests(health)).toBe(false);
      expect(canCommit(worktreeCollection, health)).toBe(false);
    }
  });

  it("health dari server dipakai bila git-status tidak tersedia", () => {
    expect(collectionHealth({ storage: "git", worktreePath: "/tmp/wt", gitHealth: "ok" }))
      .toBe("ok");
    // Tanpa info apa pun, anggap worktree bermasalah (aman: tawarkan Repair).
    expect(collectionHealth({ storage: "git", worktreePath: "/tmp/wt" })).toBe("missing");
  });

  it("collection git baru wajib lanjut ke wizard setup", () => {
    expect(requiresSetupAfterCreate("git")).toBe(true);
    expect(requiresSetupAfterCreate("local")).toBe(false);
  });

  it("scope awal wizard mengikuti collection (default worktree)", () => {
    expect(initialGitScope(undefined)).toBe("worktree");
    expect(initialGitScope("worktree")).toBe("worktree");
    expect(initialGitScope("workspace")).toBe("workspace");
  });

  it("validasi environment sebelum simpan", () => {
    expect(validEnvironmentName("dev")).toBe(true);
    expect(validEnvironmentName(" dev-2 ")).toBe(true);
    expect(validEnvironmentName("")).toBe(false);
    expect(validEnvironmentName("stage env")).toBe(false);
    expect(canSaveEnvironments([{ name: "dev" }])).toBe(true);
    expect(canSaveEnvironments([{ name: "dev" }, { name: "bad name" }])).toBe(false);
    expect(canSaveEnvironments([])).toBe(false);
  });
});
