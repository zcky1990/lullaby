import { describe, expect, it } from "vitest";
import { shouldApplyChatSessionLoad } from "./chat-sessions-load";

describe("shouldApplyChatSessionLoad", () => {
  it("menerima respons untuk project yang masih aktif", () => {
    expect(shouldApplyChatSessionLoad("p1", "p1")).toBe(true);
  });

  it("menolak respons usang setelah ganti project", () => {
    expect(shouldApplyChatSessionLoad("p1", "p2")).toBe(false);
  });

  it("menolak bila dibatalkan atau project kosong", () => {
    expect(shouldApplyChatSessionLoad("p1", "p1", true)).toBe(false);
    expect(shouldApplyChatSessionLoad("p1", null)).toBe(false);
    expect(shouldApplyChatSessionLoad("p1", undefined)).toBe(false);
  });
});
