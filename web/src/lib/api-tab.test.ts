import { equal } from "node:assert/strict";
import { describe, expect, it } from "vitest";
import {
  apiTabKey,
  apiTabTitle,
  formatBytes,
  formatDuration,
  formatJsonBody,
  methodTone,
  parseApiTabKey,
  parseJsonBody,
  parseKeyValues,
  serializeKeyValues,
  slugify,
  statusTone,
} from "./api-tab";

describe("api-tab", () => {
  it("membuat dan membaca kunci tab", () => {
    const key = apiTabKey("p1", "c1", "users/get-user");
    equal(key, "api:p1:c1:users/get-user");
    expect(parseApiTabKey(key)).toEqual({
      projectId: "p1",
      collectionId: "c1",
      slug: "users/get-user",
    });
    equal(parseApiTabKey("workspace:p1"), null);
  });

  it("slugify menyamakan aturan dengan server", () => {
    equal(slugify("Get User!"), "get-user");
    equal(slugify("   "), "item");
    equal(slugify("Users/Admin"), "users-admin");
  });

  it("format ukuran dan durasi", () => {
    equal(formatBytes(900), "900 B");
    equal(formatBytes(1024), "1.0 KB");
    equal(formatBytes(1536), "1.5 KB");
    equal(formatBytes(10 * 1024 * 1024), "10 MB");
    equal(formatDuration(12), "12 ms");
    equal(formatDuration(1500), "1.50 s");
  });

  it("parseJsonBody membedakan valid/invalid", () => {
    expect(parseJsonBody("").ok).toBe(true);
    expect(parseJsonBody('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    const invalid = parseJsonBody("{a:1}");
    equal(invalid.ok, false);
    if (!invalid.ok) expect(invalid.error.length).toBeGreaterThan(0);
  });

  it("formatJsonBody hanya memformat JSON valid", () => {
    expect(formatJsonBody('{"a":1}')).toEqual({ text: '{\n  "a": 1\n}', formatted: true });
    expect(formatJsonBody("not json")).toEqual({ text: "not json", formatted: false });
  });

  it("tone method & status stabil", () => {
    equal(methodTone("get"), methodTone("GET"));
    expect(statusTone(204)).toContain("emerald");
    expect(statusTone(500)).toContain("red");
  });

  it("judul tab memakai nama atau slug terakhir", () => {
    equal(apiTabTitle("Get user", "users/get-user"), "Get user");
    equal(apiTabTitle("  ", "users/get-user"), "get-user");
  });

  it("serialize/parse key-value bulk edit", () => {
    const items = [
      { key: "Accept", value: "application/json", enabled: true },
      { key: "X-Debug", value: "1", enabled: false, secret: true },
    ];
    equal(serializeKeyValues(items), "Accept: application/json\n# X-Debug: 1");
    expect(parseKeyValues("Accept: application/json\n# X-Debug: 1", items)).toEqual([
      { key: "Accept", value: "application/json", enabled: true, secret: false },
      { key: "X-Debug", value: "1", enabled: false, secret: true },
    ]);
    expect(parseKeyValues("q=hello world\ntoken=abc")).toEqual([
      { key: "q", value: "hello world", enabled: true, secret: false },
      { key: "token", value: "abc", enabled: true, secret: false },
    ]);
    expect(parseKeyValues("")).toEqual([]);
  });
});
