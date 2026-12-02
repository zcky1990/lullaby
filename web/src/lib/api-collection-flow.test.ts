import { describe, expect, it } from "vitest";
import {
  canCommit,
  canEditRequests,
  canPush,
  canRepairWorktree,
  canSaveEnvironments,
  collectionHealth,
  needsGitSetup,
  requiresSetupAfterCreate,
  validEnvironmentName,
} from "./api-collection-flow";

/**
 * Guard alur Menu API: keputusan "boleh edit/commit/repair" berbasis satu
 * sumber (`collectionHealth`), supaya collection git tanpa worktree tidak
 * menawarkan aksi yang pasti gagal di server.
 */
describe("alur collection Menu API", () => {
  it("mode lokal selalu bisa diedit", () => {
    const health = collectionHealth({ storage: "local", worktreePath: null });
    expect(health).toBe("local");
    expect(canEditRequests(health)).toBe(true);
    expect(canCommit(health)).toBe(false);
    expect(needsGitSetup(health)).toBe(false);
  });

  it("git tanpa worktree = not_setup dan hanya menawarkan Setup", () => {
    const health = collectionHealth({
      storage: "git",
      worktreePath: null,
      gitHealth: "not_setup",
    });
    expect(health).toBe("not_setup");
    expect(needsGitSetup(health)).toBe(true);
    expect(canEditRequests(health)).toBe(false);
    expect(canCommit(health)).toBe(false);
    expect(canPush(health)).toBe(false);
    expect(canRepairWorktree(health)).toBe(false);
  });

  it("git dengan worktree sehat bisa edit + commit + push", () => {
    const health = collectionHealth({ storage: "git", worktreePath: "/tmp/wt" }, { health: "ok" });
    expect(health).toBe("ok");
    expect(canEditRequests(health)).toBe(true);
    expect(canCommit(health)).toBe(true);
    expect(canPush(health)).toBe(true);
    expect(canRepairWorktree(health)).toBe(false);
  });

  it("worktree hilang/detached hanya bisa Repair", () => {
    for (const status of ["missing", "detached"] as const) {
      const health = collectionHealth({ storage: "git", worktreePath: "/tmp/wt" }, {
        health: status,
      });
      expect(health).toBe(status);
      expect(canRepairWorktree(health)).toBe(true);
      expect(canEditRequests(health)).toBe(false);
      expect(canCommit(health)).toBe(false);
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
